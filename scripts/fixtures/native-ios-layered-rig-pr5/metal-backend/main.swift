import CoreGraphics
import CryptoKit
import Foundation
import ImageIO
import Metal

// PR 5 acceptance harness for BroadcastLayeredRigMetalBackend (SPEC section 7.8, SW-G1 .. SW-G8).
// Real Metal. One line per case: `PASS <id>` or `FAIL <id> <detail>`. Argument 1 is a scratch directory.

struct CheckFailure: Error, CustomStringConvertible {
    let description: String
}

func check(_ condition: @autoclosure () -> Bool, _ message: @autoclosure () -> String) throws {
    if !condition() { throw CheckFailure(description: message()) }
}

func unwrapped<T>(_ value: T?, _ message: String) throws -> T {
    guard let value else { throw CheckFailure(description: message) }
    return value
}

func report(_ id: String, _ body: () throws -> Void) {
    do {
        try body()
        print("PASS \(id)")
    } catch {
        let detail = "\(error)".replacingOccurrences(of: "\n", with: " ")
        print("FAIL \(id) \(detail)")
    }
    fflush(stdout)
}

func throwsAnyError(_ body: () throws -> Void) -> Bool {
    do {
        try body()
        return false
    } catch {
        return true
    }
}

struct UnrelatedError: Error {}

// MARK: - Fixture package (real PNGs; mirrors the PR 3 harness package)

func writePNG(to url: URL, width: Int, height: Int, pixel: (Int, Int) -> SIMD4<UInt8>) throws {
    var rgba = Data()
    for y in 0..<height {
        for x in 0..<width {
            let component = pixel(x, y)
            rgba.append(contentsOf: [component.x, component.y, component.z, component.w])
        }
    }
    let provider = try unwrapped(CGDataProvider(data: rgba as CFData), "fixture provider")
    let image = try unwrapped(CGImage(
        width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.last.rawValue),
        provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent
    ), "fixture image")
    let destination = try unwrapped(
        CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil), "PNG destination"
    )
    CGImageDestinationAddImage(destination, image, nil)
    try check(CGImageDestinationFinalize(destination), "encode PNG fixture")
}

func makePackage(at directory: URL) throws {
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
    let ids = BroadcastLayeredRigPackageContract.layerIds
    let order = ids.filter { $0 != "objects" }
    let faceIndex = try unwrapped(order.firstIndex(of: "face"), "face fixture")
    var drawOrder = order
    drawOrder.insert("objects", at: faceIndex + 1)
    var layers: [[String: Any]] = []
    for id in ids.reversed() {
        let side = id.hasSuffix("-L") || id.hasSuffix("-R") ? String(id.suffix(1)) : nil
        let source = side == nil ? id : String(id.dropLast(2))
        let rect: (x: Int, y: Int, w: Int, h: Int)
        switch id {
        case "face": rect = (352, 192, 64, 64)
        case "objects": rect = (376, 198, 16, 16)
        case "eyewhite-L": rect = (418, 238, 24, 24)
        case "eyewhite-R": rect = (326, 238, 24, 24)
        case "mouth": rect = (364, 300, 40, 48)
        case "front-hair": rect = (64, 80, 64, 96)
        default: rect = (0, 0, 2, 2)
        }
        let name = id + ".png"
        try writePNG(to: directory.appendingPathComponent(name), width: rect.w, height: rect.h) { x, y in
            switch id {
            case "face":
                if x == 0 { return SIMD4(255, 255, 255, 0) }
                return y < rect.h / 2 ? SIMD4(255, 0, 0, 128) : SIMD4(0, 255, 0, 128)
            case "objects": return SIMD4(0, 0, 255, 128)
            case "eyewhite-L", "eyewhite-R": return SIMD4(255, 255, 255, 255)
            case "mouth": return SIMD4(255, 200, 0, 255)
            case "front-hair": return SIMD4(255, 255, 255, 128)
            default: return .zero
            }
        }
        layers.append([
            "id": id, "source": source, "side": side as Any? ?? NSNull(), "texture": name,
            "headWeight": 0.7, "depth": 0.6,
            "rect": ["x": rect.x, "y": rect.y, "width": rect.w, "height": rect.h],
            "vertices": [rect.x, rect.y, rect.x + rect.w, rect.y, rect.x + rect.w, rect.y + rect.h, rect.x, rect.y + rect.h],
            "triangles": [0, 1, 2, 0, 2, 3]
        ])
    }
    let manifest: [String: Any] = [
        "schemaVersion": 1, "width": 768, "height": 768, "drawOrder": drawOrder, "layers": layers,
        "anchors": [
            "face": [384, 240], "neck": [384, 400], "mouth": [384, 324],
            "eyes": ["L": ["lashLine": [430, 250], "lashDrop": 6], "R": ["lashLine": [338, 250], "lashDrop": 4]]
        ]
    ]
    try JSONSerialization.data(withJSONObject: manifest).write(to: directory.appendingPathComponent("rig.json"))
}

