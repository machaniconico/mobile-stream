import Foundation
import CoreGraphics
import ImageIO
import Metal
import simd

func require(_ condition: @autoclosure () throws -> Bool, _ message: String, line: UInt = #line) rethrows {
    if try !condition() {
        FileHandle.standardError.write(Data("line \(line): \(message)\n".utf8))
        exit(1)
    }
}

func unwrap<T>(_ value: T?, _ message: String, line: UInt = #line) -> T {
    require(value != nil, message, line: line)
    return value!
}

func near(_ actual: Float, _ expected: Float, tolerance: Float = 0.0001, _ label: String) {
    require(abs(actual - expected) <= tolerance, "\(label): expected \(expected), got \(actual)")
}

func verifyLayout<T>(_ type: T.Type, size: Int, alignment: Int) {
    require(MemoryLayout<T>.size == size && MemoryLayout<T>.stride == size &&
            MemoryLayout<T>.alignment == alignment, "unexpected layout for \(type)")
}

func verifyPoseAndLayout() {
    let clamped = BroadcastLayeredRigPose(yaw: -9, pitch: 4, roll: 8, blinkL: -2, blinkR: 2, mouth: 3, breathing: -1)
    require([clamped.yaw, clamped.pitch, clamped.roll, clamped.blinkL, clamped.blinkR, clamped.mouth, clamped.breathing]
            == [-1, 1, 1, 0, 1, 1, 0], "pose ranges")
    for value: Float in [.nan, .infinity, -.infinity] {
        let pose = BroadcastLayeredRigPose(
            yaw: value, pitch: value, roll: value, blinkL: value, blinkR: value, mouth: value, breathing: value
        )
        require([pose.yaw, pose.pitch, pose.roll, pose.blinkL, pose.blinkR, pose.mouth, pose.breathing]
                == Array(repeating: 0, count: 7), "sanitize every non-finite component")
    }
    near(clamped.rollRadians, .pi / 36, "five-degree roll")
    let breath = BroadcastLayeredRigPose(breathing: 4)
    near(breath.breathingOffset(seconds: 1.2), 1.5, "positive breath peak")
    near(breath.breathingOffset(seconds: 3.6), -1.5, "negative breath peak")
    near(breath.breathingOffset(seconds: 6), 1.5, "breath period")
    near(breath.breathingOffset(seconds: .infinity), 0, "invalid time")

    typealias Frame = BroadcastLayeredRigFrameUniforms
    typealias Layer = BroadcastLayeredRigLayerUniforms
    typealias Vertex = BroadcastLayeredRigVertex
    verifyLayout(Frame.self, size: 48, alignment: 16)
    verifyLayout(Layer.self, size: 32, alignment: 16)
    verifyLayout(Vertex.self, size: 16, alignment: 8)
    verifyLayout(SIMD4<Float>.self, size: 16, alignment: 16)
    require([MemoryLayout<Frame>.offset(of: \.frame), MemoryLayout<Frame>.offset(of: \.face),
             MemoryLayout<Frame>.offset(of: \.neck), MemoryLayout<Frame>.offset(of: \.pose)] == [0, 16, 24, 32],
            "MSL frame offsets")
    require([MemoryLayout<Layer>.offset(of: \.motion), MemoryLayout<Layer>.offset(of: \.expression)] == [0, 16],
            "MSL layer offsets")
    require([MemoryLayout<Vertex>.offset(of: \.position), MemoryLayout<Vertex>.offset(of: \.uv)] == [0, 8],
            "MSL vertex offsets")
}

