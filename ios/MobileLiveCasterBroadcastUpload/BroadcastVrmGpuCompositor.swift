import CoreGraphics
import CoreVideo
import Metal

/// A single in-place pass. The output is a render attachment, never a sampled texture.
final class BroadcastVrmGpuCompositor {
    private let cache: CVMetalTextureCache
    private let queue: MTLCommandQueue
    private let pipeline: MTLRenderPipelineState

    init?() {
        var cache: CVMetalTextureCache?
        guard let device = MTLCreateSystemDefaultDevice(),
              CVMetalTextureCacheCreate(nil, nil, device, nil, &cache) == kCVReturnSuccess,
              let cache, let queue = device.makeCommandQueue(),
              let library = try? device.makeLibrary(source: Self.shader, options: nil)
        else { return nil }
        let descriptor = MTLRenderPipelineDescriptor()
        descriptor.vertexFunction = library.makeFunction(name: "avatarVertex")
        descriptor.fragmentFunction = library.makeFunction(name: "avatarFragment")
        let color = descriptor.colorAttachments[0]!
        color.pixelFormat = .bgra8Unorm
        color.isBlendingEnabled = true
        color.sourceRGBBlendFactor = .one
        color.sourceAlphaBlendFactor = .one
        color.destinationRGBBlendFactor = .oneMinusSourceAlpha
        color.destinationAlphaBlendFactor = .oneMinusSourceAlpha
        guard let pipeline = try? device.makeRenderPipelineState(descriptor: descriptor) else { return nil }
        self.pipeline = pipeline
        self.cache = cache
        self.queue = queue
    }

    private func view(_ buffer: CVPixelBuffer, usage: MTLTextureUsage) -> CVMetalTexture? {
        var texture: CVMetalTexture?
        let attributes = [kCVMetalTextureUsage: usage.rawValue] as CFDictionary
        guard CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_32BGRA,
              CVMetalTextureCacheCreateTextureFromImage(nil, cache, buffer, attributes, .bgra8Unorm,
                  CVPixelBufferGetWidth(buffer), CVPixelBufferGetHeight(buffer), 0, &texture) == kCVReturnSuccess
        else { return nil }
        return texture
    }

    // UIKit and the Metal render attachment both start at top left. Only clip-space Y
    // changes sign. The CPU row reversal compensates for Filament's readPixels layout.
    static func vertices(rect: CGRect, radians: CGFloat, size: CGSize) -> [SIMD4<Float>] {
        let c = cos(radians), s = sin(radians)
        return [CGPoint.zero, CGPoint(x: 1, y: 0), CGPoint(x: 0, y: 1), CGPoint(x: 1, y: 1)].map { uv in
            let x = (uv.x - 0.5) * rect.width, y = (uv.y - 0.5) * rect.height
            let px = rect.midX + c * x - s * y
            let py = rect.midY + s * x + c * y
            return SIMD4(Float(2 * px / size.width - 1), Float(1 - 2 * py / size.height), Float(uv.x), Float(uv.y))
        }
    }

    func draw(_ avatar: CVPixelBuffer, into output: CVPixelBuffer, rect: CGRect,
              radians: CGFloat, opacity: CGFloat) -> Bool {
        guard let source = view(avatar, usage: .shaderRead), let input = CVMetalTextureGetTexture(source),
              let destination = view(output, usage: .renderTarget), let target = CVMetalTextureGetTexture(destination),
              let command = queue.makeCommandBuffer() else { return false }
        defer { CVMetalTextureCacheFlush(cache, 0) }
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = target
        pass.colorAttachments[0].loadAction = .load
        pass.colorAttachments[0].storeAction = .store
        guard let encoder = command.makeRenderCommandEncoder(descriptor: pass) else { return false }
        encoder.setRenderPipelineState(pipeline)
        let vertices = Self.vertices(rect: rect, radians: radians, size: CGSize(width: target.width, height: target.height))
        vertices.withUnsafeBytes { encoder.setVertexBytes($0.baseAddress!, length: $0.count, index: 0) }
        var alpha = Float(min(1, max(0, opacity)))
        encoder.setFragmentBytes(&alpha, length: MemoryLayout<Float>.size, index: 0)
        encoder.setFragmentTexture(input, index: 0)
        encoder.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4)
        encoder.endEncoding()
        return withExtendedLifetime((avatar, source, output, destination)) {
            command.commit()
            command.waitUntilCompleted()
            return command.status == .completed
        }
    }

    private static let shader = """
    #include <metal_stdlib>
    using namespace metal;
    struct Vertex { float4 position [[position]]; float2 uv; };
    vertex Vertex avatarVertex(uint index [[vertex_id]], constant float4 *points [[buffer(0)]]) {
        return {float4(points[index].xy, 0, 1), points[index].zw};
    }
    fragment float4 avatarFragment(Vertex v [[stage_in]], texture2d<float> avatar [[texture(0)]],
                                    constant float &opacity [[buffer(0)]]) {
        constexpr sampler linearClamp(filter::linear, address::clamp_to_edge);
        return avatar.sample(linearClamp, v.uv) * opacity;
    }
    """
}