/// Creates `<scratch>/<case>/scene-assets/layered-rig-packages/rig-test` and returns the package directory.
func stagePackage(scratch: URL, case name: String) throws -> URL {
    let packages = scratch.appendingPathComponent(name, isDirectory: true)
        .appendingPathComponent("scene-assets", isDirectory: true)
        .appendingPathComponent("layered-rig-packages", isDirectory: true)
    try FileManager.default.createDirectory(at: packages, withIntermediateDirectories: true)
    let package = packages.appendingPathComponent("rig-test", isDirectory: true)
    try makePackage(at: package)
    try check(BroadcastLayeredRigPackageContract.validateDirectory(atPath: package.path).ok, "fixture package must satisfy the contract")
    return package
}

// MARK: - Independent references (re-implemented here; never calls the code under test)

func referenceDigest(of directory: URL) throws -> String {
    var input = Data("mlc-layered-rig-package-v1\n".utf8)
    try check(input.count == 27, "domain tag is 27 bytes")
    let names = ["rig.json"] + BroadcastLayeredRigPackageContract.layerIds.map { $0 + ".png" }
    for name in names {
        let bytes = try Data(contentsOf: directory.appendingPathComponent(name))
        input.append(contentsOf: Array(name.utf8))
        input.append(0)
        var length = UInt64(bytes.count).bigEndian
        withUnsafeBytes(of: &length) { input.append(contentsOf: $0) }
        input.append(bytes)
    }
    return SHA256.hash(data: input).map { String(format: "%02x", $0) }.joined()
}

func referenceMeasure(of directory: URL) throws -> BroadcastLayeredRigPackageMeasure {
    let rigData = try Data(contentsOf: directory.appendingPathComponent("rig.json"))
    let rig = try unwrapped(try JSONSerialization.jsonObject(with: rigData) as? [String: Any], "rig.json object")
    let layers = try unwrapped(rig["layers"] as? [[String: Any]], "layers")
    var texels: UInt64 = 0
    var vertices: UInt64 = 0
    var triangles: UInt64 = 0
    var maxLayer: UInt64 = 0
    for layer in layers {
        let rect = try unwrapped(layer["rect"] as? [String: Any], "rect")
        let width = try unwrapped((rect["width"] as? NSNumber)?.uint64Value, "rect.width")
        let height = try unwrapped((rect["height"] as? NSNumber)?.uint64Value, "rect.height")
        texels += width * height
        maxLayer = max(maxLayer, width * height)
        vertices += UInt64((try unwrapped(layer["vertices"] as? [Any], "vertices")).count / 2)
        triangles += UInt64((try unwrapped(layer["triangles"] as? [Any], "triangles")).count / 3)
    }
    var maxPng: UInt64 = 0
    for id in BroadcastLayeredRigPackageContract.layerIds {
        let attributes = try FileManager.default.attributesOfItem(atPath: directory.appendingPathComponent(id + ".png").path)
        maxPng = max(maxPng, (attributes[.size] as? NSNumber)?.uint64Value ?? 0)
    }
    return BroadcastLayeredRigPackageMeasure(
        textureTexels: texels, vertexCount: vertices, triangleCount: triangles,
        maxLayerTexels: maxLayer, maxPngBytes: maxPng, jsonBytes: UInt64(rigData.count)
    )
}

func visiblePixelCount(_ image: CGImage) throws -> Int {
    let width = image.width
    let height = image.height
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    let drawn: Bool = bytes.withUnsafeMutableBytes { buffer in
        guard let context = CGContext(
            data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return false }
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return true
    }
    try check(drawn, "bitmap context")
    var count = 0
    var index = 3
    while index < bytes.count {
        if bytes[index] > 0 { count += 1 }
        index += 4
    }
    return count
}

func failureCode(_ error: Error) -> String? {
    (error as? BroadcastLayeredRigFailure)?.code
}

// MARK: - Cases

