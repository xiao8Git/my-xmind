import AppKit
import WebKit

@main struct Launch {
  @MainActor static func main() {
    let app = NSApplication.shared
    let delegate = AppHost()
    app.setActivationPolicy(.regular)
    app.delegate = delegate
    withExtendedLifetime(delegate) { app.run() }
  }
}

@MainActor
final class AppHost: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate,
  WKUIDelegate, WKScriptMessageHandlerWithReply
{
  var window: NSWindow!
  var web: WKWebView!
  let documents = Documents()
  var drafts = Drafts()
  let room = RoomProcess()
  var ready = false
  var pendingURL: URL?
  var closing = false
  var update: AppUpdate?
  var applyingUpdate = false
  var page: URL!
  var operations = [String: Task<Void, Never>]()
  var titleWatch: NSKeyValueObservation?

  func applicationDidFinishLaunching(_ notification: Notification) {
    #if CHECK_APP
      configureCheck()
    #endif
    page = Bundle.main.url(forResource: "index", withExtension: "html")
    guard page != nil else {
      problem("应用资源不完整，请重新构建枝图。")
      NSApp.terminate(nil)
      return
    }
    installMenu()
    let bounds = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
    let rect = NSRect(
      x: 0, y: 0, width: min(1450, bounds.width - 54), height: min(930, bounds.height - 80))
    window = NSWindow(
      contentRect: rect, styleMask: [.titled, .closable, .resizable, .miniaturizable],
      backing: .buffered, defer: false)
    window.title = "枝图"
    window.minSize = NSSize(width: 810, height: 565)
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.titlebarSeparatorStyle = .line
    window.center()
    #if !CHECK_APP
      window.setFrameAutosaveName("ZhituWindow")
    #endif
    let config = WKWebViewConfiguration()
    config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "zhitu")
    config.preferences.javaScriptCanOpenWindowsAutomatically = false
    #if CHECK_APP
      config.websiteDataStore = .nonPersistent()
    #endif
    web = WKWebView(frame: rect, configuration: config)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = false
    web.allowsMagnification = false
    titleWatch = web.observe(\.title, options: [.new]) { [weak self] view, _ in
      DispatchQueue.main.async { self?.window.title = view.title ?? "枝图" }
    }
    window.contentView = web
    #if !CHECK_APP
      window.makeKeyAndOrderFront(nil)
    #endif
    window.makeFirstResponder(web)
    web.loadFileURL(page, allowingReadAccessTo: page)
  }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    NSApp.terminate(nil)
    return false
  }
  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    if applyingUpdate || !ready { return .terminateNow }
    if closing { return .terminateLater }
    closing = true
    let finish: (Bool) -> Void = { [weak self] successful in
      guard let self, self.closing else { return }
      self.closing = false
      var allow = successful
      if !successful {
        let alert = NSAlert()
        alert.messageText = "本机草稿尚未保存"
        alert.informativeText = "建议返回编辑器，把导图另存为 .xmind 文件后再退出。"
        alert.addButton(withTitle: "返回编辑器")
        alert.addButton(withTitle: "仍然退出")
        allow = alert.runModal() == .alertSecondButtonReturn
      }
      sender.reply(toApplicationShouldTerminate: allow)
    }
    send("flush", completion: finish)
    DispatchQueue.main.asyncAfter(deadline: .now() + 12) { finish(false) }
    return .terminateLater
  }
  func applicationWillTerminate(_ notification: Notification) {
    update?.cancel()
    for operation in operations.values { operation.cancel() }
    room.stop()
  }
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool
  {
    window?.makeKeyAndOrderFront(nil)
    return true
  }

  func application(_ sender: NSApplication, openFiles filenames: [String]) {
    guard let name = filenames.first else {
      sender.reply(toOpenOrPrint: .failure)
      return
    }
    let url = URL(fileURLWithPath: name)
    if !ready {
      pendingURL = url
      sender.reply(toOpenOrPrint: .success)
    } else {
      do {
        let payload = try documents.read(url)
        send("file", value: payload) { ok in sender.reply(toOpenOrPrint: ok ? .success : .failure) }
        window.makeKeyAndOrderFront(nil)
      } catch {
        problem(error.localizedDescription)
        sender.reply(toOpenOrPrint: .failure)
      }
    }
  }
  func send(_ name: String, value: Payload? = nil, completion: ((Bool) -> Void)? = nil) {
    guard ready else {
      completion?(false)
      return
    }
    let args: [String: Any] = ["command": name, "item": (value as Any?) ?? NSNull()]
    Task { @MainActor in
      let result = try? await web.callAsyncJavaScript(
        "return await window.zhituNative(command, item)", arguments: args, in: nil,
        contentWorld: .page)
      completion?((result as? Bool) == true)
    }
  }
  func problem(_ message: String) {
    #if CHECK_APP
      checkFailed(message)
    #else
      let alert = NSAlert()
      alert.messageText = "枝图"
      alert.informativeText = message
      alert.runModal()
    #endif
  }
  func webView(
    _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    if navigationAction.targetFrame?.isMainFrame == true, let url = navigationAction.request.url,
      url.isFileURL, url.standardizedFileURL.path == page.standardizedFileURL.path
    {
      decisionHandler(.allow)
    } else {
      decisionHandler(.cancel)
    }
  }
  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    problem("无法载入本地编辑器。" + error.localizedDescription)
  }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    ready = false
    update?.cancel()
    for operation in operations.values { operation.cancel() }
    room.stop()
    problem("编辑进程已意外停止，将从最近的本机草稿重新打开。")
    webView.loadFileURL(page, allowingReadAccessTo: page)
  }
  func webView(
    _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void
  ) {
    guard frame.isMainFrame else {
      completionHandler(nil)
      return
    }
    let panel = NSOpenPanel()
    panel.canChooseDirectories = false
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.beginSheetModal(for: window) { response in
      completionHandler(response == .OK ? panel.urls : nil)
    }
  }

  private func videoProgress(_ requestID: String, _ count: Int) async {
    guard !Task.isCancelled else { return }
    _ = try? await web.callAsyncJavaScript(
      "window.zhituVideoProgress?.(requestID,count)",
      arguments: ["requestID": requestID, "count": count], in: nil, contentWorld: .page)
  }
  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler: @escaping (Any?, String?) -> Void
  ) {
    guard message.frameInfo.isMainFrame, message.webView === web,
      web.url?.standardizedFileURL.path == page.path,
      let request = message.body as? Payload, let action = request["action"] as? String
    else {
      replyHandler(nil, "无效的应用请求。")
      return
    }
    let key = request["key"] as? String ?? ""
    let requestID = request["requestId"] as? String ?? ""
    do {
      var output: Any? = nil
      switch action {
      case "ready":
        ready = true
        #if CHECK_APP
          DispatchQueue.main.async { self.runCheck() }
        #endif
        if let url = pendingURL {
          pendingURL = nil
          output = try documents.read(url)
        }
      case "opened":
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
        if CommandLine.arguments.contains("--zhitu-updated=" + version) { output = "updated" }
        if CommandLine.arguments.contains("--zhitu-update-failed") { output = "failed" }
      case "checkUpdates", "installUpdate":
        try beginUpdate(request, installing: action == "installUpdate", reply: replyHandler)
        return
      case "cancelUpdate":
        if let pending = update, pending.requestID == requestID {
          pending.cancel()
          update = nil
        }
      case "open": output = try documents.open()
      case "agentFolder":
        let helper = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/zhitu-agent")
        guard FileManager.default.isExecutableFile(atPath: helper.path) else {
          throw Notice("找不到枝图命令行工具，请使用完整的 Mac 应用。")
        }
        #if CHECK_APP
          let chosen: URL? = drafts.folder.deletingLastPathComponent().appendingPathComponent(
            "AI 项目's 测试")
          if let chosen {
            try FileManager.default.createDirectory(at: chosen, withIntermediateDirectories: true)
          }
        #else
          let panel = NSOpenPanel()
          panel.canChooseFiles = false
          panel.canChooseDirectories = true
          panel.allowsMultipleSelection = false
          panel.canCreateDirectories = true
          panel.message = "仅为所选文件夹生成配置。请确认其中的导图可以交给外部工具读取。"
          panel.prompt = "选择文件夹"
          let chosen = panel.runModal() == .OK ? panel.url : nil
        #endif
        if let chosen {
          output = ["command": helper.path, "folder": chosen.resolvingSymlinksInPath().path]
        }
      case "save":
        #if CHECK_APP
          if let result = try captureTestExport(request) {
            output = result
          } else {
            output = try documents.save(request)
          }
        #else
          output = try documents.save(request)
        #endif
      case "draftStore":
        guard let info = request["info"] as? Payload, let data = request["data"] as? String else {
          throw Notice("缺少草稿内容。")
        }
        try drafts.store(info, data)
      case "draftLoad": output = try drafts.load(key)
      case "draftList": output = try drafts.list()
      case "draftDelete": try drafts.delete(key)
      case "link":
        guard let raw = request["url"] as? String, let url = URL(string: raw),
          ["https", "http", "mailto"].contains(url.scheme?.lowercased() ?? "")
        else { throw Notice("不支持的链接。") }
        NSWorkspace.shared.open(url)
      case "print": output = try LocalMedia.printMap(request)
      case "webText":
        guard !requestID.isEmpty, operations[requestID] == nil,
          let url = request["url"] as? String
        else { throw Notice("无效的网页请求。") }
        operations[requestID] = Task { @MainActor in
          defer { self.operations[requestID] = nil }
          do { replyHandler(try await WebText.read(url), nil) } catch is URLError {
            replyHandler(nil, "无法读取网页，请检查网络或粘贴正文。")
          } catch { replyHandler(nil, error.localizedDescription) }
        }
        return
      case "movieText":
        guard !requestID.isEmpty, operations[requestID] == nil,
          let language = request["language"] as? String,
          let voice = request["voice"] as? Bool,
          let interval = request["interval"] as? Int
        else { throw Notice("请检查提取方式。") }
        #if CHECK_APP
          let movie = drafts.folder.deletingLastPathComponent().appendingPathComponent("movie.mp4")
        #else
          guard let movie = LocalMovie.choose() else { break }
        #endif
        let worker = Task.detached(priority: .userInitiated) {
          try await LocalMovie.read(movie, language: language, voice: voice, interval: interval)
        }
        operations[requestID] = Task { @MainActor in
          defer { self.operations[requestID] = nil }
          do {
            let text = try await withTaskCancellationHandler(
              operation: { try await worker.value }, onCancel: { worker.cancel() })
            replyHandler(text, nil)
          } catch { replyHandler(nil, error.localizedDescription) }
        }
        return
      case "transcribe":
        guard !requestID.isEmpty, operations[requestID] == nil,
          let raw = request["audio"] as? String, raw.utf8.count <= 64 * 1024 * 1024,
          let language = request["language"] as? String, let type = request["type"] as? String
        else { throw Notice("请检查音频格式和大小。") }
        let timed = request["timed"] as? Bool ?? false
        let worker = Task.detached(priority: .userInitiated) {
          guard let data = Data(base64Encoded: raw) else { throw Notice("无法读取音频数据。") }
          return try await LocalSpeech.transcribe(
            data, type: type, language: language, timed: timed)
        }
        operations[requestID] = Task { @MainActor in
          defer { self.operations[requestID] = nil }
          do {
            let text = try await withTaskCancellationHandler(
              operation: { try await worker.value }, onCancel: { worker.cancel() })
            replyHandler(text, nil)
          } catch { replyHandler(nil, error.localizedDescription) }
        }
        return
      case "presentationVideo":
        guard !requestID.isEmpty, operations[requestID] == nil,
          let name = request["name"] as? String, !name.contains("/"), name.hasSuffix(".mp4")
        else { throw Notice("视频导出请求无效。") }
        let worker = Task.detached(priority: .userInitiated) { [weak self] in
          try await PresentationMovie(request).render { count in
            await self?.videoProgress(requestID, count)
          }
        }
        operations[requestID] = Task { @MainActor in
          defer { self.operations[requestID] = nil }
          do {
            let movie = try await withTaskCancellationHandler(
              operation: { try await worker.value }, onCancel: { worker.cancel() })
            defer { movie.discard() }
            try Task.checkCancellation()
            var test: URL?
            #if CHECK_APP
              test = self.drafts.folder.deletingLastPathComponent().appendingPathComponent(
                "preview.mp4")
            #endif
            if let result = try movie.save(name, test: test) {
              replyHandler(result, nil)
            } else {
              replyHandler(NSNull(), nil)
            }
          } catch { replyHandler(nil, error.localizedDescription) }
        }
        return
      case "cutout":
        guard !requestID.isEmpty, operations[requestID] == nil,
          let raw = request["image"] as? String, raw.utf8.count < 24_000_000
        else { throw Notice("请检查图片内容和大小。") }
        let worker = Task.detached(priority: .userInitiated) {
          try LocalCutout.extract(raw)
        }
        operations[requestID] = Task { @MainActor in
          defer { self.operations[requestID] = nil }
          do {
            let result = try await withTaskCancellationHandler(
              operation: { try await worker.value }, onCancel: { worker.cancel() })
            replyHandler(result, nil)
          } catch { replyHandler(nil, error.localizedDescription) }
        }
        return
      case "extractText":
        guard !requestID.isEmpty, operations[requestID] == nil else { throw Notice("提取请求无效。") }
        let bytes = (request["image"] as? String).flatMap { Data(base64Encoded: $0) }
        let url = bytes == nil ? try LocalMedia.chooseSource() : nil
        if url == nil && bytes == nil { break }
        let worker = Task.detached(priority: .userInitiated) {
          try LocalMedia.extract(url, bytes: bytes)
        }
        operations[requestID] = Task { @MainActor in
          defer { self.operations[requestID] = nil }
          do {
            let text = try await withTaskCancellationHandler(
              operation: { try await worker.value }, onCancel: { worker.cancel() })
            replyHandler(text, nil)
          } catch { replyHandler(nil, error.localizedDescription) }
        }
        return
      case "fullScreen": window.toggleFullScreen(nil)
      case "startRoom": output = try room.start(lan: request["lan"] as? Bool == true)
      case "stopRoom": room.stop()
      case "modelStatus": output = Models.status()
      case "deviceModel", "model", "models", "generateImage", "youtubeVideo":
        guard !requestID.isEmpty, operations[requestID] == nil else { throw Notice("模型请求编号无效。") }
        operations[requestID] = Task { @MainActor in
          defer { self.operations[requestID] = nil }
          do {
            let answer: String
            if action == "deviceModel" {
              answer = try await Models.local(request)
            } else {
              answer = try await Models.request(request) { piece in
                guard !Task.isCancelled else { return }
                _ = try? await self.web.callAsyncJavaScript(
                  "window.zhituModelChunk?.(requestID, piece)",
                  arguments: ["requestID": requestID, "piece": piece], in: nil, contentWorld: .page)
              }
            }
            replyHandler(answer, nil)
          } catch is URLError {
            replyHandler(nil, "无法连接模型服务，请确认服务已启动、地址与端口正确。")
          } catch { replyHandler(nil, error.localizedDescription) }
        }
        return
      case "cancelModel": operations[requestID]?.cancel()
      default: throw Notice("不支持这项操作。")
      }
      replyHandler(output ?? NSNull(), nil)
    } catch { replyHandler(nil, error.localizedDescription) }
  }
}
