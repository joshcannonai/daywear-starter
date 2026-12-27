import Foundation
import ImageIO
import UniformTypeIdentifiers

struct PreparedPhoto: Sendable {
    let data: Data
    let mimeType: String
    let hash: String
}

enum PhotoPreparation {
    static let maxEdge = 1600
    static func prepare(data: Data) throws -> PreparedPhoto {
        guard !data.isEmpty, data.count <= 32 * 1024 * 1024,
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int,
              width > 0, height > 0, Double(width) * Double(height) <= 64 * 1024 * 1024 else { throw WardrobeError.invalid("Choose a supported photo below 32 MB and 64 megapixels.") }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxEdge,
            kCGImageSourceShouldCacheImmediately: true
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { throw WardrobeError.invalid("The photo could not be prepared.") }
        guard let context = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { throw WardrobeError.invalid("The clothing photo could not be prepared.") }
        context.setFillColor(CGColor(red: 226.0 / 255, green: 229.0 / 255, blue: 234.0 / 255, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: image.width, height: image.height))
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        guard let flattened = context.makeImage() else { throw WardrobeError.invalid("The clothing photo could not be prepared.") }
        let result = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(result, UTType.jpeg.identifier as CFString, 1, nil) else { throw WardrobeError.invalid("The clothing image could not be encoded.") }
        CGImageDestinationAddImage(destination, flattened, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw WardrobeError.invalid("The clothing image could not be encoded.") }
        let output = result as Data
        return PreparedPhoto(data: output, mimeType: "image/jpeg", hash: CloudClient.hash(output))
    }
}
