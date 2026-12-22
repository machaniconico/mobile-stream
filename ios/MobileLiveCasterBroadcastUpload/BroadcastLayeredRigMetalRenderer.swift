import Foundation
import CoreGraphics
import Metal

struct BroadcastLayeredRigFrame {
    let width: Int
    let height: Int
    /// Tightly packed, top-down rows of premultiplied BGRA8.
    let bgra: Data

    func makeCGImage() -> CGImage? {
        guard let provider = CGDataProvider(data: bgra as CFData) else { return nil }
        return CGImage(
            width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo(rawValue: BroadcastLayeredRigModel.bgraBitmapInfo),
            provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent
        )
    }
}

/// Call load, render, and release serially on the owning queue. Rendering completes before returning.
final class BroadcastLayeredRigMetalRenderer {
    private struct Resources {
        let model: BroadcastLayeredRigModel
        let target: MTLTexture
        let readback: MTLBuffer
        let readbackRowBytes: Int
    }

    private let device: MTLDevice
    private let queue: MTLCommandQueue
    private let pipeline: MTLRenderPipelineState
    private let swayPipeline: MTLRenderPipelineState
    private let decodePNG: (Data) -> CGImage?
    private var resources: Resources?

    init(device: MTLDevice, decodePNG: @escaping (Data) -> CGImage? = BroadcastLayeredRigModel.decodePNG) throws {
        self.device = device
        self.decodePNG = decodePNG
        guard let queue = device.makeCommandQueue() else {
            throw BroadcastLayeredRigError.gpuAllocation("command queue")
        }
        self.queue = queue
        let library = try device.makeLibrary(source: Self.shaderSource, options: nil)
        let descriptor = MTLRenderPipelineDescriptor()
        guard let vertex = library.makeFunction(name: "layeredRigVertex"),
              let fragment = library.makeFunction(name: "layeredRigFragment") else {
            throw BroadcastLayeredRigError.gpuAllocation("shader functions")
        }
        descriptor.vertexFunction = vertex
        descriptor.fragmentFunction = fragment
        let color = descriptor.colorAttachments[0]!
        color.pixelFormat = .bgra8Unorm
        color.isBlendingEnabled = true
        color.rgbBlendOperation = .add
        color.alphaBlendOperation = .add
        color.sourceRGBBlendFactor = .one
        color.destinationRGBBlendFactor = .oneMinusSourceAlpha
        color.sourceAlphaBlendFactor = .one
        color.destinationAlphaBlendFactor = .oneMinusSourceAlpha
        pipeline = try device.makeRenderPipelineState(descriptor: descriptor)
        let swayLibrary = try device.makeLibrary(source: Self.swayShaderSource, options: nil)
        guard let swayVertex = swayLibrary.makeFunction(name: "layeredRigSwayVertex") else {
            throw BroadcastLayeredRigError.gpuAllocation("sway shader function")
        }
        descriptor.vertexFunction = swayVertex
        swayPipeline = try device.makeRenderPipelineState(descriptor: descriptor)
    }

