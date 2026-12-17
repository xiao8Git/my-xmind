import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let dir=URL(fileURLWithPath:CommandLine.arguments[1])
let rgb=CGColorSpace(name:CGColorSpace.sRGB)!
func color(_ r:CGFloat,_ g:CGFloat,_ b:CGFloat,_ a:CGFloat=1)->CGColor{
    CGColor(colorSpace:rgb,components:[r/255,g/255,b/255,a])!
}
func render(_ size:Int,_ name:String){
    let canvas=CGContext(data:nil,width:size,height:size,bitsPerComponent:8,bytesPerRow:size*4,space:rgb,bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
    let scale=CGFloat(size)/1024
    canvas.scaleBy(x:scale,y:scale)
    let body=CGPath(roundedRect:CGRect(x:100,y:100,width:824,height:824),cornerWidth:206,cornerHeight:206,transform:nil)
    canvas.saveGState()
    canvas.setShadow(offset:CGSize(width:0,height:-18*scale),blur:32*scale,color:color(21,29,65,0.23))
    canvas.addPath(body)
    canvas.setFillColor(color(70,81,218))
    canvas.fillPath()
    canvas.restoreGState()
    canvas.addPath(body)
    canvas.clip()
    let gradient=CGGradient(colorsSpace:rgb,colors:[color(110,154,255),color(77,103,242),color(52,54,201)] as CFArray,locations:[0,0.51,1])!
    canvas.drawLinearGradient(gradient,start:CGPoint(x:180,y:924),end:CGPoint(x:820,y:100),options:[.drawsBeforeStartLocation,.drawsAfterEndLocation])
    canvas.addPath(body)
    canvas.setLineWidth(6)
    canvas.setStrokeColor(color(255,255,255,0.32))
    canvas.strokePath()
    canvas.translateBy(x:100,y:100)
    canvas.scaleBy(x:20.6,y:20.6)
    canvas.setShadow(offset:CGSize(width:0,height:-5*scale),blur:14*scale,color:color(27,50,143,0.19))
    let branch=CGMutablePath()
    for y:CGFloat in [10,30]{
        branch.move(to:CGPoint(x:11,y:20))
        branch.addCurve(to:CGPoint(x:27,y:y),control1:CGPoint(x:20,y:20),control2:CGPoint(x:17,y:y))
    }
    branch.move(to:CGPoint(x:10,y:20))
    branch.addLine(to:CGPoint(x:30,y:20))
    canvas.addPath(branch)
    canvas.setStrokeColor(color(255,255,255))
    canvas.setLineCap(.round)
    canvas.setLineWidth(3)
    canvas.strokePath()
    func node(_ x:CGFloat,_ y:CGFloat,_ radius:CGFloat,_ fill:CGColor=color(255,255,255)) {
        canvas.setFillColor(fill)
        canvas.fillEllipse(in:CGRect(x:x-radius,y:y-radius,width:radius*2,height:radius*2))
    }
    node(10,20,3.8)
    node(27,10,3.3)
    node(27,30,3.3)
    node(30,20,3.1,color(162,248,255))
    let output=dir.appendingPathComponent(name)
    let dest=CGImageDestinationCreateWithURL(output as CFURL,UTType.png.identifier as CFString,1,nil)!
    CGImageDestinationAddImage(dest,canvas.makeImage()!,nil)
    precondition(CGImageDestinationFinalize(dest))
}
for size in [16,32,128,256,512]{
    render(size,"icon_\(size)x\(size).png")
    render(size*2,"icon_\(size)x\(size)@2x.png")
}