func runCases(device: MTLDevice, scratch: URL) {
    report("SW-G9") {
        let package = try stagePackage(scratch: scratch, case: "g9")
        let backend = try BroadcastLayeredRigMetalBackend(device: device)
        try backend.load(directory: package, outputEdge: 384)
        var pose = BroadcastLayeredRigPoseValues.neutral
        pose.headYaw = 0.7
        pose.headPitch = -0.3
        pose.headRoll = 0.6
        pose.mouthOpen = 0.8
        pose.blinkL = 1
        pose.breathing = 0.9
        func pixels(_ sway: SIMD2<Double>?) throws -> Data {
            let image = try backend.render(pose: pose, seconds: 1.2, sway: sway)
            return try unwrapped(image.dataProvider?.data as Data?, "packed Metal frame")
        }
        let original = try pixels(nil)
        let moved = try pixels(SIMD2(1, 1))
        let returned = try pixels(SIMD2(-0.0, 0))
        try check(moved != original, "backend dropped the sway uniform")
        try check(returned == original, "backend kept previous motion when sway reached zero")
    }

    report("SW-G1") {
        let package = try stagePackage(scratch: scratch, case: "g1")
        let backend = try BroadcastLayeredRigMetalBackend(device: device)
        try backend.load(directory: package, outputEdge: 384)
        let image = try backend.render(pose: .neutral, seconds: 0)
        try check(image.width == 384 && image.height == 384, "frame is \(image.width)x\(image.height), expected 384x384")
        let visible = try visiblePixelCount(image)
        try check(visible > 0, "frame has no visible pixels")
        backend.release()
    }

    report("SW-G2") {
        let package = try stagePackage(scratch: scratch, case: "g2")
        // Backend level: output edges follow resizeOutput in order.
        let backend = try BroadcastLayeredRigMetalBackend(device: device)
        try backend.load(directory: package, outputEdge: 384)
        let first = try backend.render(pose: .neutral, seconds: 0)
        try backend.resizeOutput(edge: 256)
        let second = try backend.render(pose: .neutral, seconds: 0)
        try backend.resizeOutput(edge: 384)
        let third = try backend.render(pose: .neutral, seconds: 0)
        try check([first.width, second.width, third.width] == [384, 256, 384], "edges \(first.width), \(second.width), \(third.width)")
        try check([first.height, second.height, third.height] == [384, 256, 384], "heights follow widths")
        backend.release()

        // Renderer level: resizing never decodes PNGs again.
        var decodeCalls = 0
        let renderer = try BroadcastLayeredRigMetalRenderer(device: device) { data in
            decodeCalls += 1
            return BroadcastLayeredRigModel.decodePNG(data)
        }
        try renderer.load(directory: package, width: 384, height: 384)
        let decodedOnLoad = decodeCalls
        try check(decodedOnLoad == BroadcastLayeredRigPackageContract.layerIds.count, "load decodes every layer once, got \(decodedOnLoad)")
        try renderer.resizeOutput(width: 256, height: 256)
        let small = try unwrapped(try renderer.render(), "render after resizeOutput(256)")
        try renderer.resizeOutput(width: 384, height: 384)
        let large = try unwrapped(try renderer.render(), "render after resizeOutput(384)")
        try check(small.width == 256 && small.height == 256, "renderer small frame \(small.width)x\(small.height)")
        try check(large.width == 384 && large.height == 384, "renderer large frame \(large.width)x\(large.height)")
        try check(decodeCalls == decodedOnLoad, "resizeOutput decoded PNGs again: \(decodeCalls) vs \(decodedOnLoad)")
        renderer.release()
    }

    report("SW-G3") {
        let package = try stagePackage(scratch: scratch, case: "g3")
        let backend = try BroadcastLayeredRigMetalBackend(device: device)
        try check(throwsAnyError { try backend.resizeOutput(edge: 256) }, "resizeOutput before load must throw")
        try backend.load(directory: package, outputEdge: 384)
        try check(throwsAnyError { try backend.resizeOutput(edge: 0) }, "edge 0 must throw")
        try check(throwsAnyError { try backend.resizeOutput(edge: 769) }, "edge 769 must throw")
        try check(throwsAnyError { try backend.resizeOutput(edge: -1) }, "edge -1 must throw")
        let image = try backend.render(pose: .neutral, seconds: 0)
        try check(image.width == 384 && image.height == 384, "output size changed after rejected resizes: \(image.width)x\(image.height)")
        backend.release()
    }

    report("SW-G4") {
        let package = try stagePackage(scratch: scratch, case: "g4")
        let inspection = try BroadcastLayeredRigMetalBackend.inspect(directory: package)
        let expectedDigest = try referenceDigest(of: package)
        let expectedMeasure = try referenceMeasure(of: package)
        try check(inspection.digest == expectedDigest, "digest \(inspection.digest) != reference \(expectedDigest)")
        try check(inspection.measure == expectedMeasure, "measure \(inspection.measure) != reference \(expectedMeasure)")
    }

    report("SW-G5") {
        // layered-rig-packages is a symlink.
        let store = scratch.appendingPathComponent("g5-store", isDirectory: true)
        try FileManager.default.createDirectory(at: store, withIntermediateDirectories: true)
        try makePackage(at: store.appendingPathComponent("rig-test", isDirectory: true))
        let linkedPackages = scratch.appendingPathComponent("g5-a/scene-assets", isDirectory: true)
        try FileManager.default.createDirectory(at: linkedPackages, withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(
            at: linkedPackages.appendingPathComponent("layered-rig-packages"), withDestinationURL: store
        )
        do {
            _ = try BroadcastLayeredRigMetalBackend.inspect(
                directory: linkedPackages.appendingPathComponent("layered-rig-packages/rig-test", isDirectory: true)
            )
            throw CheckFailure(description: "inspect accepted a symlinked layered-rig-packages")
        } catch let error as CheckFailure {
            throw error
        } catch {
            try check(failureCode(error) == "E_FS_ROOT_INVALID", "code for symlinked packages root: \(error)")
        }

        // scene-assets is a symlink.
        let realAssets = scratch.appendingPathComponent("g5-real-assets", isDirectory: true)
        try FileManager.default.createDirectory(
            at: realAssets.appendingPathComponent("layered-rig-packages", isDirectory: true), withIntermediateDirectories: true
        )
        try makePackage(at: realAssets.appendingPathComponent("layered-rig-packages/rig-test", isDirectory: true))
        let linkParent = scratch.appendingPathComponent("g5-b", isDirectory: true)
        try FileManager.default.createDirectory(at: linkParent, withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(
            at: linkParent.appendingPathComponent("scene-assets"), withDestinationURL: realAssets
        )
        do {
            _ = try BroadcastLayeredRigMetalBackend.inspect(
                directory: linkParent.appendingPathComponent("scene-assets/layered-rig-packages/rig-test", isDirectory: true)
            )
            throw CheckFailure(description: "inspect accepted a symlinked scene-assets")
        } catch let error as CheckFailure {
            throw error
        } catch {
            try check(failureCode(error) == "E_FS_ROOT_INVALID", "code for symlinked scene-assets: \(error)")
        }
    }

    report("SW-G6") {
        typealias Backend = BroadcastLayeredRigMetalBackend
        let table: [(String, Error, Backend.Phase, String)] = [
            ("package", BroadcastLayeredRigError.package("E_FS_SYMLINK"), .load, "E_FS_SYMLINK"),
            ("pngDecode", BroadcastLayeredRigError.pngDecode("face"), .load, "E_PNG_DECODE"),
            ("pngDimensions", BroadcastLayeredRigError.pngDimensions("face"), .load, "E_PNG_DECODE_SIZE"),
            ("gpuAllocation", BroadcastLayeredRigError.gpuAllocation("target"), .load, "E_RIG_GPU_FAILED"),
            ("commandFailed", BroadcastLayeredRigError.commandFailed("buffer"), .render, "E_RIG_GPU_FAILED"),
            ("other-load", UnrelatedError(), .load, "E_RIG_LOAD_IO"),
            ("other-render", UnrelatedError(), .render, "E_RIG_GPU_FAILED")
        ]
        for (label, error, phase, expected) in table {
            let actual = Backend.failureCode(for: error, phase: phase)
            try check(actual == expected, "\(label): expected \(expected), got \(actual)")
        }
    }

    report("SW-G7") {
        let values = BroadcastLayeredRigPoseValues(
            headYaw: 0.1, headPitch: 0.2, headRoll: 0.3, mouthOpen: 0.4, blinkL: 0.5, blinkR: 0.6, breathing: 0.7
        )
        let pose = BroadcastLayeredRigMetalBackend.pose(from: values)
        let actual = [pose.yaw, pose.pitch, pose.roll, pose.mouth, pose.blinkL, pose.blinkR, pose.breathing]
        let expected: [Float] = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]
        for index in expected.indices {
            try check(abs(actual[index] - expected[index]) <= 0.0001, "component \(index): \(actual[index]) != \(expected[index])")
        }
    }

    report("SW-G8") {
        let package = try stagePackage(scratch: scratch, case: "g8")
        let backend = try BroadcastLayeredRigMetalBackend(device: device)
        try backend.load(directory: package, outputEdge: 384)
        _ = try backend.render(pose: .neutral, seconds: 0)
        backend.release()
        try check(throwsAnyError { _ = try backend.render(pose: .neutral, seconds: 0) }, "render after release must throw")
        try backend.load(directory: package, outputEdge: 384)
        let image = try backend.render(pose: .neutral, seconds: 0)
        try check(image.width == 384 && image.height == 384, "reloaded frame is \(image.width)x\(image.height)")
        backend.release()
    }
}

guard CommandLine.arguments.count > 1 else {
    print("FAIL SW-HARNESS missing scratch directory argument")
    exit(2)
}
guard let device = MTLCreateSystemDefaultDevice() else {
    print("FAIL SW-HARNESS the macOS behavioral test requires a Metal device")
    exit(3)
}
runCases(device: device, scratch: URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true))
