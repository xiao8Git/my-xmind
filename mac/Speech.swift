import AVFoundation
import Foundation

// Decoding, resampling and transcription are all local. The helper can only
// receive the bundled model, our private PCM file, and a language enum.
enum LocalSpeech {
  private static func decode(_ url: URL, to pcm: URL) throws {
    let audio: AVAudioFile
    do {
      audio = try AVAudioFile(forReading: url, commonFormat: .pcmFormatFloat32, interleaved: false)
    } catch {
      throw Notice("无法解码录音。请改用 WAV、M4A、MP3 或其他系统支持的音频。")
    }
    let source = audio.processingFormat
    guard source.sampleRate >= 4000, source.channelCount > 0, source.channelCount <= 8,
      Double(audio.length) / source.sampleRate <= 1801
    else {
      throw Notice("请使用 30 分钟内的音频。")
    }
    guard
      let target = AVAudioFormat(
        commonFormat: .pcmFormatFloat32, sampleRate: 16000,
        channels: 1, interleaved: false),
      let converter = AVAudioConverter(from: source, to: target),
      let input = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: 16384),
      let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: 8192)
    else {
      throw Notice("无法转换此录音的声道或采样率。")
    }
    if source.channelCount > 1 { converter.downmix = true }
    try Data().write(to: pcm)
    let file = try FileHandle(forWritingTo: pcm)
    defer { try? file.close() }
    let totalFrames = audio.length
    var inputFrames: AVAudioFramePosition = 0
    var count = 0
    var finished = false
    var emptyBuffers = 0
    while !finished {
      try Task.checkCancellation()
      var failure: NSError?
      var readFailed = false
      output.frameLength = 0
      let result = converter.convert(to: output, error: &failure) { requested, status in
        do {
          guard inputFrames < totalFrames else {
            status.pointee = .endOfStream
            return nil
          }
          let n = min(
            AVAudioFramePosition(min(input.frameCapacity, requested)), totalFrames - inputFrames)
          try audio.read(into: input, frameCount: AVAudioFrameCount(n))
          if input.frameLength > 0 {
            inputFrames += AVAudioFramePosition(input.frameLength)
            status.pointee = .haveData
            return input
          }
        } catch { readFailed = true }
        status.pointee = .endOfStream
        return nil
      }
      if failure != nil || result == .error || readFailed { throw Notice("录音数据不完整，无法解码。") }
      if let samples = output.floatChannelData?.pointee, output.frameLength > 0 {
        emptyBuffers = 0
        count += Int(output.frameLength)
        guard count <= 1801 * 16000 else { throw Notice("请使用 30 分钟内的音频。") }
        try file.write(
          contentsOf: Data(
            bytes: samples, count: Int(output.frameLength) * MemoryLayout<Float>.size))
      } else {
        emptyBuffers += 1
        if emptyBuffers > 4 { throw Notice("读取音频时没有可用数据。") }
      }
      finished = result == .endOfStream
    }
    if count < 8000 { throw Notice("录音太短，请录制至少一秒。") }
  }

  struct Cue {
    let start: Int
    let end: Int
    let text: String
    let screen: Bool
    private static func stamp(_ n: Int) -> String {
      String(format: "%02d:%02d.%02d", n / 6000, n / 100 % 60, n % 100)
    }
    func formatted(_ timed: Bool) -> String {
      if screen { return "【画面 \(Self.stamp(start))】\n" + text }
      if !timed { return text }
      return "[\(Self.stamp(start)) → \(Self.stamp(end))] " + text
    }
  }
  static func workspace() throws -> URL {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(
      "zhitu-audio-" + UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(
      at: dir, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    return dir
  }
  static func transcribe(_ data: Data, type: String, language: String, timed: Bool = false)
    async throws -> Payload
  {
    try Task.checkCancellation()
    guard ["auto", "zh", "en", "ja", "ko", "fr", "de", "es", "pt", "it", "ru"].contains(language),
      ["m4a", "wav", "aif", "aiff", "mp3", "aac", "flac", "caf", "mp4", "ogg", "opus", "webm"]
        .contains(type),
      !data.isEmpty, data.count <= 48 * 1024 * 1024
    else {
      throw Notice("请选择不超过 48 MB 的音频。")
    }
    let dir = try workspace()
    let fs = FileManager.default
    defer { try? fs.removeItem(at: dir) }
    let input = dir.appendingPathComponent("input." + type)
    let pcm = dir.appendingPathComponent("audio.pcm")
    try data.write(to: input)
    try decode(input, to: pcm)
    try fs.removeItem(at: input)
    let cues = try await recognize(pcm, language: language)
    let text = cues.map { $0.formatted(timed) }.joined(separator: "\n")
    return ["text": String(text.prefix(120000)), "partial": text.count > 120000]
  }
  static func recognize(_ pcm: URL, language: String) async throws -> [Cue] {
    try Task.checkCancellation()
    guard ["auto", "zh", "en", "ja", "ko", "fr", "de", "es", "pt", "it", "ru"].contains(language)
    else { throw Notice("请选择支持的转写语言。") }
    let root = Bundle.main.bundleURL
    let model = root.appendingPathComponent("Contents/Resources/ggml-small-q5_1.bin")
    let executable = root.appendingPathComponent("Contents/Helpers/zhitu-speech")
    let fs = FileManager.default
    guard fs.fileExists(atPath: model.path), fs.isExecutableFile(atPath: executable.path) else {
      throw Notice("当前应用未包含语音组件，请使用完整 Mac 版。")
    }
    let job = Process()
    let pipe = Pipe()
    job.executableURL = executable
    job.arguments = [model.path, pcm.path, language]
    job.standardInput = FileHandle.nullDevice
    job.standardOutput = pipe
    job.standardError = FileHandle.nullDevice
    job.qualityOfService = .utility
    try job.run()
    let output = try await withTaskCancellationHandler {
      if Task.isCancelled && job.isRunning { job.terminate() }
      let text = pipe.fileHandleForReading.readDataToEndOfFile()
      job.waitUntilExit()
      try Task.checkCancellation()
      return text
    } onCancel: {
      if job.isRunning { job.terminate() }
    }
    if job.terminationStatus == 3 || job.terminationStatus == 4 {
      throw Notice("没有听清可用语音，请确认音量和语言。")
    }
    guard job.terminationStatus == 0,
      let text = String(data: output, encoding: .utf8)?
        .trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty
    else {
      throw Notice("未能完成本机转写，请选择较清晰的语音。")
    }
    let cues: [Cue] = text.split(separator: "\n").compactMap { line in
      let fields = line.split(separator: "\t", maxSplits: 2, omittingEmptySubsequences: false)
      guard fields.count == 3, let start = Int(fields[0]), let end = Int(fields[1]), start >= 0,
        start < 180100
      else { return nil }
      let value = fields[2].trimmingCharacters(in: .whitespacesAndNewlines)
      guard !value.isEmpty else { return nil }
      return Cue(start: start, end: min(180100, max(start + 1, end)), text: value, screen: false)
    }
    guard !cues.isEmpty else { throw Notice("录音中未找到可识别的语音。") }
    return cues
  }
}
