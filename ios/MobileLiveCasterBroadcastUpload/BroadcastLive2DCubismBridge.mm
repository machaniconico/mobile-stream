#if !__has_feature(objc_arc)
#error "BroadcastLive2DCubismBridge requires Objective-C ARC."
#endif

#import "BroadcastLive2DCubismBridge.h"

#if MLC_LIVE2D_NATIVE_SDK_ENABLED
#import "MLCLive2DNativeSdkConfig.h"
#import <Metal/Metal.h>
#import <CubismFramework.hpp>
#import <Effect/CubismPose.hpp>
#import <ICubismAllocator.hpp>
#import <Id/CubismId.hpp>
#import <Id/CubismIdManager.hpp>
#import <Model/CubismMoc.hpp>
#import <Model/CubismModel.hpp>
#import <Rendering/Metal/CubismDeviceInfo_Metal.hpp>
#import <Rendering/Metal/CubismRenderer_Metal.hpp>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstddef>
#include <cstdlib>
#include <cstring>
#include <new>
#include <vector>
#endif

NS_ASSUME_NONNULL_BEGIN

@interface BroadcastLive2DCubismFrame ()
- (nullable instancetype)initWithImage:(CGImageRef _Nullable)image visiblePixelCount:(NSInteger)count;
@end

@implementation BroadcastLive2DCubismFrame

- (nullable instancetype)initWithImage:(CGImageRef _Nullable)image visiblePixelCount:(NSInteger)count {
    if (image == nullptr) return nil;
    self = [super init];
    if (self) {
        _image = CGImageRetain(image);
        _visiblePixelCount = count;
    }
    return self;
}

- (void)dealloc {
    if (_image) CGImageRelease(_image);
}

@end

#if MLC_LIVE2D_NATIVE_SDK_ENABLED

namespace {
namespace Cubism = Live2D::Cubism::Framework;
namespace Core = Live2D::Cubism::Core;
using Cubism::Rendering::CubismDeviceInfo_Metal;
using Cubism::Rendering::CubismRenderer;
using Cubism::Rendering::CubismRenderer_Metal;

constexpr NSInteger kMaxEdge = 2048;
constexpr NSInteger kMaxTextures = 16;
constexpr NSUInteger kMaxMocBytes = 8 * 1024 * 1024;
constexpr NSUInteger kMaxPoseBytes = 2 * 1024 * 1024;

void SetError(NSError **error, NSString *description) {
    if (error) {
        *error = [NSError errorWithDomain:@"MobileLiveCaster.Live2D" code:1
                               userInfo:@{NSLocalizedDescriptionKey: description}];
    }
}

class CubismAllocator final : public Cubism::ICubismAllocator {
    struct Allocation {
        void *base;
        bool counted;
    };

public:
    bool track = false;
    std::atomic<NSInteger> outstanding{0};

    void *Allocate(Cubism::csmSizeType size) override {
        return AllocateAligned(size, alignof(std::max_align_t));
    }

    void Deallocate(void *memory) override { DeallocateAligned(memory); }

    void *AllocateAligned(Cubism::csmSizeType size, Cubism::csmUint32 alignment) override {
        const size_t effectiveAlignment = std::max<size_t>(alignment, alignof(Allocation));
        const size_t overhead = effectiveAlignment - 1 + sizeof(Allocation);
        if (size > SIZE_MAX - overhead) throw std::bad_alloc();
        void *base = malloc(size + overhead);
        if (!base) throw std::bad_alloc();
        const uintptr_t start = reinterpret_cast<uintptr_t>(base) + sizeof(Allocation);
        const uintptr_t aligned = (start + effectiveAlignment - 1) & ~(effectiveAlignment - 1);
        auto *header = reinterpret_cast<Allocation *>(aligned) - 1;
        new (header) Allocation{base, track};
        if (track) ++outstanding;
        return reinterpret_cast<void *>(aligned);
    }