func verifyShader(device: MTLDevice) throws {
    // Exercise the same MSL deformation and projection functions as the production vertex entry point.
    let source = BroadcastLayeredRigMetalRenderer.swayShaderSource + """

    static_assert(sizeof(RigFrame) == 48 && alignof(RigFrame) == 16, "frame ABI");
    static_assert(sizeof(RigLayer) == 32 && alignof(RigLayer) == 16, "layer ABI");
    static_assert(sizeof(RigVertex) == 16 && alignof(RigVertex) == 8, "vertex ABI");
    static_assert(sizeof(float4) == 16 && alignof(float4) == 16, "sway ABI");

    kernel void probe(constant float2 &position [[buffer(0)]], constant RigFrame &frame [[buffer(1)]],
                      constant RigLayer &layer [[buffer(2)]], constant float4 &sway [[buffer(3)]],
                      device float4 &result [[buffer(4)]]) {
        float2 p = layeredRigDeform(position, frame, layer);
        if (any(sway.xy != float2(0.0f))) {
            p = layeredRigApplySway(p, position, sway);
        }
        result = float4(p, layeredRigProject(p, frame));
    }
    """
    let library = try device.makeLibrary(source: source, options: nil)
    let pipeline = try device.makeComputePipelineState(function: unwrap(library.makeFunction(name: "probe"), "Metal probe"))
    let queue = unwrap(device.makeCommandQueue(), "compute queue")
    let buffer = unwrap(device.makeBuffer(length: 16, options: .storageModeShared), "compute readback")
    func probe(
        _ position: SIMD2<Float>, _ frame: BroadcastLayeredRigFrameUniforms,
        _ layer: BroadcastLayeredRigLayerUniforms, _ sway: SIMD4<Float> = .zero
    ) -> SIMD4<Float> {
        var point = position
        var frame = frame
        var layer = layer
        var sway = sway
        let command = unwrap(queue.makeCommandBuffer(), "probe command")
        let encoder = unwrap(command.makeComputeCommandEncoder(), "probe encoder")
        encoder.setComputePipelineState(pipeline)
        encoder.setBytes(&point, length: 8, index: 0)
        encoder.setBytes(&frame, length: 48, index: 1)
        encoder.setBytes(&layer, length: 32, index: 2)
        encoder.setBytes(&sway, length: 16, index: 3)
        encoder.setBuffer(buffer, offset: 0, index: 4)
        let one = MTLSize(width: 1, height: 1, depth: 1)
        encoder.dispatchThreadgroups(one, threadsPerThreadgroup: one)
        encoder.endEncoding()
        command.commit()
        command.waitUntilCompleted()
        require(command.status == .completed, command.error?.localizedDescription ?? "compute did not complete")
        return buffer.contents().load(as: SIMD4<Float>.self)
    }
    let anchors = BroadcastLayeredRigAnchors(
        face: SIMD2(384, 240), neck: SIMD2(384, 400), mouth: SIMD2(384, 324),
        left: BroadcastLayeredRigEye(lashLine: SIMD2(430, 250), lashDrop: 6),
        right: BroadcastLayeredRigEye(lashLine: SIMD2(338, 250), lashDrop: 4)
    )
    let head = SIMD2<Float>(430, 280)
    let eye = SIMD2<Float>(430, 260)
    let rightEye = SIMD2<Float>(338, 260)
    // Expected bind-space displacements come from the prototype reference vectors in Android PR #23.
    let cases: [(String, BroadcastLayeredRigPose, String, String?, SIMD2<Float>, SIMD2<Float>)] = [
        ("neutral", .neutral, "face", nil, head, head),
        ("yaw+", .init(yaw: 1), "face", nil, head, SIMD2(432.57994, 280.37154)),
        ("yaw-", .init(yaw: -1), "face", nil, head, SIMD2(427.42006, 279.62846)),
        ("pitch+", .init(pitch: 1), "face", nil, head, SIMD2(430, 282.17634)),
        ("pitch-", .init(pitch: -1), "face", nil, head, SIMD2(430, 277.82366)),
        ("roll+", .init(roll: 1), "face", nil, head, SIMD2(437.24003, 283.03206)),
        ("roll-", .init(roll: -1), "face", nil, head, SIMD2(422.58838, 277.41559)),
        ("breath", .init(breathing: 1), "face", nil, head, SIMD2(430, 281.5)),
        ("breath falloff", .init(breathing: 1), "face", nil, SIMD2(430, 540), SIMD2(430, 540.75)),
        ("combined", .init(yaw: 1, pitch: -1, roll: -1, breathing: 1), "face", nil, head, SIMD2(425.05333, 276.95666)),
        ("left eye", .init(blinkL: 1), "eyewhite", "L", eye, SIMD2(430, 250.6)),
        ("right eye", .init(blinkR: 1), "irides", "R", rightEye, SIMD2(338, 250.6)),
        ("left lash", .init(blinkL: 1), "eyelash", "L", eye, SIMD2(430, 255.12)),
        ("right lash", .init(blinkR: 1), "eyelash", "R", rightEye, SIMD2(338, 254.48)),
        ("opposite eye", .init(blinkL: 1), "eyewhite", "R", rightEye, rightEye),
        ("mouth closed", .neutral, "mouth", nil, SIMD2(430, 300), SIMD2(430, 320.88)),
        ("mouth open", .init(mouth: 1), "mouth", nil, SIMD2(430, 300), SIMD2(430, 300))
    ]
    for (name, pose, source, side, input, expected) in cases {
        let motion = BroadcastLayeredRigLayerMotion(source: source, side: side, headWeight: 0.7, depth: 0.6)
        let frame = BroadcastLayeredRigFrameUniforms(size: SIMD2(768, 768), anchors: anchors, pose: pose, seconds: 1.2)
        let layer = BroadcastLayeredRigLayerUniforms(motion: motion, anchors: anchors, pose: pose)
        let cpu = frame.deform(input, layer: layer)
        let ndc = frame.project(cpu)
        require(frame.project(.zero) == SIMD2(-1, 1) && frame.project(SIMD2(768, 768)) == SIMD2(1, -1),
                "top-down projection")
        near(cpu.x, expected.x, "\(name) CPU X")
        near(cpu.y, expected.y, "\(name) CPU Y")
        let cpuZero = frame.deform(input, layer: layer, sway: SIMD4(0, -0.0, 0, 0))
        require(cpu.x.bitPattern == cpuZero.x.bitPattern && cpu.y.bitPattern == cpuZero.y.bitPattern,
                "\(name) signed-zero CPU vertex bits")

        let gpu = probe(input, frame, layer)
        near(gpu.x, cpu.x, "\(name) Metal X")
        near(gpu.y, cpu.y, "\(name) Metal Y")
        near(gpu.z, ndc.x, tolerance: 0.000001, "\(name) Metal NDC X")
        near(gpu.w, ndc.y, tolerance: 0.000001, "\(name) Metal NDC Y")
        let explicitZero = probe(input, frame, layer, SIMD4(0, -0.0, 0, 0))
        require([gpu.x, gpu.y, gpu.z, gpu.w].map(\.bitPattern) ==
                [explicitZero.x, explicitZero.y, explicitZero.z, explicitZero.w].map(\.bitPattern),
                "\(name) signed-zero GPU vertex bits")
    }
    let posed = BroadcastLayeredRigPose(yaw: 0.7, pitch: -0.4, roll: 0.5, blinkL: 1, mouth: 0.8, breathing: 0.5)
    let frame = BroadcastLayeredRigFrameUniforms(size: SIMD2(768, 768), anchors: anchors, pose: posed, seconds: 1.2)
    for (id, depth, rectY, height, root, span, tip) in [
        ("front-hair", 0.0, 100, 80, 100.0, 80.0, SIMD2<Float>(4, 2.25)),
        ("front-hair", 1.0, 100, 80, 100.0, 80.0, SIMD2<Float>(4.5, 2.5)),
        ("back-hair", 0.0, 100, 80, 100.0, 80.0, SIMD2<Float>(-2.5, -1.125)),
        ("back-hair", 1.0, 100, 80, 100.0, 80.0, SIMD2<Float>(-4, -2)),
        ("topwear", 1.0, 380, 36, 400.0, 32.0, SIMD2<Float>(1.5, 1)),
        ("face", 0.5, 100, 80, 100.0, 80.0, SIMD2<Float>.zero)
    ] {
        let sway = BroadcastLayeredRigSecondaryMotion.layerUniform(
            id: id, depth: depth, rectY: rectY, rectHeight: height, neckY: 400, sway: SIMD2(0.5, 0.5)
        )
        let motion = BroadcastLayeredRigLayerMotion(source: id, side: nil, headWeight: 0.7, depth: Float(depth))
        let layer = BroadcastLayeredRigLayerUniforms(motion: motion, anchors: anchors, pose: posed)
        for (y, weight) in [(root, 0.0), (root + span / 2, 0.5), (root + span, 1)] {
            let input = SIMD2(418.0, Float(y))
            let cpu = frame.deform(input, layer: layer, sway: sway)
            let expected = frame.deform(input, layer: layer) + tip * Float(weight)
            near(cpu.x, expected.x, "\(id) sway reference X at \(y)")
            near(cpu.y, expected.y, "\(id) sway reference Y at \(y)")
            let gpu = probe(input, frame, layer, sway)
            near(gpu.x, cpu.x, tolerance: 0.001, "\(id) sway Metal X at \(y)")
            near(gpu.y, cpu.y, tolerance: 0.001, "\(id) sway Metal Y at \(y)")
            let ndc = frame.project(cpu)
            near(gpu.z, ndc.x, tolerance: 0.000003, "\(id) sway Metal NDC X")
            near(gpu.w, ndc.y, tolerance: 0.000003, "\(id) sway Metal NDC Y")
        }
    }
    for source in ["topwear", "handwear", "back-hair"] {
        let motion = BroadcastLayeredRigLayerMotion(source: source, side: nil, headWeight: 0, depth: 1)
        require(motion.followsBreath == (source == "back-hair" ? 0 : 1), "body breathing for \(source)")
    }
    let iris = BroadcastLayeredRigLayerMotion(source: "irides", side: "L", headWeight: 1, depth: 1)
    near(BroadcastLayeredRigPose(blinkL: 0.89).expression(for: iris, anchors: anchors).w, 0.5, "partial blink fade")
}

