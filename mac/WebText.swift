import Foundation

// Called solely from the explicit "读取网页" action. The result is parsed in
// an inert template or through PDFKit. No scripts or browser session.
enum WebText {
  static func read(_ raw: String) async throws -> Payload {
    guard raw.utf8.count <= 4096, let url = URL(string: raw), url.scheme == "https",
      let host = url.host?.lowercased(), host.contains("."),
      !host.hasSuffix(".local"), !host.hasSuffix(".localhost"),
      !host.hasSuffix(".internal"), !host.hasSuffix(".arpa"),
      !host.contains(":"), host.last?.isNumber == false,
      url.user == nil, url.password == nil, (url.port ?? 443) == 443
    else {
      throw Notice("请输入不含账号信息的公开 HTTPS 网页地址。")
    }
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.httpCookieStorage = nil
    config.urlCredentialStorage = nil
    config.urlCache = nil
    config.timeoutIntervalForResource = 25
    config.timeoutIntervalForRequest = 15
    let session = URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    var request = URLRequest(url: url)
    request.setValue(
      "text/html, application/xhtml+xml, text/plain, text/markdown, application/pdf",
      forHTTPHeaderField: "Accept")
    let (stream, response) = try await session.bytes(for: request)
    guard let http = response as? HTTPURLResponse else { throw Notice("网页服务未响应。") }
    if (300..<400).contains(http.statusCode) {
      throw Notice("网页要求跳转。请在浏览器确认最终网址后粘贴。")
    }
    guard (200..<300).contains(http.statusCode) else {
      throw Notice("网页返回 HTTP \(http.statusCode)，请直接粘贴可读取的正文。")
    }
    let allowed = [
      "text/html", "application/xhtml+xml", "text/plain", "text/markdown", "application/pdf",
    ]
    guard let mime = http.mimeType, allowed.contains(mime) else {
      throw Notice("只支持公开的文字网页和 PDF。")
    }
    let pdf = mime == "application/pdf"
    let cap = (pdf ? 24 : 4) * 1024 * 1024
    let limitError = pdf ? "在线 PDF 超过 24 MB，请从本机文件导入。" : "网页超过 4 MB。"
    if response.expectedContentLength > Int64(cap) { throw Notice(limitError) }
    var data = Data()
    for try await byte in stream {
      if data.count >= cap { throw Notice(limitError) }
      data.append(byte)
    }
    try Task.checkCancellation()
    if pdf { return try pdfMaterial(data) }
    return [
      "data": data.base64EncodedString(),
      "type": http.value(forHTTPHeaderField: "Content-Type") ?? mime,
    ]
  }
  static func pdfMaterial(_ data: Data) throws -> Payload {
    guard data.starts(with: Data("%PDF-".utf8)), data.count <= 24 * 1024 * 1024 else {
      throw Notice("网页返回的文件不是有效 PDF。")
    }
    return ["pdf": try LocalMedia.extract(nil, bytes: data)]
  }
}
