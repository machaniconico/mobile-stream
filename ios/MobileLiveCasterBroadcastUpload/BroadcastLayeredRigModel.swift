import Foundation
import CoreGraphics
import ImageIO
import Metal
import simd

enum BroadcastLayeredRigError: Error, Equatable {
    case package(String)
    case pngDecode(String)
    case pngDimensions(String)
    case gpuAllocation(String)
    case commandFailed(String)
}

struct BroadcastLayeredRigVertex {
    let position: SIMD2<Float>
    let uv: SIMD2<Float>
}

struct BroadcastLayeredRigModel {
    struct Rect: Decodable {
        let x: Int
        let y: Int
        let width: Int
        let height: Int
    }

    struct Layer {
        let id: String
        let rect: Rect
        let depth: Double
        let motion: BroadcastLayeredRigLayerMotion
        let vertices: MTLBuffer
        let indices: MTLBuffer
        let indexCount: Int
        let texture: MTLTexture
    }

    let width: Int
    let height: Int
    let anchors: BroadcastLayeredRigAnchors
    let neckY: Double
    let layers: [Layer]

    static let bgraBitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue

    static func decodePNG(_ data: Data) -> CGImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              CGImageSourceGetStatus(source) == .statusComplete,
              let image = CGImageSourceCreateImageAtIndex(
                  source, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary
              ),
              CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete else { return nil }
        return image
    }

    static func load(
        directory: URL, device: MTLDevice, decodePNG: (Data) -> CGImage?
    ) throws -> Self {
        // The contract's directory adapter checks provenance, names and resource budgets.
        let validation = BroadcastLayeredRigPackageContract.validateDirectory(atPath: directory.path)
        try requireValid(validation)

        let root = open(directory.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard root >= 0 else { throw BroadcastLayeredRigError.package("E_FS_ROOT_INVALID") }
        defer { close(root) }

        // Validate the JSON bytes and PNG headers from the directory handle used for upload.
        let json = try readFile(at: root, name: "rig.json", limit: 262_144, sizeError: "E_JSON_TOO_LARGE")
        let textures = try BroadcastLayeredRigPackageContract.layerIds.map { id in
            try readFile(at: root, name: id + ".png", limit: 524_288, sizeError: "E_PNG_TOO_LARGE", prefix: 33).entry
        }
        try requireValid(BroadcastLayeredRigPackageContract.validate(
            .init(entries: [json.entry] + textures, rigJson: json.bytes)
        ))
        let rig = try JSONDecoder().decode(Manifest.self, from: json.bytes)
        let byID = Dictionary(uniqueKeysWithValues: rig.layers.map { ($0.id, $0) })
        let byTexture = Dictionary(uniqueKeysWithValues: textures.map { ($0.name, $0) })
        let layers = try rig.drawOrder.map { id in
            try autoreleasepool {
                guard let layer = byID[id], let expected = byTexture[layer.texture] else {
                    throw BroadcastLayeredRigError.package("E_LAYER_SET")
                }
                let png = try readFile(at: root, name: layer.texture, limit: 524_288, sizeError: "E_PNG_TOO_LARGE")
                guard png.entry.byteLength == expected.byteLength, png.bytes.starts(with: expected.head) else {
                    throw BroadcastLayeredRigError.package("E_PNG_HEADER")
                }
                guard let image = decodePNG(png.bytes) else { throw BroadcastLayeredRigError.pngDecode(id) }
                return try upload(layer, image: image, device: device)
            }
        }
        return Self(
            width: rig.width, height: rig.height, anchors: rig.anchors.value,
            neckY: rig.anchors.neck[1].precise, layers: layers
        )
    }

    private static func requireValid(_ result: BroadcastLayeredRigPackageContract.ValidationResult) throws {
        guard result.ok else {
            throw BroadcastLayeredRigError.package(result.code ?? "E_SCHEMA_TYPE")
        }
    }

    private static func readFile(
        at root: Int32, name: String, limit: Int, sizeError: String, prefix: Int? = nil
    ) throws -> (entry: BroadcastLayeredRigPackageContract.Entry, bytes: Data) {
        let fd = openat(root, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw BroadcastLayeredRigError.package("E_FS_NOT_REGULAR") }
        defer { close(fd) }

        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_size >= 0 else {
            throw BroadcastLayeredRigError.package("E_FS_NOT_REGULAR")
        }
        guard info.st_size <= limit else { throw BroadcastLayeredRigError.package(sizeError) }
        let count = min(prefix ?? limit, Int(info.st_size))
        var bytes = Data(count: count)
        try bytes.withUnsafeMutableBytes { buffer in
            guard let base = buffer.baseAddress else { return }
            var offset = 0
            while offset < count {
                let copied = read(fd, base.advanced(by: offset), count - offset)
                if copied < 0 && errno == EINTR { continue }
                guard copied > 0 else { throw BroadcastLayeredRigError.package("E_FS_NOT_REGULAR") }
                offset += copied
            }
        }
        var after = stat()
        guard fstat(fd, &after) == 0, after.st_size == info.st_size else {
            throw BroadcastLayeredRigError.package("E_FS_NOT_REGULAR")
        }
        return (.init(name: name, kind: .file, byteLength: info.st_size, head: Data(bytes.prefix(33))), bytes)
    }

    private static func upload(_ layer: Manifest.Layer, image: CGImage, device: MTLDevice) throws -> Layer {
        let rect = layer.rect
        guard image.width == rect.width, image.height == rect.height else {
            throw BroadcastLayeredRigError.pngDimensions(layer.id)
        }

        let rowBytes = rect.width * 4
        guard let context = CGContext(
            data: nil, width: rect.width, height: rect.height, bitsPerComponent: 8, bytesPerRow: rowBytes,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: bgraBitmapInfo
        ), let pixels = context.data else {
            throw BroadcastLayeredRigError.pngDecode(layer.id)
        }
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: .bgra8Unorm, width: rect.width, height: rect.height, mipmapped: false
        )
        descriptor.usage = .shaderRead
        #if os(macOS)
        descriptor.storageMode = device.hasUnifiedMemory ? .shared : .managed
        #else
        descriptor.storageMode = .shared
        #endif
        guard let texture = device.makeTexture(descriptor: descriptor) else {
            throw BroadcastLayeredRigError.gpuAllocation(layer.id)
        }
        context.setBlendMode(.copy)
        context.draw(image, in: CGRect(x: 0, y: 0, width: rect.width, height: rect.height))
        texture.replace(
            region: MTLRegionMake2D(0, 0, rect.width, rect.height),
            mipmapLevel: 0, withBytes: pixels, bytesPerRow: context.bytesPerRow
        )

        let vertices = stride(from: 0, to: layer.vertices.count, by: 2).map { index in
            let x = layer.vertices[index]
            let y = layer.vertices[index + 1]
            return BroadcastLayeredRigVertex(
                position: SIMD2(Float(x), Float(y)),
                uv: SIMD2(
                    Float((x - Double(rect.x)) / Double(rect.width)),
                    Float((y - Double(rect.y)) / Double(rect.height))
                )
            )
        }
        guard let vertexBuffer = makeBuffer(vertices, device: device),
              let indexBuffer = makeBuffer(layer.triangles, device: device) else {
            throw BroadcastLayeredRigError.gpuAllocation(layer.id)
        }
        let motion = BroadcastLayeredRigLayerMotion(
            source: layer.source, side: layer.side, headWeight: layer.headWeight, depth: layer.depth.render
        )
        return Layer(
            id: layer.id, rect: rect, depth: layer.depth.precise,
            motion: motion, vertices: vertexBuffer, indices: indexBuffer,
            indexCount: layer.triangles.count, texture: texture
        )
    }

    private static func makeBuffer<T>(_ values: [T], device: MTLDevice) -> MTLBuffer? {
        values.withUnsafeBytes { bytes in
            guard let base = bytes.baseAddress, !bytes.isEmpty else { return nil }
            return device.makeBuffer(bytes: base, length: bytes.count, options: .storageModeShared)
        }
    }
}

