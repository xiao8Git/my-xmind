import CoreImage
import Foundation
import ImageIO
import Vision

enum LocalCutout {
  static func extract(_ raw: String) throws -> String {
    guard #available(macOS 14.0, *) else {
      throw Notice("智能提取主体需要 macOS 14 或更新系统。可以改用背景取色。")
    }
    guard let bytes = Data(base64Encoded: raw),
      let src = CGImageSourceCreateWithData(bytes as CFData, nil),
      let info = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
      let width = info[kCGImagePropertyPixelWidth] as? Int, (1...2048).contains(width),
      let height = info[kCGImagePropertyPixelHeight] as? Int, (1...2048).contains(height),
      let image = CGImageSourceCreateImageAtIndex(src, 0, nil)
    else { throw Notice("无法读取图片，请换一张后重试。") }
    try Task.checkCancellation()
    let handler = VNImageRequestHandler(cgImage: image, options: [:])
    let detection = VNGenerateForegroundInstanceMaskRequest()
    do {
      try handler.perform([detection])
      try Task.checkCancellation()
      guard let result = detection.results?.first, !result.allInstances.isEmpty else {
        throw Notice("这张图片没有识别出独立的主体，请试试背景取色。")
      }
      // Retain the original extent so replacing a topic picture does not
      // change its placement, padding or aspect ratio.
      let cutout = try result.generateMaskedImage(
        ofInstances: result.allInstances, from: handler, croppedToInstancesExtent: false)
      let output = CIImage(cvPixelBuffer: cutout)
      try Task.checkCancellation()
      let context = CIContext(options: [.cacheIntermediates: false])
      guard let space = CGColorSpace(name: CGColorSpace.sRGB),
        let png = context.pngRepresentation(of: output, format: .RGBA8, colorSpace: space)
      else { throw Notice("无法输出透明图片。") }
      return png.base64EncodedString()
    } catch let note as Notice { throw note } catch is CancellationError {
      throw CancellationError()
    } catch { throw Notice("本机暂时无法提取主体，可以改用背景取色。") }
  }
}