    void DeallocateAligned(void *memory) override {
        if (!memory) return;
        const auto *header = reinterpret_cast<const Allocation *>(memory) - 1;
        if (header->counted) --outstanding;
        free(header->base);
    }
};

CubismAllocator allocator;
id<MTLDevice> device;
CubismDeviceInfo_Metal *deviceInfo = nullptr;
// The render coordinator serializes the backend and Cubism's process-wide state.
size_t loadedModels = 0;

NSString * _Nullable InitializeFramework() {
    static dispatch_once_t once;
    static NSString *failure = @"renderer-state";
    dispatch_once(&once, ^{
        @autoreleasepool {
            try {
                device = MTLCreateSystemDefaultDevice();
                NSURL *shaderURL = [[NSBundle mainBundle] URLForResource:@"MetalShaders"
                                                           withExtension:@"metallib"
                                                            subdirectory:@"FrameworkMetallibs"];
                if (!device || !shaderURL) return;
                id<MTLLibrary> shaders = [device newLibraryWithURL:shaderURL error:nullptr];
                if (!shaders || !Cubism::CubismFramework::StartUp(&allocator)) return;
                Cubism::CubismFramework::Initialize();
                CubismRenderer_Metal::SetConstantSettings(device, 1);
                // These shader pipelines and the device record are process-wide.
                deviceInfo = CubismDeviceInfo_Metal::GetDeviceInfo(device);
                allocator.track = true;
                failure = nil;
            } catch (const std::bad_alloc &) {
                failure = @"memory-pressure";
            }
        }
    });
    return failure;
}

void ClearSharedModelResources() {
    if (loadedModels != 0) return;
    deviceInfo->GetOffscreenManager()->ReleaseAllRenderTextures();
    // Interned IDs belong to the Framework. Recycle the manager in place after
    // the last model and pose have released their ID handles.
    auto *ids = Cubism::CubismFramework::GetIdManager();
    ids->~CubismIdManager();
    new (ids) Cubism::CubismIdManager();
}

struct Canvas {
    double width = 0;
    double height = 0;
    double centerX = 0;
    double centerY = 0;

    bool Read(Cubism::CubismModel *model) {
        Core::csmVector2 size{}, origin{};
        float pixelsPerUnit = 0.0f;
        Core::csmReadCanvasInfo(model->GetModel(), &size, &origin, &pixelsPerUnit);
        if (!std::isfinite(pixelsPerUnit) || pixelsPerUnit <= 0) return false;
        width = static_cast<double>(size.X) / pixelsPerUnit;
        height = static_cast<double>(size.Y) / pixelsPerUnit;
        centerX = (size.X * 0.5 - origin.X) / pixelsPerUnit;
        centerY = (origin.Y - size.Y * 0.5) / pixelsPerUnit;
        return width > 0 && height > 0 && std::isfinite(width) && std::isfinite(height) &&
               std::isfinite(centerX) && std::isfinite(centerY);
    }

