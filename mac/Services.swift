import Foundation

#if arch(arm64) && canImport(FoundationModels)
  import FoundationModels
#endif

final class NoRedirects: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

enum Models {
  static func status() -> String {
    #if arch(arm64) && canImport(FoundationModels)
      if #available(macOS 26.0, *) {
        switch SystemLanguageModel.default.availability {
        case .available: return "设备端模型已就绪。输入与所选分支的内容均在本机处理。"
        case .unavailable(.appleIntelligenceNotEnabled):
          return "请在系统设置中启用 Apple Intelligence，或选择其他处理方式。"
        case .unavailable(.modelNotReady): return "系统模型仍未准备好，请稍后重试或选择离线整理。"
        case .unavailable(.deviceNotEligible): return "此设备不支持本机系统模型。"
        default: return "此地区或系统暂时无法使用本机模型。"
        }
      }
    #endif
    return "设备端模型需要装有 macOS 26 或更新系统的 Apple 芯片 Mac，且 Apple Intelligence 可用。"
  }
  static func local(_ payload: Payload) async throws -> String {
    #if arch(arm64) && canImport(FoundationModels)
      if #available(macOS 26.0, *) {
        guard case .available = SystemLanguageModel.default.availability else {
          throw Notice(status())
        }
        guard let system = payload["system"] as? String, let user = payload["user"] as? String
        else { throw Notice("请输入材料。") }
        let session = LanguageModelSession(instructions: system)
        do { return try await session.respond(to: user).content } catch {
          throw Notice("设备端模型未能生成回复。请缩短内容，或检查系统支持的语言和地区。")
        }
      }
    #endif
    throw Notice(status())
  }
  static func request(_ payload: Payload, display: @escaping @MainActor (String) async -> Void)
    async throws -> String
  {
    let listing = payload["action"] as? String == "models"
    let image = payload["action"] as? String == "generateImage"
    let video = payload["action"] as? String == "youtubeVideo"
    let limit = image ? 24_000_000 : 2_000_000
    let streaming = payload["stream"] as? Bool == true && !listing && !image && !video
    guard let address = payload["url"] as? String, let url = URL(string: address),
      let scheme = url.scheme, let host = url.host, url.user == nil, url.password == nil,
      url.query == nil, url.fragment == nil,
      scheme == "https"
        || (scheme == "http" && ["127.0.0.1", "localhost", "[::1]", "::1"].contains(host)),
      listing
        ? (url.path.hasSuffix("/models") || url.path.hasSuffix("/api/tags"))
        : video
          ? address == "https://generativelanguage.googleapis.com/v1beta/interactions"
          : image
            ? url.path.hasSuffix("/images/generations")
            : (url.path.hasSuffix("/chat/completions") || url.path.hasSuffix("/api/chat"))
    else { throw Notice("请检查模型接口地址和输入长度。") }
    var request = URLRequest(url: url)
    if !listing {
      guard let body = payload["body"] as? String,
        body.utf8.count <= (image || video ? 64_000 : 7_000_000)
      else {
        throw Notice("输入过长，请缩小范围。")
      }
      request.httpMethod = "POST"
      request.httpBody = Data(body.utf8)
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    if let key = payload["key"] as? String, !key.isEmpty {
      guard key.utf8.count <= 8192, key.rangeOfCharacter(from: .newlines) == nil else {
        throw Notice("请检查密钥格式。")
      }
      if video {
        request.setValue(key, forHTTPHeaderField: "x-goog-api-key")
        request.setValue("2026-05-20", forHTTPHeaderField: "Api-Revision")
      } else {
        request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
      }
    }
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.urlCredentialStorage = nil
    config.httpCookieStorage = nil
    config.urlCache = nil
    config.timeoutIntervalForRequest = listing ? 12 : (image || video ? 300 : 120)
    config.timeoutIntervalForResource = listing ? 12 : (image || video ? 300 : 240)
    let session = URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    let (stream, response) = try await session.bytes(for: request)
    guard let http = response as? HTTPURLResponse else { throw Notice("模型服务未响应。") }
    guard (200..<300).contains(http.statusCode) else {
      throw Notice("服务返回 HTTP \(http.statusCode)，请检查地址、模型和密钥。")
    }
    guard http.expectedContentLength <= limit else { throw Notice("模型回复过大。") }
    var data = Data()
    var offset = 0
    var last = Date.distantPast
    for try await byte in stream {
      if data.count >= limit { throw Notice("模型回复过大。") }
      data.append(byte)
      if streaming && byte == 10
        && (Date().timeIntervalSince(last) > 0.06 || data.count - offset >= 8192)
      {
        try Task.checkCancellation()
        if let piece = String(data: data[offset...], encoding: .utf8) {
          await display(piece)
          offset = data.count
          last = Date()
        }
      }
    }
    try Task.checkCancellation()
    guard let result = String(data: data, encoding: .utf8) else { throw Notice("模型返回了无效数据。") }
    return result
  }
}

// The parent holds the only write end of the input pipe. Even a force-quit
// closes the pipe and the helper exits without storing documents anywhere.
final class RoomProcess {
  private var child: Process?
  private var input: Pipe?
  private let lock = NSLock()
  func start(lan: Bool) throws -> Payload {
    lock.lock()
    defer { lock.unlock() }
    stopLocked()
    let root = Bundle.main.bundleURL
    let executable = root.appendingPathComponent("Contents/Helpers/zhitu-room")
    guard let web = Bundle.main.url(forResource: "index", withExtension: "html") else {
      throw Notice("缺少编辑器资源。")
    }
    let job = Process()
    let channel = Pipe()
    let output = Pipe()
    let error = Pipe()
    job.executableURL = executable
    job.arguments = ["--web", web.path, "--parent"] + (lan ? ["--lan"] : [])
    job.standardInput = channel
    job.standardOutput = output
    job.standardError = error
    try job.run()
    let line = output.fileHandleForReading.availableData
    guard let result = (try? JSONSerialization.jsonObject(with: line)) as? Payload,
      result["secret"] is String, result["local"] is String
    else {
      try? channel.fileHandleForWriting.close()
      if job.isRunning { job.terminate() }
      let text = String(data: error.fileHandleForReading.availableData, encoding: .utf8) ?? ""
      throw Notice(text.isEmpty ? "协作服务启动失败，请检查本机网络。" : text)
    }
    input = channel
    child = job
    return result
  }
  private func stopLocked() {
    try? input?.fileHandleForWriting.close()
    if let child, child.isRunning { child.terminate() }
    input = nil
    child = nil
  }
  func stop() {
    lock.lock()
    defer { lock.unlock() }
    stopLocked()
  }
  deinit { stop() }
}