    /// The package directory is supplied by the caller. The default matches the extension's 384 px budget.
    func load(directory: URL, width: Int = 384, height: Int = 384) throws {
        let model = try BroadcastLayeredRigModel.load(directory: directory, device: device, decodePNG: decodePNG)
        guard (1...model.width).contains(width), (1...model.height).contains(height) else {
            throw BroadcastLayeredRigError.gpuAllocation("output size")
        }
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: .bgra8Unorm, width: width, height: height, mipmapped: false
        )
        descriptor.storageMode = .private
        descriptor.usage = .renderTarget
        let readbackRowBytes = (width * 4 + 255) & ~255
        guard let target = device.makeTexture(descriptor: descriptor),
              let readback = device.makeBuffer(length: readbackRowBytes * height, options: .storageModeShared) else {
            throw BroadcastLayeredRigError.gpuAllocation("offscreen target")
        }
        resources = Resources(model: model, target: target, readback: readback, readbackRowBytes: readbackRowBytes)
    }

    func release() {
        resources = nil
    }

    /// Rebuilds only the offscreen target and readback buffer for a new output size; the loaded model is kept.
    /// An invalid size, or a call before `load`, throws and leaves the previous output usable.
    func resizeOutput(width: Int, height: Int) throws {
        let model: BroadcastLayeredRigModel
        let previousWidth: Int
        let previousHeight: Int
        do {
            guard let current = resources else {
                throw BroadcastLayeredRigError.gpuAllocation("output not loaded")
            }
            guard width >= 1, width <= current.model.width, height >= 1, height <= current.model.height else {
                throw BroadcastLayeredRigError.gpuAllocation("output size")
            }
            model = current.model
            previousWidth = current.target.width
            previousHeight = current.target.height
        }
        // Give up the old target and readback before allocating the new ones.
        resources = nil
        if let output = makeOutput(width: width, height: height) {
            resources = Resources(model: model, target: output.target, readback: output.readback, readbackRowBytes: output.rowBytes)
            return
        }
        if let output = makeOutput(width: previousWidth, height: previousHeight) {
            resources = Resources(model: model, target: output.target, readback: output.readback, readbackRowBytes: output.rowBytes)
        }
        throw BroadcastLayeredRigError.gpuAllocation("offscreen target")
    }

    private func makeOutput(width: Int, height: Int) -> (target: MTLTexture, readback: MTLBuffer, rowBytes: Int)? {
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: .bgra8Unorm, width: width, height: height, mipmapped: false
        )
        descriptor.storageMode = .private
        descriptor.usage = .renderTarget
        let rowBytes = (width * 4 + 255) & ~255
        guard let target = device.makeTexture(descriptor: descriptor),
              let readback = device.makeBuffer(length: rowBytes * height, options: .storageModeShared) else {
            return nil
        }
        return (target, readback, rowBytes)
    }

    func render(pose: BroadcastLayeredRigPose = .neutral, seconds: Double = 0) throws -> BroadcastLayeredRigFrame? {
        try render(pose: pose, seconds: seconds, sway: nil)
    }

    func render(
        pose: BroadcastLayeredRigPose = .neutral, seconds: Double = 0, sway: SIMD2<Double>?
    ) throws -> BroadcastLayeredRigFrame? {
        guard let resources else { return nil }
        let target = resources.target
        let model = resources.model
        let pass = MTLRenderPassDescriptor()
        let color = pass.colorAttachments[0]!
        color.texture = target
        color.loadAction = .clear
        color.storeAction = .store
        color.clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
        guard let command = queue.makeCommandBuffer(), let encoder = command.makeRenderCommandEncoder(descriptor: pass) else {
            throw BroadcastLayeredRigError.gpuAllocation("render encoder")
        }

        encoder.setRenderPipelineState(pipeline)
        var frame = BroadcastLayeredRigFrameUniforms(
            size: SIMD2(Float(model.width), Float(model.height)), anchors: model.anchors, pose: pose, seconds: seconds
        )
        encoder.setVertexBytes(&frame, length: MemoryLayout<BroadcastLayeredRigFrameUniforms>.stride, index: 1)
        var usesSwayPipeline = false
        for layer in model.layers {
            var layerSway = BroadcastLayeredRigSecondaryMotion.layerUniform(
                id: layer.id, depth: layer.depth, rectY: layer.rect.y, rectHeight: layer.rect.height,
                neckY: model.neckY, sway: sway
            )
            let applySway = layerSway != .zero
            if applySway != usesSwayPipeline {
                encoder.setRenderPipelineState(applySway ? swayPipeline : pipeline)
                usesSwayPipeline = applySway
            }
            if applySway {
                encoder.setVertexBytes(&layerSway, length: MemoryLayout<SIMD4<Float>>.stride, index: 3)
            }
            var uniforms = BroadcastLayeredRigLayerUniforms(motion: layer.motion, anchors: model.anchors, pose: pose)
            let length = MemoryLayout<BroadcastLayeredRigLayerUniforms>.stride
            encoder.setVertexBuffer(layer.vertices, offset: 0, index: 0)
            encoder.setVertexBytes(&uniforms, length: length, index: 2)
            encoder.setFragmentBytes(&uniforms, length: length, index: 2)
            encoder.setFragmentTexture(layer.texture, index: 0)
            encoder.drawIndexedPrimitives(
                type: .triangle, indexCount: layer.indexCount, indexType: .uint16,
                indexBuffer: layer.indices, indexBufferOffset: 0
            )
        }
        encoder.endEncoding()

        guard let blit = command.makeBlitCommandEncoder() else {
            throw BroadcastLayeredRigError.gpuAllocation("readback encoder")
        }
        blit.copy(
            from: target, sourceSlice: 0, sourceLevel: 0, sourceOrigin: MTLOrigin(x: 0, y: 0, z: 0),
            sourceSize: MTLSize(width: target.width, height: target.height, depth: 1),
            to: resources.readback, destinationOffset: 0, destinationBytesPerRow: resources.readbackRowBytes,
            destinationBytesPerImage: resources.readbackRowBytes * target.height
        )
        blit.endEncoding()
        command.commit()
        command.waitUntilCompleted()
        guard command.status == .completed else {
            throw BroadcastLayeredRigError.commandFailed(command.error?.localizedDescription ?? "Metal render failed")
        }

        let source = resources.readback.contents()
        let rowBytes = target.width * 4
        var bgra = Data(count: rowBytes * target.height)
        bgra.withUnsafeMutableBytes { (destination: UnsafeMutableRawBufferPointer) in
            for row in 0..<target.height {
                destination.baseAddress!.advanced(by: row * rowBytes).copyMemory(
                    from: source.advanced(by: row * resources.readbackRowBytes), byteCount: rowBytes
                )
            }
        }
        return BroadcastLayeredRigFrame(width: target.width, height: target.height, bgra: bgra)
    }

    static let shaderSource = """
    #include <metal_stdlib>
    using namespace metal;

    struct RigVertex {
        float2 position;
        float2 uv;
    };
    struct RigFrame {
        float4 frame;
        float2 face;
        float2 neck;
        float4 pose;
    };
    struct RigLayer {
        float4 motion;
        float4 expression;
    };
    struct RigVaryings {
        float4 position [[position]];
        float2 uv;
    };

    float2 layeredRigDeform(float2 position, constant RigFrame &frame, constant RigLayer &layer) {
        float2 p = position;
        p.y = layer.expression.x + (p.y - layer.expression.x) * layer.expression.y + layer.expression.z;
        float height = clamp((frame.neck.y - position.y) / (frame.neck.y - frame.face.y), 0.0f, 1.5f);
        float lateral = clamp((position.x - frame.face.x) / 78.0f, -1.3f, 1.3f);
        float influence = mix(0.56f, 1.0f, smoothstep(0.0f, 1.15f, height));
        float yaw = frame.pose.x * layer.motion.x;
        float pitch = frame.pose.y * layer.motion.x;
        float depth = layer.motion.y;
        p.x += yaw * influence * (1.9f + 5.4f * depth - 2.7f * lateral * lateral);
        p.y += pitch * influence * (2.1f + 4.0f * depth - 1.7f * height * height);
        p.y += yaw * lateral * height * 1.2f;

        float roll = frame.pose.z * layer.motion.x;
        float c = cos(roll), s = sin(roll);
        p = frame.neck + float2x2(float2(c, s), float2(-s, c)) * (p - frame.neck);
        p.y += frame.pose.w * layer.motion.z * (1.0f - smoothstep(frame.neck.y, frame.neck.y + 280.0f, position.y));
        return p;
    }

    float2 layeredRigProject(float2 p, constant RigFrame &frame) {
        float2 normalized = (p - frame.frame.xy) / frame.frame.zw;
        return normalized * float2(2.0f, -2.0f) + float2(-1.0f, 1.0f);
    }

    vertex RigVaryings layeredRigVertex(
        const device RigVertex *vertices [[buffer(0)]],
        constant RigFrame &frame [[buffer(1)]],
        constant RigLayer &layer [[buffer(2)]],
        uint id [[vertex_id]]
    ) {
        float2 p = layeredRigDeform(vertices[id].position, frame, layer);
        return { float4(layeredRigProject(p, frame), 0.0f, 1.0f), vertices[id].uv };
    }

    fragment float4 layeredRigFragment(
        RigVaryings in [[stage_in]],
        constant RigLayer &layer [[buffer(2)]],
        texture2d<float> art [[texture(0)]]
    ) {
        constexpr sampler artSampler(coord::normalized, address::clamp_to_edge, filter::linear);
        return art.sample(artSampler, in.uv) * layer.expression.w;
    }
    """

    static let swayShaderSource = shaderSource + """

    float2 layeredRigApplySway(float2 p, float2 position, constant float4 &sway) {
        float t = clamp((position.y - sway.z) * sway.w, 0.0f, 1.0f);
        float weight = t * t * (3.0f - 2.0f * t);
        return p + sway.xy * weight;
    }

    vertex RigVaryings layeredRigSwayVertex(
        const device RigVertex *vertices [[buffer(0)]],
        constant RigFrame &frame [[buffer(1)]],
        constant RigLayer &layer [[buffer(2)]],
        constant float4 &sway [[buffer(3)]],
        uint id [[vertex_id]]
    ) {
        float2 position = vertices[id].position;
        float2 p = layeredRigApplySway(layeredRigDeform(position, frame, layer), position, sway);
        return { float4(layeredRigProject(p, frame), 0.0f, 1.0f), vertices[id].uv };
    }
    """
}