    Cubism::CubismMatrix44 Projection(NSInteger targetWidth, NSInteger targetHeight) const {
        const double scale = std::min(targetWidth / width, targetHeight / height);
        const double scaleX = 2 * scale / targetWidth;
        const double scaleY = 2 * scale / targetHeight;
        Cubism::CubismMatrix44 projection;
        projection.Scale(scaleX, scaleY);
        projection.Translate(-centerX * scaleX, -centerY * scaleY);
        return projection;
    }
};

bool ValidSize(NSInteger width, NSInteger height) {
    return width > 0 && width <= kMaxEdge && height > 0 && height <= kMaxEdge;
}

bool ValidPose(NSData *pose) {
    if (!pose) return true;
    if (pose.length == 0 || pose.length > kMaxPoseBytes) return false;
    id json = [NSJSONSerialization JSONObjectWithData:pose options:0 error:nullptr];
    if (![json isKindOfClass:[NSDictionary class]]) return false;
    id groups = json[@"Groups"];
    if (![groups isKindOfClass:[NSArray class]]) return false;
    for (id group in groups) {
        if (![group isKindOfClass:[NSArray class]] || [group count] == 0) return false;
        for (id part in group) {
            if (![part isKindOfClass:[NSDictionary class]] ||
                ![part[@"Id"] isKindOfClass:[NSString class]] || [part[@"Id"] length] == 0) return false;
            id links = part[@"Link"];
            if (!links) continue;
            if (![links isKindOfClass:[NSArray class]]) return false;
            for (id link in links) {
                if (![link isKindOfClass:[NSString class]] || [link length] == 0) return false;
            }
        }
    }
    return true;
}

void FreeImagePixels(void *, const void *data, size_t) {
    free(const_cast<void *>(data));
}

BroadcastLive2DCubismFrame * _Nullable ReadFrame(id<MTLTexture> texture, NSError **error) {
    const NSUInteger width = texture.width, height = texture.height;
    const NSUInteger stride = width * 4, length = stride * height;
    auto *pixels = static_cast<uint8_t *>(malloc(length));
    if (!pixels) {
        SetError(error, @"memory-pressure");
        return nil;
    }

    // Metal's viewport maps Cubism's y-up coordinates to top-down texture rows,
    // the same row order CGImage consumes. Read into independent storage.
    [texture getBytes:pixels bytesPerRow:stride
           fromRegion:MTLRegionMake2D(0, 0, width, height) mipmapLevel:0];
    NSInteger visible = 0;
    for (NSUInteger offset = 0; offset < length; offset += 4) {
        auto *pixel = pixels + offset;
        const uint8_t alpha = pixel[3];
        std::swap(pixel[0], pixel[2]);
        // Additive blend modes can produce color outside the premultiplied range.
        for (int channel = 0; channel < 3; ++channel) pixel[channel] = std::min(pixel[channel], alpha);
        visible += alpha != 0;
    }

    CGDataProviderRef provider = CGDataProviderCreateWithData(nullptr, pixels, length, FreeImagePixels);
    if (!provider) {
        free(pixels);
        SetError(error, @"memory-pressure");
        return nil;
    }
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGImageRef image = space ? CGImageCreate(width, height, 8, 32, stride, space,
        kCGBitmapByteOrder32Big | kCGImageAlphaPremultipliedLast, provider, nullptr,
        false, kCGRenderingIntentDefault) : nullptr;
    if (space) CGColorSpaceRelease(space);
    CGDataProviderRelease(provider);
    if (!image) {
        SetError(error, @"memory-pressure");
        return nil;
    }
    BroadcastLive2DCubismFrame *frame = [[BroadcastLive2DCubismFrame alloc] initWithImage:image visiblePixelCount:visible];
    CGImageRelease(image);
    return frame;
}
} // namespace

@implementation BroadcastLive2DCubismBridge {
    id<MTLCommandQueue> _queue;
    id<MTLTexture> _color;
    id<MTLTexture> _depth;
    NSMutableArray *_textures;
    NSDictionary<NSString *, NSNumber *> *_parameterIndices;
    Cubism::CubismMoc *_moc;
    Cubism::CubismModel *_model;
    Cubism::CubismPose *_pose;
    CubismRenderer_Metal *_renderer;
    Canvas _canvas;
    std::vector<float> _partOpacities;
    BOOL _released;
}

+ (NSInteger)rendererAbiVersion { return 1; }
+ (BOOL)compiledWithSdk { return YES; }
+ (NSInteger)sdkCoreVersion { return Live2D::Cubism::Core::csmGetVersion(); }
+ (NSString *)sdkFingerprint { return @MLC_LIVE2D_NATIVE_SDK_FINGERPRINT; }
+ (NSString *)sdkMode { return @MLC_LIVE2D_NATIVE_SDK_MODE; }
+ (BOOL)sdkReleaseTrustVerified { return MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED != 0; }
+ (NSInteger)outstandingAllocationCount { return allocator.outstanding.load(); }

