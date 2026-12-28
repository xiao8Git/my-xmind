import AppKit
import WebKit

// The renderer never selects an executable, a destination, a URL or command flags.
// The updater stages and verifies the bundle while the editor is still running.
@MainActor final class AppUpdate {
  let requestID: String
  let installing: Bool
  private let process = Process()
  private let input = Pipe()
  private let output = Pipe()
  private var cancelled = false
  private(set) var committed = false

  init(request: Payload, installing: Bool) throws {
    guard let id = request["requestId"] as? String, id.count == 26,
      id.allSatisfy({ $0.isASCII && $0.isHexDigit })
    else { throw Notice("无效的更新请求。") }
    self.requestID = id
    self.installing = installing
    process.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/zhitu-update")
    if installing {
      guard let version = request["version"] as? String, version.count < 20,
        version.range(of: #"^[0-9]+\.[0-9]+\.[0-9]+$"#, options: .regularExpression) != nil,
        let digest = request["digest"] as? String, digest.count == 71,
        digest.range(of: #"^sha256:[a-f0-9]{64}$"#, options: .regularExpression) != nil
      else { throw Notice("更新版本或校验信息无效。") }
      process.arguments = ["--install", version, digest]
    } else {
      process.arguments = ["--check"]
    }
    process.standardInput = input
    process.standardOutput = output
    process.standardError = FileHandle.nullDevice
  }

  func cancel() {
    guard !committed, !cancelled else { return }
    cancelled = true
    try? input.fileHandleForWriting.close()
    if !installing && process.isRunning { process.terminate() }
  }

  func run(host: AppHost) async throws -> Payload? {
    guard !cancelled else { throw CancellationError() }
    do { try process.run() } catch { throw Notice("无法启动更新程序，请下载完整的 Mac 版。") }
    defer { try? input.fileHandleForWriting.close() }
    for try await line in output.fileHandleForReading.bytes.lines {
      guard !cancelled else { throw CancellationError() }
      guard let event = try JSONSerialization.jsonObject(with: Data(line.utf8)) as? Payload
      else { throw Notice("无法读取更新信息。") }
      let stage = event["stage"] as? String
      if stage == "error" { throw Notice(event["message"] as? String ?? "更新失败，请稍后重试。") }
      if !installing { return event }
      if stage == "ready" {
        guard !host.closing, host.ready, host.operations.isEmpty else {
          throw Notice("请等待其他任务完成后再更新。")
        }
        // A lost web process, failed write, or cancelled dialog must never
        // authorize installation. The ordinary close-anyway path is not used.
        let saved = try await host.web.callAsyncJavaScript(
          "return await window.zhituNative('flushUpdate')", arguments: [:], in: nil, contentWorld: .page)
        guard saved as? Bool == true, !cancelled, !host.closing, host.ready, host.operations.isEmpty,
          host.update === self, process.isRunning
        else { throw Notice("本机草稿未能安全保存，请先另存导图再更新。") }
        try input.fileHandleForWriting.write(contentsOf: Data("install\n".utf8))
        committed = true
        return nil
      }
      _ = try? await host.web.callAsyncJavaScript(
        "window.zhituUpdateProgress?.(requestID,event)",
        arguments: ["requestID": requestID, "event": event], in: nil, contentWorld: .page)
    }
    throw Notice(cancelled ? "更新已取消。" : "更新程序意外停止，请重新检查。")
  }
}

extension AppHost {
  func beginUpdate(_ request: Payload, installing: Bool, reply: @escaping (Any?, String?) -> Void) throws {
    guard ready, update == nil, !closing else { throw Notice("已有更新任务正在进行。") }
    if installing && !operations.isEmpty { throw Notice("请等待其他任务完成后再更新。") }
    let operation = try AppUpdate(request: request, installing: installing)
    update = operation
    Task { @MainActor in
      defer { if update === operation { update = nil } }
      do {
        let result = try await operation.run(host: self)
        reply(result ?? NSNull(), nil)
        if operation.committed {
          applyingUpdate = true
          NSApp.terminate(nil)
        }
      } catch {
        operation.cancel()
        reply(nil, error.localizedDescription)
      }
    }
  }
}
