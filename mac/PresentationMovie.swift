import AVFoundation
import AppKit
import UniformTypeIdentifiers

// All images are rasterized by the same page renderer used for the preview.
// Return the timestamps to WebKit for an optional, independently saved SRT.
struct PresentationMovie {
  struct Page {
    let data: Data
    let seconds: Double
    let text: String
  }
  struct Output {
    let file: URL
    let directory: URL
    let times: [[String: Int]]
    func discard() { try? FileManager.default.removeItem(at: directory) }
    @MainActor func save(_ name: String, test: URL?) throws -> Payload? {
      let destination: URL
      if let test {
        destination = test
      } else {
        let panel = NSSavePanel()
        panel.title = "保存演示视频"
        panel.nameFieldStringValue = name
        panel.canCreateDirectories = true
        panel.allowedContentTypes = [.mpeg4Movie]
        guard panel.runModal() == .OK, let url = panel.url else { return nil }
        destination = url
      }
      let data = try Data(contentsOf: file, options: .mappedIfSafe)
      guard !data.isEmpty else { throw Notice("没有可导出的视频内容。") }
      try data.write(to: destination, options: .atomic)
      return ["name": destination.lastPathComponent, "times": times]
    }
  }

  let width: Int
  let height: Int
  let transition: String
  let voice: String
  let rate: Int
  let pages: [Page]
  private let fps: Int32 = 24
  private func when(_ tick: Int) -> CMTime {
    return CMTime(value: Int64(tick), timescale: fps)
  }

  init(_ request: Payload) throws {
    guard let width = request["width"] as? Int, [1280, 1920].contains(width),
      let transition = request["transition"] as? String,
      ["fade", "cut", "wipe"].contains(transition),
      let voice = request["speaker"] as? String, ["Tingting", "Samantha"].contains(voice),
      let rate = request["speed"] as? Int, (100...300).contains(rate),
      let list = request["pages"] as? [Payload], (1...100).contains(list.count)
    else { throw Notice("请检查演示视频的清晰度、配音和页数。") }
    self.width = width
    self.height = width * 9 / 16
    self.transition = transition
    self.voice = voice
    self.rate = rate
    var bytes = 0
    var characters = 0
    var frames: [Page] = []
    for item in list {
      guard let raw = item["image"] as? String, raw.utf8.count < 10_000_000,
        let seconds = item["seconds"] as? Double, (2...30).contains(seconds),
        let text = item["text"] as? String, text.utf16.count <= 3000,
        let data = Data(base64Encoded: raw), data.starts(with: [0xff, 0xd8, 0xff])
      else { throw Notice("画面或配音文字无效，请检查内容。") }
      bytes += data.count
      characters += text.utf16.count
      guard bytes <= 48_000_000, characters <= 30000 else {
        throw Notice("演示内容过多，请降低清晰度或分段导出。")
      }
      frames.append(Page(data: data, seconds: seconds, text: text))
    }
    pages = frames
  }

  private func frame(_ page: Page) throws -> CGImage {
    guard let src = CGImageSourceCreateWithData(page.data as CFData, nil),
      let info = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
      info[kCGImagePropertyPixelWidth] as? Int == width,
      info[kCGImagePropertyPixelHeight] as? Int == height,
      let pic = CGImageSourceCreateImageAtIndex(
        src, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary)
    else { throw Notice("无法读取演示画面。") }
    return pic
  }