- (nullable instancetype)initWithError:(NSError **)error {
    // The backend checks package and texture budgets before calling loadModel.
    return [super init];
}

- (nullable NSArray<NSString *> *)loadModelWithMoc3:(NSData *)moc3
                                         pose3JSON:(nullable NSData *)pose3
                                      textureCount:(NSInteger)count
                                             error:(NSError **)error {
    if (_released) {
        SetError(error, @"renderer-state");
        return nil;
    }
    if (moc3.length < 64 || moc3.length > kMaxMocBytes || count < 1 || count > kMaxTextures ||
        memcmp(moc3.bytes, "MOC3", 4) != 0 || !ValidPose(pose3)) {
        SetError(error, @"invalid-input");
        return nil;
    }

    if (!_queue) {
        if (NSString *failure = InitializeFramework()) {
            SetError(error, failure);
            return nil;
        }
        _queue = [device newCommandQueue];
        if (!_queue) {
            SetError(error, @"memory-pressure");
            return nil;
        }
    }

    [self unloadModel];
    try {
        _moc = Cubism::CubismMoc::Create(static_cast<const Cubism::csmByte *>(moc3.bytes),
                                         static_cast<Cubism::csmSizeInt>(moc3.length), true);
        if (_moc) {
            ++loadedModels;
            _model = _moc->CreateModel();
        }
        if (!_model || !_canvas.Read(_model)) {
            [self unloadModel];
            SetError(error, @"invalid-input");
            return nil;
        }
        for (int index = 0; index < _model->GetDrawableCount(); ++index) {
            const int textureIndex = _model->GetDrawableTextureIndex(index);
            if (textureIndex < 0 || textureIndex >= count) {
                [self unloadModel];
                SetError(error, @"invalid-input");
                return nil;
            }
        }
        if (pose3) {
            _pose = Cubism::CubismPose::Create(static_cast<const Cubism::csmByte *>(pose3.bytes),
                                               static_cast<Cubism::csmSizeInt>(pose3.length));
            if (!_pose) {
                [self unloadModel];
                SetError(error, @"invalid-input");
                return nil;
            }
            _pose->UpdateParameters(_model, 0.0f);
            const int partCount = _model->GetPartCount();
            _partOpacities.resize(partCount);
            for (int index = 0; index < partCount; ++index) {
                _partOpacities[index] = _model->GetPartOpacity(index);
            }
        }
        _model->SaveParameters();
    } catch (const std::bad_alloc &) {
        [self unloadModel];
        SetError(error, @"memory-pressure");
        return nil;
    }

    _textures = [NSMutableArray arrayWithCapacity:count];
    for (NSInteger index = 0; index < count; ++index) [_textures addObject:NSNull.null];
    NSMutableArray<NSString *> *ids = [NSMutableArray array];
    NSMutableDictionary<NSString *, NSNumber *> *indices = [NSMutableDictionary dictionary];
    for (int index = 0; index < _model->GetParameterCount(); ++index) {
        NSString *name = [NSString stringWithUTF8String:_model->GetParameterId(index)->GetString().GetRawString()];
        if (name) {
            [ids addObject:name];
            indices[name] = @(index);
        }
    }
    _parameterIndices = indices;
    return ids;
}

- (BOOL)bindTextureAtIndex:(NSInteger)index
        premultipliedRGBA:(NSData *)rgba
                   width:(NSInteger)width
                  height:(NSInteger)height
                   error:(NSError **)error {
    if (_released || !_model) {
        SetError(error, @"renderer-state");
        return NO;
    }
    if (!ValidSize(width, height) || rgba.length != static_cast<NSUInteger>(width * height * 4) ||
        index < 0 || static_cast<NSUInteger>(index) >= _textures.count) {
        SetError(error, @"invalid-input");
        return NO;
    }
    MTLTextureDescriptor *desc = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                                                                                   width:width height:height mipmapped:NO];
    desc.storageMode = MTLStorageModeShared;
    desc.usage = MTLTextureUsageShaderRead;
    id<MTLTexture> texture = [device newTextureWithDescriptor:desc];
    if (!texture) {
        SetError(error, @"memory-pressure");
        return NO;
    }
    [texture replaceRegion:MTLRegionMake2D(0, 0, width, height) mipmapLevel:0
                 withBytes:rgba.bytes bytesPerRow:width * 4];
    _textures[index] = texture;
    if (_renderer) _renderer->BindTexture(static_cast<uint32_t>(index), texture);
    return YES;
}

