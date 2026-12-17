import AppKit
import Foundation
import UniformTypeIdentifiers

typealias Payload = [String: Any]
struct Notice: LocalizedError {
  var message: String
  init(_ message: String) { self.message = message }
  var errorDescription: String? { message }
}

// One atomic file per draft. The first line is a compact index that can be
// read without touching large inline attachments when opening the library.
struct Drafts {
  let folder: URL

  init(base: URL? = nil) {
    let fm = FileManager.default
    let root = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    folder = (base ?? root.appendingPathComponent("枝图", isDirectory: true))
      .appendingPathComponent("草稿", isDirectory: true)
  }
  private func file(_ key: String) throws -> URL {
    guard key.range(of: "^[a-f0-9]{26}$", options: .regularExpression) != nil else {
      throw Notice("草稿编号无效。")
    }
    return folder.appendingPathComponent(key).appendingPathExtension("draft")
  }
  func store(_ info: Payload, _ value: String) throws {
    guard let key = info["key"] as? String, let content = value.data(using: .utf8) else {
      throw Notice("草稿无效。")
    }
    let url = try file(key)
    let fm = FileManager.default
    try fm.createDirectory(
      at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    var data = try JSONSerialization.data(withJSONObject: info)
    guard data.count < 32768 else { throw Notice("草稿名称过长。") }
    data.append(10)
    data.append(content)
    try data.write(to: url, options: .atomic)
  }
  func list() throws -> [Payload] {
    let fm = FileManager.default
    if !fm.fileExists(atPath: folder.path) { return [] }
    let urls = try fm.contentsOfDirectory(
      at: folder, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)
    return urls.compactMap { url in
      guard url.pathExtension == "draft", let handle = try? FileHandle(forReadingFrom: url) else {
        return nil
      }
      defer { try? handle.close() }
      guard let data = try? handle.read(upToCount: 32768), let end = data.firstIndex(of: 10),
        let info = (try? JSONSerialization.jsonObject(with: data[..<end])) as? Payload,
        let key = info["key"] as? String, key == url.deletingPathExtension().lastPathComponent
      else { return nil }
      return info
    }
  }
  func load(_ key: String) throws -> String {
    let data = try Data(contentsOf: file(key), options: .mappedIfSafe)
    guard let end = data.firstIndex(of: 10),
      let value = String(data: data[(end + 1)...], encoding: .utf8)
    else { throw Notice("草稿已损坏。") }
    return value
  }
  func delete(_ key: String) throws { try FileManager.default.removeItem(at: file(key)) }
}

struct FileVersion: Equatable {
  let modified: Date?
  let size: Int?
  let identity: UInt64?
  init(_ url: URL) throws {
    let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
    modified = attrs[.modificationDate] as? Date
    size = attrs[.size] as? Int
    identity = (attrs[.systemFileNumber] as? NSNumber)?.uint64Value
  }
}

// JavaScript never supplies a destination path. It can use an unguessable
// handle to the exact .xmind selected by the user, or it needs a Save panel.
@MainActor final class Documents {
  private var handles: [String: (URL, FileVersion)] = [:]
  private var recent: [String] = []
  private func register(_ url: URL, _ version: FileVersion) -> String {
    let token = UUID().uuidString
    handles[token] = (url, version)
    recent.append(token)
    if recent.count > 128 { handles.removeValue(forKey: recent.removeFirst()) }
    return token
  }
  let extensions = [
    "xmind", "md", "markdown", "txt", "opml", "mm", "json", "xml", "docx", "xlsx", "pptx", "csv",
    "tsv",
  ]
  func read(_ selected: URL) throws -> Payload {
    guard selected.isFileURL, extensions.contains(selected.pathExtension.lowercased()) else {
      throw Notice("请选择 .xmind、Word、Excel、PowerPoint、大纲或文本文件。")
    }
    let url = selected.resolvingSymlinksInPath()
    let version = try FileVersion(url)
    guard let size = version.size, size <= 128 * 1024 * 1024 else {
      throw Notice("文件超过 128 MB，请拆分后再打开。")
    }
    let data = try Data(contentsOf: url, options: .mappedIfSafe)
    guard (try FileVersion(url)) == version else { throw Notice("读取时文件已改变，请重试。") }
    var output: Payload = ["name": selected.lastPathComponent, "data": data.base64EncodedString()]
    if selected.pathExtension.lowercased() == "xmind" {
      output["token"] = register(url, version)
    }
    return output
  }
  func open() throws -> Payload? {
    let panel = NSOpenPanel()
    panel.title = "打开思维导图"
    panel.canChooseDirectories = false
    panel.allowsMultipleSelection = false
    panel.allowedContentTypes = extensions.compactMap { UTType(filenameExtension: $0) }
    guard panel.runModal() == .OK, let url = panel.url else { return nil }
    return try read(url)
  }
  func save(_ request: Payload) throws -> Payload? {
    guard let b64 = request["data"] as? String, let data = Data(base64Encoded: b64),
      let name = request["name"] as? String, !name.contains("/"), !name.isEmpty
    else { throw Notice("无法读取导出内容。") }
    var destination: URL?
    if let token = request["token"] as? String, let (url, version) = handles[token],
      name.lowercased().hasSuffix(".xmind")
    {
      if (try? FileVersion(url)) == version {
        if version.size == data.count, let current = try? Data(contentsOf: url, options: .mappedIfSafe), current == data,
          (try? FileVersion(url)) == version {
          return ["token": token, "name": url.lastPathComponent, "unchanged": true]
        }
        guard (try? FileVersion(url)) == version else { throw Notice("保存期间文件已发生变化，请另存副本。") }
        destination = url
      } else {
        let alert = NSAlert()
        alert.messageText = "原文件已在外部修改或移动"
        alert.informativeText = "为保留外部修改，请将当前内容另存为一份新文件。"
        alert.addButton(withTitle: "另存副本…")
        alert.addButton(withTitle: "取消")
        guard alert.runModal() == .alertFirstButtonReturn else { return nil }
      }
    }
    if destination == nil {
      let panel = NSSavePanel()
      panel.nameFieldStringValue = name
      panel.title = "保存到文件"
      panel.canCreateDirectories = true
      let ext = (name as NSString).pathExtension
      if !ext.isEmpty, let type = UTType(filenameExtension: ext) {
        panel.allowedContentTypes = [type]
      }
      guard panel.runModal() == .OK else { return nil }
      destination = panel.url
    }
    guard let url = destination else { return nil }
    try data.write(to: url, options: .atomic)
    var reply: Payload = ["name": url.lastPathComponent]
    if url.pathExtension.lowercased() == "xmind" && name.lowercased().hasSuffix(".xmind") {
      reply["token"] = register(url, try FileVersion(url))
      NSDocumentController.shared.noteNewRecentDocumentURL(url)
    }
    return reply
  }
}