func writePNG(
    to url: URL, width: Int, height: Int, pixel: (Int, Int) -> SIMD4<UInt8>
) {
    var rgba = Data()
    for y in 0..<height {
        for x in 0..<width {
            let component = pixel(x, y)
            rgba.append(contentsOf: [component.x, component.y, component.z, component.w])
        }
    }
    let provider = unwrap(CGDataProvider(data: rgba as CFData), "fixture provider")
    let image = unwrap(CGImage(
        width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.last.rawValue),
        provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent
    ), "fixture image")
    let destination = unwrap(CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil), "PNG destination")
    CGImageDestinationAddImage(destination, image, nil)
    require(CGImageDestinationFinalize(destination), "encode PNG fixture")
}

func makePackage(at directory: URL) throws {
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
    let ids = BroadcastLayeredRigPackageContract.layerIds
    let order = ids.filter { $0 != "objects" }
    let faceIndex = unwrap(order.firstIndex(of: "face"), "face fixture")
    var drawOrder = order
    drawOrder.insert("objects", at: faceIndex + 1)
    let layers: [[String: Any]] = ids.reversed().map { id in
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
        case "back-hair": rect = (192, 80, 64, 96)
        default: rect = (0, 0, 2, 2)
        }
        let (x, y, w, h) = rect
        let name = id + ".png"
        writePNG(to: directory.appendingPathComponent(name), width: w, height: h) { x, y in
            switch id {
            case "face":
                // Saturated RGB at alpha < 255 exposes straight-alpha uploads and colored transparent edges.
                if x == 0 { return SIMD4(255, 255, 255, 0) }
                return y < h / 2 ? SIMD4(255, 0, 0, 128) : SIMD4(0, 255, 0, 128)
            case "objects": return SIMD4(0, 0, 255, 128)
            case "eyewhite-L", "eyewhite-R": return SIMD4(255, 255, 255, 255)
            case "mouth": return SIMD4(255, 200, 0, 255)
            case "front-hair", "back-hair": return SIMD4(255, 255, 255, 128)
            default: return .zero
            }
        }
        return [
            "id": id, "source": source, "side": side as Any? ?? NSNull(), "texture": name,
            "headWeight": 0.7, "depth": 0.6,
            "rect": ["x": x, "y": y, "width": w, "height": h],
            "vertices": [x, y, x + w, y, x + w, y + h, x, y + h],
            "triangles": [0, 1, 2, 0, 2, 3]
        ]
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

func pixel(_ frame: BroadcastLayeredRigFrame, _ x: Int, _ y: Int) -> SIMD4<UInt8> {
    let i = (y * frame.width + x) * 4
    return SIMD4(frame.bgra[i], frame.bgra[i + 1], frame.bgra[i + 2], frame.bgra[i + 3])
}

func requireLoadError(_ expected: BroadcastLayeredRigError, _ load: () throws -> Void) throws {
    do {
        try load()
        require(false, "load accepted \(expected)")
    } catch let error as BroadcastLayeredRigError {
        require(error == expected, "expected \(expected), got \(error)")
    }
}

func verifyRenderer(device: MTLDevice, scratch: URL) throws {
    let package = scratch.appendingPathComponent("package", isDirectory: true)
    try makePackage(at: package)
    require(BroadcastLayeredRigPackageContract.validateDirectory(atPath: package.path).ok, "fixture package contract")
    let lastTexture = package.appendingPathComponent("front-hair.png")
    let originalPNG = try Data(contentsOf: lastTexture)
    let wrongSizePNG = package.appendingPathComponent("face.png")
    let wrongSizeImage = unwrap(BroadcastLayeredRigModel.decodePNG(try Data(contentsOf: wrongSizePNG)), "real mismatched image")
    let count = BroadcastLayeredRigPackageContract.layerIds.count
    var decodeCalls = 0
    var substituteLastImage = true
    let renderer = try BroadcastLayeredRigMetalRenderer(device: device) { data in
        decodeCalls += 1
        if substituteLastImage && decodeCalls == count { return wrongSizeImage }
        return BroadcastLayeredRigModel.decodePNG(data)
    }

    try requireLoadError(.package("E_FS_ROOT_INVALID")) {
        try renderer.load(directory: scratch.appendingPathComponent("missing"))
    }
    require(decodeCalls == 0, "invalid package must fail before decode")
    try requireLoadError(.pngDimensions("front-hair")) { try renderer.load(directory: package) }
    require(decodeCalls == count, "dimension mismatch must occur after earlier layers have uploaded")
    try require(renderer.render() == nil, "failed initial load published partial resources")

    substituteLastImage = false
    try renderer.load(directory: package, width: 768, height: 768)
    let frame = try unwrap(renderer.render(), "neutral offscreen frame")
    require(frame.width == 768 && frame.height == 768 && frame.bgra.count == 768 * 768 * 4, "packed BGRA product")
    require(pixel(frame, 0, 0) == .zero && pixel(frame, 400, 700) == .zero, "transparent clear")
    require(pixel(frame, 360, 200) == SIMD4(0, 0, 128, 128), "top rows show red in premultiplied BGRA")
    require(pixel(frame, 360, 248) == SIMD4(0, 128, 0, 128), "bottom rows show green in premultiplied BGRA")
    require(pixel(frame, 352, 200) == .zero, "transparent texel must have no colored fringe")
    require(pixel(frame, 380, 203) == SIMD4(128, 0, 64, 192), "drawOrder and premultiplied source-over")
    let image = unwrap(frame.makeCGImage(), "CGImage output")
    require(image.width == 768 && image.height == 768 && image.bitsPerPixel == 32 && image.bytesPerRow == 3072 &&
            image.alphaInfo == .premultipliedFirst && image.bitmapInfo.contains(.byteOrder32Little),
            "CGImage layout")
    let originalFrameBytes = frame.bgra
    let left = try unwrap(renderer.render(pose: .init(blinkL: 1)), "left wink")
    let right = try unwrap(renderer.render(pose: .init(blinkR: 1)), "right wink")
    let open = try unwrap(renderer.render(pose: .init(mouth: 1)), "open mouth")

    var leftChanges = 0
    var rightChanges = 0
    var mouthChanges = 0
    let bytesPerPixel = 4
    for y in 0..<frame.height {
        for x in 0..<frame.width {
            let base = pixel(frame, x, y)
            if pixel(left, x, y) != base {
                require(x >= 418 && x < 442 && y >= 238 && y < 262, "blinkL touched pixels outside character left")
                leftChanges += 1
            }
            if pixel(right, x, y) != base {
                require(x >= 326 && x < 350 && y >= 238 && y < 262, "blinkR touched pixels outside character right")
                rightChanges += 1
            }
            if pixel(open, x, y) != base {
                require(x >= 364 && x < 404 && y >= 300 && y < 348, "mouth touched pixels outside its rectangle")
                mouthChanges += 1
            }
        }
    }
    require(leftChanges == 24 * 24 && rightChanges == 24 * 24, "winks independently fade their eye")
    require(pixel(left, 430, 250) == .zero && pixel(right, 338, 250) == .zero, "closed eyes are transparent")
    require(mouthChanges > 1_000 && pixel(frame, 384, 304) == .zero && pixel(open, 384, 304).w == 255,
            "opening mouth expands the neutral 13 percent height")
    require(frame.bgra == originalFrameBytes, "drawing a later frame mutated earlier bytes")

    // Keep the valid header and make the final layer undecodable after the prior layers upload.
    try Data(originalPNG.prefix(33)).write(to: lastTexture)
    require(BroadcastLayeredRigPackageContract.validateDirectory(atPath: package.path).ok, "truncated payload has valid IHDR")
    try requireLoadError(.pngDecode("front-hair")) { try renderer.load(directory: package) }
    try require(renderer.render()?.bgra == originalFrameBytes, "late decode failure replaced a live resource set")
    try originalPNG.write(to: lastTexture)

    renderer.release()
    renderer.release()
    try require(renderer.render() == nil, "release cleared renderer state")
    require((image.dataProvider?.data as Data?) == originalFrameBytes, "CGImage survived subsequent frames and release")
    try renderer.load(directory: package)
    let scaled = try unwrap(renderer.render(), "default 384 px target")
    require(scaled.width == 384 && scaled.height == 384, "design default size")
    let edge = pixel(scaled, 176, 100)
    require(edge.w >= 63 && edge.w <= 65 && edge.z == edge.w && edge.x == 0 && edge.y == 0,
            "linear filtering preserves premultiplication at a transparent edge, got \(edge)")
    for i in stride(from: 0, to: scaled.bgra.count, by: bytesPerPixel) {
        let alpha = scaled.bgra[i + 3]
        require(scaled.bgra[i] <= alpha && scaled.bgra[i + 1] <= alpha && scaled.bgra[i + 2] <= alpha,
                "every filtered or composed channel must be <= alpha")
    }

    let swung = try unwrap(renderer.render(sway: SIMD2(1, 1)), "swung frame")
    require(swung.bgra != scaled.bgra, "active sway did not change pixels")
    // Compare premultiplied interior hair and face samples.
    for (x, y) in [(47, 42), (47, 60), (47, 83), (111, 42), (111, 60), (111, 83), (180, 100)] {
        let staticPixel = pixel(scaled, x, y)
        let movedPixel = pixel(swung, x, y)
        for channel in 0..<4 {
            require(abs(Int(staticPixel[channel]) - Int(movedPixel[channel])) <= 1, "interior pixel \(x), \(y)")
        }
    }
    func coveredX(_ frame: BroadcastLayeredRigFrame, y: Int, search: Range<Int>) -> [Int] {
        search.filter { pixel(frame, $0, y).w >= 64 }
    }
    for (y, front, back) in [(42, 32...63, 96...127), (83, 36...67, 92...123)] {
        for (search, expected) in [(20..<80, front), (80..<140, back)] {
            let actual = coveredX(swung, y: y, search: search)
            require(!actual.isEmpty, "missing hair coverage at row \(y)")
            require(abs(actual.first! - expected.lowerBound) <= 1 && abs(actual.last! - expected.upperBound) <= 1,
                    "hair contour at row \(y): \(actual.first!)...\(actual.last!) vs \(expected)")
        }
    }

    let combined = BroadcastLayeredRigPose(yaw: 0.7, pitch: -0.3, roll: 0.6, blinkL: 1, mouth: 0.8, breathing: 0.9)
    let omitted = try unwrap(renderer.render(pose: combined, seconds: 1.2), "omitted sway")
    for sway: SIMD2<Double> in [.zero, SIMD2(0, -0.0), SIMD2(.nan, 0.3), SIMD2(0.3, .infinity)] {
        let explicit = try unwrap(renderer.render(pose: combined, seconds: 1.2, sway: sway), "explicit zero sway")
        require(explicit.bgra == omitted.bgra, "zero or invalid sway changed the static pixels")
    }
    var motion = BroadcastLayeredRigSecondaryMotion().advanced(yaw: 0, pitch: 0, roll: 0, nowUs: 0)
    motion = motion.advanced(yaw: 0.7, pitch: -0.3, roll: 0.6, nowUs: 0)
    for frame in 1...240 {
        motion = motion.advanced(yaw: 0.7, pitch: -0.3, roll: 0.6, nowUs: ceil(Double(frame) * 1_000_000 / 120))
    }
    require(motion.settled && motion.sway.x.bitPattern == 0 && motion.sway.y.bitPattern == 0, "steady sway did not settle")
    let final = try unwrap(renderer.render(pose: combined, seconds: 1.2, sway: motion.sway), "settled render")
    require(final.bgra == omitted.bgra, "settled render did not restore all static pixels")

    try renderer.load(directory: package, width: 383, height: 385)
    let unaligned = try unwrap(renderer.render(), "unaligned row readback")
    require(unaligned.bgra.count == 383 * 385 * bytesPerPixel, "strip GPU padding from every row")
    require(pixel(unaligned, 180, 101).z == 128 && pixel(unaligned, 180, 123).y == 128, "unaligned rows stay top-down")
    renderer.release()
}

do {
    verifyPoseAndLayout()
    let device = unwrap(MTLCreateSystemDefaultDevice(), "the macOS behavioral test requires a Metal device")
    try verifyShader(device: device)
    try verifyRenderer(device: device, scratch: URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true))
    print("layered-rig-metal-ok")
} catch {
    require(false, "unexpected error: \(error)")
}