- (nullable BroadcastLive2DCubismFrame *)renderWithWidth:(NSInteger)width
                                                 height:(NSInteger)height
                                           parameterIds:(NSArray<NSString *> *)ids
                                                 values:(NSData *)float32Values
                                                  error:(NSError **)error {
    if (_released || !_model || [_textures containsObject:NSNull.null]) {
        SetError(error, @"renderer-state");
        return nil;
    }
    if (!ValidSize(width, height) || float32Values.length % sizeof(float) != 0 ||
        float32Values.length / sizeof(float) != ids.count) {
        SetError(error, @"invalid-input");
        return nil;
    }

    _model->LoadParameters();
    const auto *values = static_cast<const uint8_t *>(float32Values.bytes);
    for (NSUInteger index = 0; index < ids.count; ++index) {
        float value;
        std::memcpy(&value, values + index * sizeof(float), sizeof(value));
        if (!std::isfinite(value)) {
            SetError(error, @"invalid-input");
            return nil;
        }
        NSNumber *parameter = _parameterIndices[ids[index]];
        if (parameter) _model->SetParameterValue(parameter.intValue, value);
    }
    if (_pose) {
        // Even a zero-time pose update uses previous part opacities.
        for (size_t index = 0; index < _partOpacities.size(); ++index) {
            _model->SetPartOpacity(static_cast<int>(index), _partOpacities[index]);
        }
        _pose->UpdateParameters(_model, 0.0f);
    }
    _model->Update();

    @autoreleasepool {
        try {
            if (![self prepareRendererWithWidth:width height:height error:error]) return nil;
            id<MTLCommandBuffer> command = [_queue commandBuffer];
            if (!command) {
                SetError(error, @"memory-pressure");
                return nil;
            }
            MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
            pass.colorAttachments[0].texture = _color;
            pass.colorAttachments[0].loadAction = MTLLoadActionClear;
            pass.colorAttachments[0].storeAction = MTLStoreActionStore;
            pass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 0);
            pass.depthAttachment.texture = _depth;
            pass.depthAttachment.loadAction = MTLLoadActionClear;
            pass.depthAttachment.storeAction = MTLStoreActionDontCare;

            Cubism::CubismMatrix44 projection = _canvas.Projection(width, height);
            _renderer->SetMvpMatrix(&projection);
            _renderer->StartFrame(command, pass);
            _renderer->DrawModel();
            _renderer->StartFrame(nil, nil);
            [command commit];
            [command waitUntilCompleted];
            if (command.status != MTLCommandBufferStatusCompleted) {
                SetError(error, @"renderer-state");
                return nil;
            }
            return ReadFrame(_color, error);
        } catch (const std::bad_alloc &) {
            if (_renderer) _renderer->StartFrame(nil, nil);
            SetError(error, @"memory-pressure");
            return nil;
        }
    }
}

