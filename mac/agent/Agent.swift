import AppKit
import Foundation

private let maxRequest = 2 * 1024 * 1024
private func fail(_ text: String) -> Never {
  FileHandle.standardError.write(Data((text + "\n").utf8))
  exit(1)
}

// Keep input responsive during a WebKit call so that a cancelled request
// does not publish its verified copy later on.
@MainActor
private final class Messages {
  let rpc: RPC
  private var queue = [Fields]()
  private var running: Task<Void, Never>?
  private var active: String?
  private var eof = false
  init(_ rpc: RPC) { self.rpc = rpc }
  func receive(_ line: Data?) {
    guard let line else {
      eof = true
      advance()
      return
    }
    guard line.count <= maxRequest, !line.isEmpty,
      let parsed = try? JSONSerialization.jsonObject(with: line, options: [.fragmentsAllowed])
    else {
      send(rpcError(nil, -32700, "Invalid JSON or message larger than 2 MiB"))
      return
    }
    guard let packet = parsed as? Fields else {
      send(rpcError(nil, -32600, "Expected a single request"))
      return
    }
    if packet["jsonrpc"] as? String == "2.0" && packet["id"] == nil,
      packet["method"] as? String == "notifications/cancelled",
      let params = packet["params"] as? Fields,
      let cancelled = requestID(params["requestId"])
    {
      if cancelled == active { running?.cancel() }
      queue.removeAll { requestID($0["id"]) == cancelled }
      return
    }
    if queue.count >= 48 {
      if let id = packet["id"] { send(rpcError(id, -32603, "Too many pending requests")) }
      return
    }
    queue.append(packet)
    advance()
  }
  private func advance() {
    if running != nil { return }
    guard !queue.isEmpty else {
      if eof { exit(0) }
      return
    }
    let packet = queue.removeFirst()
    active = requestID(packet["id"])
    running = Task { @MainActor in
      if !Task.isCancelled, let response = await self.rpc.process(packet) {
        send(response)
      }
      self.running = nil
      self.active = nil
      self.advance()
    }
  }
}

@main
struct Command {
  static let help = """
    枝图 · 本机导图工具
    zhitu-agent mcp --folder 目录 [--read-only]
    zhitu-agent 操作 --folder 目录 [--json '参数']
    操作可选 list、read、check、create、edit、convert、tools。
    未填写 --json 时，list 与 tools 使用空参数，其余操作从标准输入读取 JSON。
    仅处理指定目录内的 .xmind 文件，不读取子目录和链接。输出使用新文件名。
    不指定 output 时，仅返回预检结果。编辑或转换时需提供 read 返回的 revision。
    """
  @MainActor
  static func main() {
    let options = Array(CommandLine.arguments.dropFirst())
    guard let op = options.first, op != "help", op != "--help", op != "-h" else {
      print(help)
      return
    }
    guard ["mcp", "tools", "list", "read", "check", "create", "edit", "convert"].contains(op) else {
      fail(help)
    }
    var directory: String?
    var json: String?
    var readOnly = false
    var cursor = 1
    while cursor < options.count {
      let key = options[cursor]
      cursor += 1
      if key == "--read-only" {
        readOnly = true
        continue
      }
      guard cursor < options.count else { fail(help) }
      switch key {
      case "--folder" where directory == nil: directory = options[cursor]
      case "--json" where json == nil && op != "mcp": json = options[cursor]
      default: fail(help)
      }
      cursor += 1
    }
    guard let directory else { fail("请用 --folder 指定允许访问的导图文件夹。") }
    let space: Workspace
    do { space = try Workspace(directory, readOnly) } catch { fail(error.localizedDescription) }
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    let rpc = RPC(space, agentVersion)
    if op == "mcp" {
      let pending = Messages(rpc)
      DispatchQueue.global(qos: .userInitiated).async {
        var buffer = Data()
        while true {
          let part = FileHandle.standardInput.availableData
          if part.isEmpty { break }
          for byte in part {
            if byte == 10 {
              let line = buffer
              buffer = Data()
              DispatchQueue.main.sync { pending.receive(line) }
            } else if buffer.count <= maxRequest {
              buffer.append(byte)
            }
          }
        }
        let last = buffer
        DispatchQueue.main.sync {
          if !last.isEmpty { pending.receive(last) }
          pending.receive(nil)
        }
      }
    } else {
      let input: Data
      if let json {
        input = Data(json.utf8)
      } else if ["list", "tools"].contains(op) {
        input = Data("{}".utf8)
      } else {
        do {
          var buffer = Data()
          // A pipe can return fewer bytes than requested before reaching EOF.
          while buffer.count <= maxRequest,
            let part = try FileHandle.standardInput.read(
              upToCount: min(65536, maxRequest + 1 - buffer.count)),
            !part.isEmpty
          {
            buffer.append(part)
          }
          input = buffer
        } catch { fail("无法从标准输入读取参数。") }
      }
      guard input.count <= maxRequest,
        let args = (try? JSONSerialization.jsonObject(with: input)) as? Fields
      else {
        fail("请提供 2 MiB 内的 JSON 参数对象。")
      }
      Task { @MainActor in
        do {
          if op == "tools" {
            send(try await rpc.engine.catalog(readOnly))
          } else {
            send(try await rpc.engine.call(op, args, space))
          }
          exit(0)
        } catch {
          fail((error as? Rejected)?.message ?? "无法完成导图操作。请确认安装完整并检查访问权限。")
        }
      }
    }
    app.run()
  }
}