private struct Manifest: Decodable {
    /// Keep the original Float32 decode for the static uniforms and the manifest precision for sway.
    struct SwayCoordinate: Decodable {
        let render: Float
        let precise: Double

        init(from decoder: Decoder) throws {
            let value = try decoder.singleValueContainer()
            render = try value.decode(Float.self)
            precise = try value.decode(Double.self)
        }
    }

    struct Anchors: Decodable {
        struct Eye: Decodable {
            let lashLine: [Float]
            let lashDrop: Float

            var value: BroadcastLayeredRigEye {
                BroadcastLayeredRigEye(lashLine: SIMD2(lashLine[0], lashLine[1]), lashDrop: lashDrop)
            }
        }

        struct Eyes: Decodable {
            let L: Eye
            let R: Eye
        }

        let face: [Float]
        let neck: [SwayCoordinate]
        let mouth: [Float]
        let eyes: Eyes

        var value: BroadcastLayeredRigAnchors {
            BroadcastLayeredRigAnchors(
                face: SIMD2(face[0], face[1]), neck: SIMD2(neck[0].render, neck[1].render),
                mouth: SIMD2(mouth[0], mouth[1]), left: eyes.L.value, right: eyes.R.value
            )
        }
    }

    struct Layer: Decodable {
        let id: String
        let source: String
        let side: String?
        let texture: String
        let rect: BroadcastLayeredRigModel.Rect
        let headWeight: Float
        let depth: SwayCoordinate
        let vertices: [Double]
        let triangles: [UInt16]
    }

    let width: Int
    let height: Int
    let anchors: Anchors
    let drawOrder: [String]
    let layers: [Layer]
}
