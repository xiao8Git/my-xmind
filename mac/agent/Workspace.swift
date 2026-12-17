import CryptoKit
import Darwin
import Foundation

typealias Fields = [String: Any]
struct Rejected: LocalizedError {
  let message: String
  init(_ message: String) { self.message = message }
  var errorDescription: String? { message }
}
func digest(_ bytes: Data) -> String {
  SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
}

// Keep a handle to the chosen folder. A call can supply only a single
// non-hidden workbook name, never a relative/absolute path or another root.
final class Workspace {
  let readOnly: Bool
  private let root: Int32
  private let fileLimit = 128 * 1024 * 1024
  init(_ folder: String, _ readOnly: Bool) throws {
    guard !folder.isEmpty else { throw Rejected("请指定本地导图文件夹。") }
    let handle = Darwin.open(folder, O_RDONLY | O_DIRECTORY | O_CLOEXEC)
    guard handle >= 0 else { throw Rejected("无法访问所选文件夹。") }
    root = handle
    self.readOnly = readOnly
  }
  deinit { close(root) }
  static func valid(_ name: String) -> Bool {
    !name.isEmpty && !name.hasPrefix(".") && name.utf8.count <= 255
      && name.lowercased().hasSuffix(".xmind")
      && name.rangeOfCharacter(from: CharacterSet(charactersIn: "/\\:").union(.controlCharacters))
        == nil
      && name.trimmingCharacters(in: .whitespacesAndNewlines) == name
  }
  private func info(_ name: String) -> stat? {
    guard Self.valid(name) else { return nil }
    var s = stat()
    guard fstatat(root, name, &s, AT_SYMLINK_NOFOLLOW) == 0,
      (s.st_mode & S_IFMT) == S_IFREG, s.st_nlink == 1
    else { return nil }
    return s
  }
  func list(_ options: Fields) throws -> Fields {
    let fd = openat(root, ".", O_RDONLY | O_DIRECTORY | O_CLOEXEC)
    guard fd >= 0 else { throw Rejected("无法列出导图文件。") }
    guard let dir = fdopendir(fd) else {
      close(fd)
      throw Rejected("读取文件夹失败。")
    }
    defer { closedir(dir) }
    let offset = options["offset"] as? Int ?? 0
    let limit = options["limit"] as? Int ?? 75
    guard (0...1_000_000).contains(offset) && (1...150).contains(limit) else {
      throw Rejected("请检查分页参数。")
    }
    var names = [String]()
    while let item = readdir(dir) {
      let name = withUnsafePointer(to: &item.pointee.d_name) { p in
        p.withMemoryRebound(to: CChar.self, capacity: Int(item.pointee.d_namlen) + 1) {
          String(validatingUTF8: $0)
        }
      }
      if let name, info(name) != nil { names.append(name) }
    }
    names.sort()
    let slice = names.dropFirst(offset).prefix(limit)
    var data: Fields = [
      "files": slice.map { $0.precomposedStringWithCanonicalMapping },
      "total": names.count, "readOnly": readOnly,
    ]
    if offset + slice.count < names.count { data["nextOffset"] = offset + slice.count }
    return data
  }
  func read(_ name: String) throws -> Data {
    guard let expected = info(name), expected.st_size > 0, expected.st_size <= fileLimit else {
      throw Rejected("请选择指定文件夹中 128 MB 内的普通 .xmind 文件，不接受链接。")
    }
    let fd = openat(root, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
    guard fd >= 0 else { throw Rejected("无法读取导图。") }
    let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    defer { try? handle.close() }
    var actual = stat()
    guard
      fstat(fd, &actual) == 0 && actual.st_dev == expected.st_dev
        && actual.st_ino == expected.st_ino
        && (actual.st_mode & S_IFMT) == S_IFREG && actual.st_nlink == 1
    else {
      throw Rejected("文件已被替换，请重新读取。")
    }
    guard let data = try handle.read(upToCount: fileLimit + 1), data.count == expected.st_size,
      data.count <= fileLimit
    else { throw Rejected("文件大小有变化，请重试。") }
    return data
  }
  func create(_ name: String, _ data: Data) throws {
    guard !readOnly else { throw Rejected("当前文件夹以只读方式打开。") }
    guard Self.valid(name), !data.isEmpty, data.count <= fileLimit else {
      throw Rejected("请使用新的 .xmind 名称，并将文件控制在 128 MB 内。")
    }
    let temp = ".zhitu-" + UUID().uuidString
    let fd = openat(root, temp, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0o600)
    guard fd >= 0 else { throw Rejected("文件夹不可写。") }
    let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    var published = false
    defer {
      try? handle.close()
      if !published { _ = unlinkat(root, temp, 0) }
    }
    try handle.write(contentsOf: data)
    try handle.synchronize()
    try Task.checkCancellation()
    // No gap between checking existence and publishing the finished file.
    guard renameatx_np(root, temp, root, name, UInt32(RENAME_EXCL)) == 0 else {
      throw Rejected(errno == EEXIST ? "文件已存在，请另取文件名。原件未改动。" : "无法创建文件，请检查权限。")
    }
    published = true
  }
}
