import AVFoundation
import AppKit
import UniformTypeIdentifiers

// The file picker is owned by AppKit. Web content receives only the selected
// transcript and optional text from sampled frames, never paths or media.
enum LocalMovie {
  @MainActor static func choose() -> URL? {
    let panel = NSOpenPanel()
    panel.title = "从视频提取文字"
    panel.prompt = "在本机提取"
    panel.allowedContentTypes = [
      .mpeg4Movie, .quickTimeMovie, UTType(filenameExtension: "m4v") ?? .movie,
    ]
    panel.allowsMultipleSelection = false
    panel.canChooseDirectories = false
    return panel.runModal() == .OK ? panel.url : nil
  }
  private static func sound(_ asset: AVURLAsset, track: AVAssetTrack, pcm: URL) throws {
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderAudioMixOutput(
      audioTracks: [track],
      audioSettings: [
        AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16000.0, AVNumberOfChannelsKey: 1,
        AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsBigEndianKey: false,
        AVLinearPCMIsNonInterleaved: false,
      ])
    output.alwaysCopiesSampleData = false
    guard reader.canAdd(output) else { throw Notice("此视频的音轨无法转换。") }
    reader.add(output)
    guard reader.startReading() else { throw Notice("无法读取音轨，请检查视频格式。") }
    defer { reader.cancelReading() }
    try Data().write(to: pcm)
    let file = try FileHandle(forWritingTo: pcm)
    defer { try? file.close() }
    var total = 0
    while reader.status == .reading {
      try Task.checkCancellation()
      let got = try autoreleasepool { () throws -> Bool in
        guard let buffer = output.copyNextSampleBuffer() else { return false }
        guard let fmt = CMSampleBufferGetFormatDescription(buffer),
          let audio = CMAudioFormatDescriptionGetStreamBasicDescription(fmt)?.pointee,
          audio.mChannelsPerFrame == 1, audio.mSampleRate == 16000, audio.mBytesPerFrame == 4,
          audio.mFormatFlags & kAudioFormatFlagIsFloat != 0,
          let data = CMSampleBufferGetDataBuffer(buffer)
        else { throw Notice("无法转换为单声道音频。") }
        let bytes = CMBlockBufferGetDataLength(data)
        let at = CMSampleBufferGetPresentationTimeStamp(buffer).seconds
        guard bytes >= 0, bytes <= 8 * 1024 * 1024, bytes % 4 == 0, at.isFinite, at >= (-1),
          at <= 1801
        else { throw Notice("视频音轨时间或长度无效。") }
        // Preserve time offsets when a movie opens with a silent lead-in.
        let expected = Int(at * 16000.0) * 4
        while total + 640 < expected {
          try Task.checkCancellation()
          let n = min(65536, expected - total)
          try file.write(contentsOf: Data(count: n))
          total += n
        }
        total += bytes
        guard total <= 1801 * 64000 else { throw Notice("请使用 30 分钟内的视频。") }
        if bytes == 0 { return true }
        var samples = Data(count: bytes)
        let code = samples.withUnsafeMutableBytes { buf in
          CMBlockBufferCopyDataBytes(
            data, atOffset: 0, dataLength: bytes, destination: buf.baseAddress!)
        }
        guard code == kCMBlockBufferNoErr else { throw Notice("视频中的音频数据不完整。") }
        try file.write(contentsOf: samples)
        return true
      }
      if !got { break }
    }
    guard reader.status == .completed, total > 32000 else { throw Notice("视频中没有可读的音频。") }
  }
  static func read(_ url: URL, language: String, voice: Bool, interval: Int) async throws -> Payload
  {
    try Task.checkCancellation()
    guard url.isFileURL, ["mov", "mp4", "m4v"].contains(url.pathExtension.lowercased()),
      try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true,
      [0, 10, 20, 30, 60].contains(interval), voice || interval > 0
    else {
      throw Notice("请选择本地 MP4、MOV 或 M4V 视频，并指定提取方式。")
    }
    let asset = AVURLAsset(
      url: url,
      options: [
        AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue,
        AVURLAssetShouldSupportAliasDataReferencesKey: false,
      ])
    let seconds = try await asset.load(.duration).seconds
    guard seconds.isFinite, seconds > 0, seconds <= 1801 else { throw Notice("请使用 30 分钟内的视频。") }
    var cues: [LocalSpeech.Cue] = []
    var warnings: [String] = []
    if voice {
      do {
        guard let track = try await asset.loadTracks(withMediaType: .audio).first else {
          throw Notice("视频没有音轨，可选择只识别画面。")
        }
        let dir = try LocalSpeech.workspace()
        defer { try? FileManager.default.removeItem(at: dir) }
        let pcm = dir.appendingPathComponent("video.pcm")
        try sound(asset, track: track, pcm: pcm)
        cues = try await LocalSpeech.recognize(pcm, language: language)
      } catch {
        try Task.checkCancellation()
        guard interval > 0 else { throw error }
        warnings.append("未提取到视频语音")
      }
    }
    if interval > 0 {
      let frames = AVAssetImageGenerator(asset: asset)
      frames.appliesPreferredTrackTransform = true
      frames.maximumSize = CGSize(width: 1800, height: 1350)
      frames.requestedTimeToleranceBefore = CMTime(seconds: 0.4, preferredTimescale: 600)
      frames.requestedTimeToleranceAfter = CMTime(seconds: 0.4, preferredTimescale: 600)
      var prior = ""
      var failed = 0
      var characters = 0
      for second in stride(from: 0.0, to: seconds, by: Double(interval)) {
        try Task.checkCancellation()
        do {
          let requested = CMTime(
            seconds: second + min(0.5, (seconds - second) * 0.5), preferredTimescale: 600)
          let (frame, actual) = try await frames.image(at: requested)
          let text = try autoreleasepool {
            try LocalMedia.recognize(frame).trimmingCharacters(in: .whitespacesAndNewlines)
          }
          let key = text.filter { !$0.isWhitespace }.lowercased()
          guard !key.isEmpty, key != prior else { continue }
          prior = key
          let start = Int(
            (actual.seconds.isFinite ? max(0, min(seconds, actual.seconds)) : second) * 100)
          cues.append(LocalSpeech.Cue(start: start, end: start + 1, text: text, screen: true))
          characters += text.count
          if characters > 120000 { break }
        } catch {
          try Task.checkCancellation()
          failed += 1
        }
      }
      if prior.isEmpty {
        warnings.append("未识别到画面文字")
      } else if failed > 0 {
        warnings.append("有 \(failed) 帧无法识别")
      }
    }
    try Task.checkCancellation()
    guard !cues.isEmpty else { throw Notice("视频中没有提取到可用文字，请检查音轨、语言和画面内容。") }
    let text = cues.sorted { $0.start < $1.start }.map { $0.formatted(true) }.joined(
      separator: "\n")
    return [
      "text": String(text.prefix(120000)), "partial": text.count > 120000,
      "warning": warnings.joined(separator: "，"),
    ]
  }
}
