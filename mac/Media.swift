import AppKit
import ImageIO
import PDFKit
import UniformTypeIdentifiers
import Vision

enum LocalMedia {
  @MainActor static func printMap(_ input: Payload) throws -> Bool {
    guard let encoded = input["data"] as? String, let data = Data(base64Encoded: encoded),
      let pdf = PDFDocument(data: data), pdf.pageCount > 0
    else { throw Notice("无法生成打印文件。") }
    let settings = NSPrintInfo.shared.copy() as! NSPrintInfo
    if let size = pdf.page(at: 0)?.bounds(for: .mediaBox).size {
      settings.orientation = size.width > size.height ? .landscape : .portrait
    }
    settings.horizontalPagination = .fit
    settings.verticalPagination = .fit
    guard
      let job = pdf.printOperation(for: settings, scalingMode: .pageScaleToFit, autoRotate: true)
    else {
      throw Notice("无法打开系统打印窗口。")
    }
    job.jobTitle = input["name"] as? String ?? "枝图"
    job.showsPrintPanel = true
    job.showsProgressPanel = true
    return job.run()
  }
  @MainActor static func chooseSource() throws -> URL? {
    let panel = NSOpenPanel()
    panel.title = "从图片或 PDF 提取文字"
    panel.prompt = "提取文字"
    panel.allowedContentTypes = [.image, .pdf]
    panel.allowsMultipleSelection = false
    panel.canChooseDirectories = false
    guard panel.runModal() == .OK, let url = panel.url else { return nil }
    let values = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
    guard url.isFileURL, values.isRegularFile == true, let size = values.fileSize, size > 0,
      size <= 128 * 1024 * 1024
    else {
      throw Notice("请选择不超过 128 MB 的本地图片或 PDF。")
    }
    return url
  }
  static func recognize(_ image: CGImage) throws -> String {
    try Task.checkCancellation()
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US", "zh-Hant"]
    request.usesLanguageCorrection = true
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(
      separator: "\n")
  }
  static func readImage(_ source: CGImageSource) throws -> String {
    let opts: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: 3600,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, opts as CFDictionary) else {
      throw Notice("无法读取图片。")
    }
    return try recognize(image)
  }
  static func readPDF(_ pdf: PDFDocument) throws -> (String, Bool) {
    guard !pdf.isLocked, pdf.allowsCopying else { throw Notice("PDF 已加密或限制复制，请选择允许提取文字的文件。") }
    var text = ""
    var partial = false
    for i in 0..<min(120, pdf.pageCount) {
      try Task.checkCancellation()
      guard let page = pdf.page(at: i) else { continue }
      let value: String = try autoreleasepool {
        let plain = (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !plain.isEmpty { return plain }
        let size = page.bounds(for: .cropBox).size
        guard size.width > 0, size.height > 0 else { return "" }
        let f = min(3, 2300 / max(size.width, size.height))
        guard
          let image = page.thumbnail(
            of: NSSize(width: size.width * f, height: size.height * f), for: .cropBox
          )
          .cgImage(forProposedRect: nil, context: nil, hints: nil)
        else { return "" }
        return try recognize(image)
      }
      if !value.isEmpty {
        if !text.isEmpty { text += "\n\n" }
        text += value
      }
      if text.count >= 120000 {
        partial = i + 1 < pdf.pageCount || text.count > 120000
        break
      }
    }
    return (String(text.prefix(120000)), partial || pdf.pageCount > 120)
  }
  static func extract(_ url: URL?, bytes: Data?) throws -> Payload {
    let raw: String
    var partial = false
    if let url = url, url.pathExtension.lowercased() == "pdf" {
      guard let pdf = PDFDocument(url: url) else { throw Notice("无法打开 PDF。") }
      (raw, partial) = try readPDF(pdf)
    } else if let bytes, bytes.count <= 48 * 1024 * 1024, bytes.starts(with: Data("%PDF-".utf8)) {
      guard let pdf = PDFDocument(data: bytes) else { throw Notice("无法打开 PDF。") }
      (raw, partial) = try readPDF(pdf)
    } else {
      let source: CGImageSource?
      if let url = url {
        source = CGImageSourceCreateWithURL(url as CFURL, nil)
      } else if let bytes = bytes, bytes.count <= 48 * 1024 * 1024 {
        source = CGImageSourceCreateWithData(bytes as CFData, nil)
      } else {
        source = nil
      }
      guard let source = source else { throw Notice("请选择可读取的图片。") }
      raw = try readImage(source)
      partial = raw.count > 120000
    }
    try Task.checkCancellation()
    guard !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      throw Notice("没有识别出文字，请尝试更清晰的图片。")
    }
    return ["text": String(raw.prefix(120000)), "partial": partial]
  }
}
