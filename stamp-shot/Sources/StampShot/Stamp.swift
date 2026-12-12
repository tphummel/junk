import CoreGraphics

/// Geometry and rendering of the stamp. Everything is in points with a
/// bottom-left origin, the same as AppKit view coordinates.
enum Stamp {
    /// Portrait, roughly the proportions of a commemorative stamp (4:5).
    static let size = CGSize(width: 144, height: 180)
    /// Paper border around the picture.
    static let margin: CGFloat = 12
    static let perforationRadius: CGFloat = 3.5
    static let perforationPitch: CGFloat = 11

    /// The area of the screen that ends up inside the stamp, relative to the stamp.
    static var photoRect: CGRect {
        CGRect(origin: .zero, size: size).insetBy(dx: margin, dy: margin)
    }

    /// Outline of the paper: a rectangle whose edges are scalloped with
    /// semicircular perforation notches.
    static func paperPath() -> CGPath {
        let w = size.width, h = size.height
        let r = perforationRadius
        let sides: [(start: CGPoint, d: CGVector, n: CGVector, length: CGFloat)] = [
            (CGPoint(x: 0, y: 0), CGVector(dx: 1, dy: 0), CGVector(dx: 0, dy: 1), w),
            (CGPoint(x: w, y: 0), CGVector(dx: 0, dy: 1), CGVector(dx: -1, dy: 0), h),
            (CGPoint(x: w, y: h), CGVector(dx: -1, dy: 0), CGVector(dx: 0, dy: -1), w),
            (CGPoint(x: 0, y: h), CGVector(dx: 0, dy: -1), CGVector(dx: 1, dy: 0), h),
        ]
        let path = CGMutablePath()
        path.move(to: .zero)
        for side in sides {
            let count = max(1, Int((side.length / perforationPitch).rounded()))
            let step = side.length / CGFloat(count)
            for k in 0..<count {
                let along = (CGFloat(k) + 0.5) * step
                let c = CGPoint(x: side.start.x + side.d.dx * along,
                                y: side.start.y + side.d.dy * along)
                path.addLine(to: CGPoint(x: c.x - side.d.dx * r, y: c.y - side.d.dy * r))
                // Semicircle bulging inward (along the inward normal n).
                let segments = 24
                for i in 1...segments {
                    let t = CGFloat.pi * CGFloat(i) / CGFloat(segments)
                    let a = -r * cos(t), b = r * sin(t)
                    path.addLine(to: CGPoint(x: c.x + side.d.dx * a + side.n.dx * b,
                                             y: c.y + side.d.dy * a + side.n.dy * b))
                }
            }
            path.addLine(to: CGPoint(x: side.start.x + side.d.dx * side.length,
                                     y: side.start.y + side.d.dy * side.length))
        }
        path.closeSubpath()
        return path
    }

    /// Composes the final stamp: white perforated paper with the captured
    /// picture in the middle and transparent pixels outside the paper.
    static func render(photo: CGImage, scale: CGFloat) -> CGImage? {
        let pixelsW = Int((size.width * scale).rounded())
        let pixelsH = Int((size.height * scale).rounded())
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let ctx = CGContext(data: nil, width: pixelsW, height: pixelsH,
                                  bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }

        ctx.scaleBy(x: scale, y: scale)
        ctx.addPath(paperPath())
        ctx.clip()
        ctx.setFillColor(CGColor(gray: 1, alpha: 1))
        ctx.fill(CGRect(origin: .zero, size: size))
        ctx.interpolationQuality = .high
        ctx.draw(photo, in: photoRect)
        ctx.setStrokeColor(CGColor(gray: 0, alpha: 0.15))
        ctx.setLineWidth(0.5)
        ctx.stroke(photoRect)
        return ctx.makeImage()
    }
}
