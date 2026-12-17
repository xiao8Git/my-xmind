import AppKit
import Foundation
import WebKit

@MainActor
final class Engine: NSObject, WKNavigationDelegate {
  private let view: WKWebView
  private var loading = false
  private var ready = false

  override init() {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.preferences.javaScriptCanOpenWindowsAutomatically = false
    view = WKWebView(frame: .zero, configuration: config)
    super.init()
    view.navigationDelegate = self
    view.allowsLinkPreview = false
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    // No file:// navigation, external site or JavaScript bridge.
    decisionHandler(action.request.url?.absoluteString == "about:blank" ? .allow : .cancel)
  }
  func webView(_ webView: WKWebView, didFinish _: WKNavigation!) {
    loading = false
    ready = true
  }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    loading = false
    ready = false
  }
  private func start() async throws {
    if ready { return }
    guard let binary = Bundle.main.executableURL?.resolvingSymlinksInPath() else {
      throw Rejected("请从完整的枝图安装包中使用命令行。")
    }
    let directory = binary.deletingLastPathComponent()
    let file =
      directory.lastPathComponent == "Helpers"
      ? directory.deletingLastPathComponent().appendingPathComponent("Resources/Agent.html")
      : directory.appendingPathComponent("Agent.html")
    let html = try String(contentsOf: file, encoding: .utf8)
    loading = true
    view.loadHTMLString(html, baseURL: nil)
    for _ in 0..<300 {
      if !loading { break }
      try await Task.sleep(nanoseconds: 50_000_000)
    }
    if !ready { throw Rejected("导图组件无法启动，请确认当前为 Mac 图形会话。") }
  }
  private func invoke(
    _ name: String, _ args: Fields, _ readOnly: Bool,
    _ source: Data? = nil, _ revision: String? = nil
  ) async throws -> Fields {
    try await start()
    var inputs: Fields = [
      "tool": name, "args": args, "readonly": readOnly,
      "base64": NSNull(), "revision": NSNull(),
    ]
    if let source, let revision {
      inputs["base64"] = source.base64EncodedString()
      inputs["revision"] = revision
    }
    try Task.checkCancellation()
    let result = try await view.callAsyncJavaScript(
      "return window.zhituInvoke(tool,args,readonly,base64,revision)",
      arguments: inputs, in: nil, contentWorld: .page)
    try Task.checkCancellation()
    guard let json = result as? String,
      let obj = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? Fields
    else {
      throw Rejected("无法读取导图处理结果。")
    }
    if let msg = obj["error"] as? String { throw Rejected(msg) }
    return obj
  }
  func catalog(_ readOnly: Bool) async throws -> Fields {
    let reply = try await invoke("catalog", [:], readOnly)
    guard let data = reply["data"] as? Fields else { throw Rejected("工具列表不可用。") }
    return data
  }
  func call(_ name: String, _ args: Fields, _ folder: Workspace) async throws -> Fields {
    let write = ["create", "edit", "convert"].contains(name)
    guard write || ["list", "read", "check"].contains(name) else { throw Rejected("未知操作。") }
    if write && folder.readOnly { throw Rejected("当前连接为只读模式。") }
    if name == "list" {
      _ = try await invoke(name, args, folder.readOnly)
      return try folder.list(args)
    }
    let output = args["output"] as? String
    if let output, !Workspace.valid(output) { throw Rejected("请使用文件夹内新的 .xmind 文件名。") }
    var source: Data?
    var revision: String?
    if name != "create" {
      guard let file = args["file"] as? String else { throw Rejected("缺少导图文件名 file。") }
      let bytes = try folder.read(file)
      let hash = digest(bytes)
      if write && args["revision"] as? String != hash {
        throw Rejected("文件版本不符，请重新读取导图并提供对应的 revision。")
      }
      source = bytes
      revision = hash
    }
    let reply = try await invoke(name, args, folder.readOnly, source, revision)
    guard var data = reply["data"] as? Fields else { throw Rejected("缺少处理结果。") }
    if let output, write {
      guard let payload = reply["archive"] as? String, let bytes = Data(base64Encoded: payload)
      else {
        throw Rejected("没有已校验的导图，未生成文件。")
      }
      if let revision, let old = args["file"] as? String {
        guard digest(try folder.read(old)) == revision else {
          throw Rejected("处理时发现原件有变动，未生成副本。请重新读取。")
        }
      }
      try folder.create(output, bytes)
      data["output"] = output
      data["revision"] = digest(bytes)
    }
    return data
  }
}