  private func append(
    _ image: CGImage, from previous: CGImage?, fraction: CGFloat, at tick: Int,
    writer: AVAssetWriter, input: AVAssetWriterInput, adaptor: AVAssetWriterInputPixelBufferAdaptor
  ) async throws {
    let deadline = Date().addingTimeInterval(25)
    while !input.isReadyForMoreMediaData {
      try Task.checkCancellation()
      guard writer.status == .writing, Date() < deadline else { throw Notice("视频编码等待超时，请降低清晰度。") }
      try await Task.sleep(nanoseconds: 6_000_000)
    }
    try Task.checkCancellation()
    try autoreleasepool {
      var pixelBuffer: CVPixelBuffer?
      guard let pool = adaptor.pixelBufferPool,
        CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pixelBuffer) == kCVReturnSuccess,
        let buffer = pixelBuffer
      else { throw Notice("编码画面时内存不足。") }
      CVPixelBufferLockBaseAddress(buffer, [])
      do {
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        guard
          let ctx = CGContext(
            data: CVPixelBufferGetBaseAddress(buffer), width: width, height: height,
            bitsPerComponent: 8,
            bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue
              | CGImageAlphaInfo.noneSkipFirst.rawValue)
        else { throw Notice("无法创建视频画布。") }
        let box = CGRect(x: 0, y: 0, width: width, height: height)
        if let previous, fraction < 1 {
          ctx.draw(previous, in: box)
          let ease = fraction * fraction * (3 - 2 * fraction)
          if transition == "wipe" {
            ctx.clip(to: CGRect(x: 0, y: 0, width: CGFloat(width) * ease, height: CGFloat(height)))
          } else {
            ctx.setAlpha(ease)
          }
        }
        ctx.draw(image, in: box)
      }
      guard adaptor.append(buffer, withPresentationTime: when(tick)) else {
        throw writer.error ?? Notice("无法写入演示画面。")
      }
    }
  }

  // The voice is selected from fixed system voices. The user's plain text is
  // supplied via a private file and cannot be interpreted as command options
  // or as embedded speech synthesizer commands.
  private func narrate(_ page: Page, _ directory: URL, _ index: Int) async throws -> AVURLAsset {
    let text = directory.appendingPathComponent("voice.txt")
    let audio = directory.appendingPathComponent("voice-\(index).aiff")
    let normalized = page.text.replacingOccurrences(of: "[", with: "（")
      .replacingOccurrences(of: "]", with: "）").replacingOccurrences(of: "\0", with: " ")
    try normalized.write(to: text, atomically: true, encoding: .utf8)
    let job = Process()
    job.executableURL = URL(fileURLWithPath: "/usr/bin/say")
    job.arguments = ["-v", voice, "-r", String(rate), "-f", text.path, "-o", audio.path]
    job.standardInput = FileHandle.nullDevice
    job.standardOutput = FileHandle.nullDevice
    job.standardError = FileHandle.nullDevice
    try job.run()
    defer { if job.isRunning { job.terminate() } }
    let until = Date().addingTimeInterval(90)
    while job.isRunning {
      try Task.checkCancellation()
      guard Date() < until else { throw Notice("第 \(index+1) 页朗读时间过长，请缩短文字。") }
      try await Task.sleep(nanoseconds: 30_000_000)
    }
    let source = AVURLAsset(url: audio)
    guard job.terminationStatus == 0,
      let duration = try? await source.load(.duration), duration.isNumeric, duration.seconds > 0
    else { throw Notice("无法朗读第 \(index+1) 页，请检查系统语音，或改为静音导出。") }
    return source
  }

  private func encode(_ input: AVAsset, preset: String, url: URL, format: AVFileType) async throws {
    try Task.checkCancellation()
    guard let export = AVAssetExportSession(asset: input, presetName: preset) else {
      throw Notice("无法创建系统视频编码器。")
    }
    export.outputURL = url
    export.outputFileType = format
    export.shouldOptimizeForNetworkUse = true
    await withTaskCancellationHandler(
      operation: { await export.export() }, onCancel: { export.cancelExport() })
    try Task.checkCancellation()
    guard export.status == .completed else { throw export.error ?? Notice("音轨合并未完成。") }
  }

  private func mix(_ video: URL, speech: AVMutableComposition, directory: URL) async throws -> URL {
    let audio = directory.appendingPathComponent("narration.m4a")
    try await encode(speech, preset: AVAssetExportPresetAppleM4A, url: audio, format: .m4a)
    let mixed = AVMutableComposition()
    for (file, type) in [(video, AVMediaType.video), (audio, AVMediaType.audio)] {
      let source = AVURLAsset(url: file)
      guard let track = try await source.loadTracks(withMediaType: type).first,
        let target = mixed.addMutableTrack(
          withMediaType: type, preferredTrackID: kCMPersistentTrackID_Invalid)
      else { throw Notice("无法载入演示音视频轨道。") }
      let time = try await track.load(.timeRange)
      try target.insertTimeRange(time, of: track, at: .zero)
    }
    let output = directory.appendingPathComponent("presentation.mp4")
    try await encode(mixed, preset: AVAssetExportPresetPassthrough, url: output, format: .mp4)
    return output
  }

  func render(progress: @escaping (Int) async -> Void) async throws -> Output {
    let dir = try LocalSpeech.workspace()
    var finished = false
    defer { if !finished { try? FileManager.default.removeItem(at: dir) } }
    let url = dir.appendingPathComponent("slides.mp4")
    let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
    let settings: [String: Any] = [
      AVVideoCodecKey: AVVideoCodecType.h264,
      AVVideoWidthKey: width, AVVideoHeightKey: height,
      AVVideoCompressionPropertiesKey: [
        AVVideoAverageBitRateKey: width == 1920 ? 7_200_000 : 4_800_000,
        AVVideoExpectedSourceFrameRateKey: Int(fps),
        AVVideoAllowFrameReorderingKey: false,
        AVVideoMaxKeyFrameIntervalDurationKey: 3,
      ],
    ]
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
    input.expectsMediaDataInRealTime = false
    let attributes: [String: Any] = [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height,
      kCVPixelBufferCGImageCompatibilityKey as String: true,
      kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
    ]
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(
      assetWriterInput: input, sourcePixelBufferAttributes: attributes)
    guard writer.canAdd(input) else { throw Notice("系统不支持所选视频设置。") }
    writer.add(input)
    guard writer.startWriting() else { throw writer.error ?? Notice("无法开始视频编码。") }
    defer { if writer.status == .writing { writer.cancelWriting() } }
    writer.startSession(atSourceTime: .zero)
    let narration = AVMutableComposition()
    guard
      let audio = narration.addMutableTrack(
        withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
    else { throw Notice("无法创建音轨。") }
    var position = 0
    var previous: CGImage?
    var times: [[String: Int]] = []
    var hasAudio = false
    for (i, page) in pages.enumerated() {
      try Task.checkCancellation()
      var length = Int(ceil(page.seconds * Double(fps)))
      let start = when(position)
      var speechEnd = start.seconds
      if !page.text.isEmpty {
        let source = try await narrate(page, dir, i)
        guard let voice = try await source.loadTracks(withMediaType: .audio).first else {
          throw Notice("配音文件没有音轨。")
        }
        let span = try await voice.load(.timeRange)
        try audio.insertTimeRange(
          span, of: voice, at: CMTimeAdd(start, CMTime(value: 350, timescale: 1000)))
        speechEnd = start.seconds + 0.35 + span.duration.seconds
        length = max(length, Int(ceil((span.duration.seconds + 0.95) * Double(fps))))
        hasAudio = true
      }
      let end = when(position + length)
      guard end.seconds <= 1800 else { throw Notice("加入配音后视频超过 30 分钟，请减少页数。") }
      times.append([
        "start": Int((1000 * start.seconds).rounded()), "end": Int((1000 * end.seconds).rounded()),
        "speechEnd": Int((1000 * speechEnd).rounded()),
      ])
      let image = try frame(page)
      // A static slide needs one sample per second between transitions.
      // Timestamps on the 24 fps grid keep decoding quick and files small.
      let count = (i == 0 || transition == "cut") ? 1 : 10
      for k in 0..<count {
        try await append(
          image, from: previous, fraction: CGFloat(k + 1) / CGFloat(count), at: position + k,
          writer: writer, input: input, adaptor: adaptor)
      }
      for k in stride(from: Int(fps), to: length - 1, by: Int(fps)) {
        try await append(
          image, from: nil, fraction: 1, at: position + k, writer: writer, input: input,
          adaptor: adaptor)
      }
      try await append(
        image, from: nil, fraction: 1, at: position + length - 1, writer: writer, input: input,
        adaptor: adaptor)
      previous = image
      position += length
      await progress(i + 1)
    }
    input.markAsFinished()
    writer.endSession(atSourceTime: when(position))
    await writer.finishWriting()
    try Task.checkCancellation()
    guard writer.status == .completed else { throw writer.error ?? Notice("视频未能完成编码。") }
    let output = hasAudio ? try await mix(url, speech: narration, directory: dir) : url
    try Task.checkCancellation()
    finished = true
    return Output(file: output, directory: dir, times: times)
  }
}