- (BOOL)prepareRendererWithWidth:(NSInteger)width height:(NSInteger)height error:(NSError **)error {
    if (_renderer && _color.width == static_cast<NSUInteger>(width) &&
                     _color.height == static_cast<NSUInteger>(height)) return YES;

    MTLTextureDescriptor *desc = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatBGRA8Unorm
                                                                                   width:width height:height mipmapped:NO];
    desc.storageMode = MTLStorageModeShared;
    desc.usage = MTLTextureUsageRenderTarget;
    id<MTLTexture> color = [device newTextureWithDescriptor:desc];
    desc.pixelFormat = MTLPixelFormatDepth32Float;
    desc.storageMode = MTLStorageModePrivate;
    id<MTLTexture> depth = [device newTextureWithDescriptor:desc];
    if (!color || !depth) {
        SetError(error, @"memory-pressure");
        return NO;
    }

    CubismRenderer::Delete(_renderer);
    _renderer = nullptr;
    auto *renderer = static_cast<CubismRenderer_Metal *>(CubismRenderer::Create(
        static_cast<uint32_t>(width), static_cast<uint32_t>(height)));
    try {
        renderer->Initialize(_model);
        renderer->IsPremultipliedAlpha(true);
        for (NSUInteger index = 0; index < _textures.count; ++index) {
            renderer->BindTexture(static_cast<uint32_t>(index), _textures[index]);
        }
    } catch (const std::bad_alloc &) {
        CubismRenderer::Delete(renderer);
        throw;
    }
    _renderer = renderer;
    _color = color;
    _depth = depth;
    return YES;
}

- (void)unloadModel {
    if (_renderer) {
        CubismRenderer::Delete(_renderer);
        _renderer = nullptr;
    }
    _color = nil;
    _depth = nil;
    _textures = nil;
    _parameterIndices = nil;
    std::vector<float>().swap(_partOpacities);

    Cubism::CubismPose::Delete(_pose);
    _pose = nullptr;
    if (_moc) {
        if (_model) _moc->DeleteModel(_model);
        _model = nullptr;
        Cubism::CubismMoc::Delete(_moc);
        _moc = nullptr;
        --loadedModels;
        ClearSharedModelResources();
    }
}

- (void)releaseResources {
    if (_released) return;
    [self unloadModel];
    _queue = nil;
    _released = YES;
}

- (void)dealloc {
    [self releaseResources];
}

@end

#else

static void SetLive2DSdkUnavailable(NSError **error) {
    if (error != nullptr) {
        *error = [NSError errorWithDomain:@"MobileLiveCaster.Live2D" code:1
                               userInfo:@{NSLocalizedDescriptionKey: @"live2d-sdk-unavailable"}];
    }
}

@implementation BroadcastLive2DCubismBridge

+ (NSInteger)rendererAbiVersion { return 0; }
+ (BOOL)compiledWithSdk { return NO; }
+ (NSInteger)sdkCoreVersion { return 0; }
+ (NSString *)sdkFingerprint { return @""; }
+ (NSString *)sdkMode { return @"none"; }
+ (BOOL)sdkReleaseTrustVerified { return NO; }
+ (NSInteger)outstandingAllocationCount { return -1; }

- (nullable instancetype)initWithError:(NSError **)error {
    SetLive2DSdkUnavailable(error);
    return nil;
}

- (nullable NSArray<NSString *> *)loadModelWithMoc3:(NSData *)moc3
                                         pose3JSON:(nullable NSData *)pose3
                                      textureCount:(NSInteger)count
                                             error:(NSError **)error {
    SetLive2DSdkUnavailable(error);
    return nil;
}

- (BOOL)bindTextureAtIndex:(NSInteger)index
        premultipliedRGBA:(NSData *)rgba
                   width:(NSInteger)width
                  height:(NSInteger)height
                   error:(NSError **)error {
    SetLive2DSdkUnavailable(error);
    return NO;
}

- (nullable BroadcastLive2DCubismFrame *)renderWithWidth:(NSInteger)width
                                                 height:(NSInteger)height
                                           parameterIds:(NSArray<NSString *> *)ids
                                                 values:(NSData *)float32Values
                                                  error:(NSError **)error {
    SetLive2DSdkUnavailable(error);
    return nil;
}

- (void)unloadModel {}
- (void)releaseResources {}

@end

#endif

NS_ASSUME_NONNULL_END
