#import "BroadcastVrmRendererBridge.h"
#import "BroadcastVrmMtoon.h"

#import <CoreFoundation/CoreFoundation.h>
#import <ImageIO/ImageIO.h>

#import <Metal/Metal.h>
#include <atomic>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <cstdlib>
#include <map>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include <backend/PixelBufferDescriptor.h>
#include <filament/Camera.h>
#include <filament/Engine.h>
#include <filament/LightManager.h>
#include <filament/Material.h>
#include <filament/MaterialInstance.h>
#include <filament/RenderableManager.h>
#include <filament/Renderer.h>
#include <filament/Scene.h>
#include <filament/SwapChain.h>
#include <filament/Texture.h>
#include <filament/TextureSampler.h>
#include <filament/TransformManager.h>
#include <filament/View.h>
#include <filament/Viewport.h>
#include <gltfio/Animator.h>
#include <gltfio/AssetLoader.h>
#include <gltfio/FilamentAsset.h>
#include <gltfio/FilamentInstance.h>
#include <gltfio/MaterialProvider.h>
#include <gltfio/ResourceLoader.h>
#include <gltfio/TextureProvider.h>
#include <gltfio/materials/uberarchive.h>
#include <math/mat3.h>
#include <math/mat4.h>
#include <math/vec3.h>
#include <utils/EntityManager.h>
#include <utils/NameComponentManager.h>

using filament::Camera;
using filament::Engine;
using filament::LightManager;
using filament::RenderableManager;
using filament::Renderer;
using filament::Scene;
using filament::SwapChain;
using filament::TransformManager;
using filament::View;
using filament::Viewport;
using filament::backend::PixelBufferDescriptor;
using filament::backend::PixelDataFormat;
using filament::backend::PixelDataType;
using filament::gltfio::AssetConfiguration;
using filament::gltfio::AssetLoader;
using filament::gltfio::FilamentAsset;
using filament::gltfio::MaterialProvider;
using filament::gltfio::ResourceConfiguration;
using filament::gltfio::ResourceLoader;
using filament::gltfio::TextureProvider;
using filament::math::double3;
using filament::math::float3;
using filament::math::mat4f;
using utils::Entity;
using utils::EntityManager;
using utils::NameComponentManager;

namespace {

namespace mtoon = broadcast_vrm_mtoon;
using mtoon::normalizeExpressionName;

constexpr uint32_t kRenderWidth = 512;
constexpr uint32_t kRenderHeight = 768;
constexpr uint64_t kMaximumModelBytes = mtoon::maximumGlbBytes;
constexpr uint32_t kMaximumJsonBytes = mtoon::maximumJsonBytes;
constexpr uint32_t kMaximumPoseBytes = 256u * 1024u;
constexpr uint32_t kGlbHeaderBytes = mtoon::glbHeaderBytes;
constexpr uint32_t kGlbMagic = 0x46546c67;
constexpr uint32_t kGlbVersion = 2;
constexpr uint32_t kJsonChunkType = 0x4e4f534a;
constexpr double kCameraVerticalFovDegrees = 32.0;
constexpr float kPi = 3.14159265358979323846f;

struct MorphBind {
    uint32_t nodeIndex = 0;
    uint32_t targetIndex = 0;
    float weight = 0;
};

struct VrmDescriptor {
    std::unordered_map<std::string, uint32_t> bones;
    std::unordered_map<std::string, std::vector<MorphBind>> expressions;
    std::unordered_set<uint32_t> referencedNodes;
    double cameraZSign = 1.0;
    bool requiresMtoonFallback = false;
    bool requiresExpressionFallback = false;
    mtoon::Descriptor materials;
};

struct PreparedModel {
    NSData *data = nil;
    VrmDescriptor descriptor;
    std::unordered_map<uint32_t, std::string> lookupNames;
    mtoon::Labels materialLookupNames;
    NSDictionary *gltf = nil;
    NSDictionary *renderGltf = nil;
};

struct PoseRotation {
    float x = 0;
    float y = 0;
    float z = 0;
};

struct VrmPose {
    std::unordered_map<std::string, PoseRotation> rotations;
    std::unordered_map<std::string, float> expressions;
    float rootX = 0;
    float rootY = 0;
    float rootZ = 0;
};

static NSNumber *numberValue(id value) {
    return [value isKindOfClass:NSNumber.class] ? (NSNumber *)value : nil;
}

// Pose expression weights only: rejects JSON booleans (CFBoolean) and non-finite values, clamps to [0, 1].
static std::optional<float> expressionWeightValue(id value) {
    if (![value isKindOfClass:NSNumber.class]) return std::nullopt;
    if (CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID()) return std::nullopt;
    const double weight = ((NSNumber *)value).doubleValue;
    if (!std::isfinite(weight)) return std::nullopt;
    return static_cast<float>(std::clamp(weight, 0.0, 1.0));
}

static NSDictionary *dictionaryValue(id value) {
    return [value isKindOfClass:NSDictionary.class] ? (NSDictionary *)value : nil;
}

static NSArray *arrayValue(id value) {
    return [value isKindOfClass:NSArray.class] ? (NSArray *)value : nil;
}

static std::string utf8String(NSString *value) {
    return value.length > 0 ? std::string(value.UTF8String ?: "") : std::string();
}

static bool appendVrm1Binds(
        std::vector<MorphBind> &target, NSArray *binds, NSUInteger nodeCount) {
    for (id value in binds) {
        NSDictionary *bind = dictionaryValue(value);
        NSNumber *node = numberValue(bind[@"node"]);
        NSNumber *index = numberValue(bind[@"index"]);
        if (!bind || !node || !index || node.integerValue < 0 || index.integerValue < 0 ||
                node.unsignedIntegerValue >= nodeCount) {
            continue;
        }
        NSNumber *weightNumber = numberValue(bind[@"weight"]);
        const float weight = std::clamp(weightNumber ? weightNumber.floatValue : 1.0f, 0.0f, 1.0f);
        target.push_back({
                static_cast<uint32_t>(node.unsignedIntegerValue),
                static_cast<uint32_t>(index.unsignedIntegerValue),
                weight});
    }
    return true;
}

static bool parseVrmDescriptor(
        NSMutableDictionary *root, VrmDescriptor &descriptor, NSString **errorMessage) {
    NSDictionary *extensions = dictionaryValue(root[@"extensions"]);
    NSMutableArray *nodes = [root[@"nodes"] isKindOfClass:NSMutableArray.class]
            ? (NSMutableArray *)root[@"nodes"]
            : nil;
    if (!extensions || !nodes || nodes.count == 0) {
        if (errorMessage) *errorMessage = @"VRM extension or scene nodes are missing";
        return false;
    }

    NSDictionary *vrm1 = dictionaryValue(extensions[@"VRMC_vrm"]);
    NSDictionary *vrm0 = dictionaryValue(extensions[@"VRM"]);
    if (vrm1) {
        NSDictionary *humanoid = dictionaryValue(vrm1[@"humanoid"]);
        NSDictionary *humanBones = dictionaryValue(humanoid[@"humanBones"]);
        [humanBones enumerateKeysAndObjectsUsingBlock:^(id rawName, id rawBone, BOOL *) {
            if (![rawName isKindOfClass:NSString.class]) return;
            NSDictionary *bone = dictionaryValue(rawBone);
            NSNumber *node = numberValue(bone[@"node"]);
            if (node && node.integerValue >= 0 && node.unsignedIntegerValue < nodes.count) {
                descriptor.bones[utf8String((NSString *)rawName)] = static_cast<uint32_t>(node.unsignedIntegerValue);
            }
        }];

        NSDictionary *expressionRoot = dictionaryValue(vrm1[@"expressions"]);
        for (NSString *groupName in @[@"preset", @"custom"]) {
            NSDictionary *group = dictionaryValue(expressionRoot[groupName]);
            [group enumerateKeysAndObjectsUsingBlock:^(id rawName, id rawExpression, BOOL *) {
                if (![rawName isKindOfClass:NSString.class]) return;
                NSDictionary *expression = dictionaryValue(rawExpression);
                NSArray *binds = arrayValue(expression[@"morphTargetBinds"]);
                if (numberValue(expression[@"isBinary"]).boolValue ||
                        arrayValue(expression[@"materialColorBinds"]).count > 0 ||
                        arrayValue(expression[@"textureTransformBinds"]).count > 0 ||
                        ![expression[@"overrideBlink"] ?: @"none" isEqual:@"none"] ||
                        ![expression[@"overrideLookAt"] ?: @"none" isEqual:@"none"] ||
                        ![expression[@"overrideMouth"] ?: @"none" isEqual:@"none"]) {
                    descriptor.requiresExpressionFallback = true;
                }
                if (!binds) return;
                auto &target = descriptor.expressions[normalizeExpressionName((NSString *)rawName)];
                appendVrm1Binds(target, binds, nodes.count);
            }];
        }
        descriptor.cameraZSign = 1.0;
    } else if (vrm0) {
        NSDictionary *humanoid = dictionaryValue(vrm0[@"humanoid"]);
        for (id rawBone in arrayValue(humanoid[@"humanBones"]) ?: @[]) {
            NSDictionary *bone = dictionaryValue(rawBone);
            NSString *name = [bone[@"bone"] isKindOfClass:NSString.class] ? bone[@"bone"] : nil;
            NSNumber *node = numberValue(bone[@"node"]);
            if (name.length > 0 && node && node.integerValue >= 0 && node.unsignedIntegerValue < nodes.count) {
                descriptor.bones[utf8String(name)] = static_cast<uint32_t>(node.unsignedIntegerValue);
            }
        }

        std::unordered_map<uint32_t, std::vector<uint32_t>> nodesByMesh;
        for (NSUInteger nodeIndex = 0; nodeIndex < nodes.count; nodeIndex++) {
            NSDictionary *node = dictionaryValue(nodes[nodeIndex]);
            NSNumber *mesh = numberValue(node[@"mesh"]);
            if (mesh && mesh.integerValue >= 0) {
                nodesByMesh[static_cast<uint32_t>(mesh.unsignedIntegerValue)].push_back(static_cast<uint32_t>(nodeIndex));
            }
        }
        NSDictionary *blendShapeMaster = dictionaryValue(vrm0[@"blendShapeMaster"]);
        for (id rawGroup in arrayValue(blendShapeMaster[@"blendShapeGroups"]) ?: @[]) {
            NSDictionary *group = dictionaryValue(rawGroup);
            NSString *preset = [group[@"presetName"] isKindOfClass:NSString.class] ? group[@"presetName"] : @"";
            NSString *customName = [group[@"name"] isKindOfClass:NSString.class] ? group[@"name"] : @"";
            std::string expressionName = normalizeExpressionName(preset);
            if (expressionName.empty() || expressionName == "unknown") {
                expressionName = normalizeExpressionName(customName);
            }
            if (expressionName.empty() || expressionName == "unknown") continue;
            if (numberValue(group[@"isBinary"]).boolValue || arrayValue(group[@"materialValues"]).count > 0) {
                descriptor.requiresExpressionFallback = true;
            }
            auto &target = descriptor.expressions[expressionName];
            for (id rawBind in arrayValue(group[@"binds"]) ?: @[]) {
                NSDictionary *bind = dictionaryValue(rawBind);
                NSNumber *mesh = numberValue(bind[@"mesh"]);
                NSNumber *index = numberValue(bind[@"index"]);
                if (!mesh || !index || mesh.integerValue < 0 || index.integerValue < 0) continue;
                NSNumber *weightNumber = numberValue(bind[@"weight"]);
                const float weight = std::clamp((weightNumber ? weightNumber.floatValue : 100.0f) / 100.0f, 0.0f, 1.0f);
                const auto found = nodesByMesh.find(static_cast<uint32_t>(mesh.unsignedIntegerValue));
                if (found == nodesByMesh.end()) continue;
                for (uint32_t nodeIndex : found->second) {
                    target.push_back({nodeIndex, static_cast<uint32_t>(index.unsignedIntegerValue), weight});
                }
            }
        }
        descriptor.cameraZSign = -1.0;
    } else {
        if (errorMessage) *errorMessage = @"VRM 0.x or VRM 1.0 extension is required";
        return false;
    }

    for (const auto &entry : descriptor.bones) descriptor.referencedNodes.insert(entry.second);
    for (const auto &entry : descriptor.expressions) {
        for (const MorphBind &bind : entry.second) descriptor.referencedNodes.insert(bind.nodeIndex);
    }

    NSArray *extensionsUsed = arrayValue(root[@"extensionsUsed"]);
    descriptor.requiresMtoonFallback = [extensionsUsed containsObject:@"VRMC_materials_mtoon"] ||
            arrayValue(vrm0[@"materialProperties"]).count > 0;
    descriptor.materials = mtoon::parse(root);
    return true;
}

static bool prepareModel(NSData *source, PreparedModel &prepared, NSString **errorMessage) {
    if (source.length < kGlbHeaderBytes || source.length > kMaximumModelBytes) {
        if (errorMessage) *errorMessage = @"VRM model size is outside the mobile render limit";
        return false;
    }
    const uint8_t *bytes = static_cast<const uint8_t *>(source.bytes);
    const uint32_t declaredLength = mtoon::readGlbWord(bytes + 8);
    const uint32_t jsonLength = mtoon::readGlbWord(bytes + 12);
    if (mtoon::readGlbWord(bytes) != kGlbMagic || mtoon::readGlbWord(bytes + 4) != kGlbVersion ||
            mtoon::readGlbWord(bytes + 16) != kJsonChunkType || declaredLength > source.length ||
            declaredLength < kGlbHeaderBytes || jsonLength == 0 || jsonLength > kMaximumJsonBytes ||
            static_cast<uint64_t>(kGlbHeaderBytes) + jsonLength > declaredLength) {
        if (errorMessage) *errorMessage = @"VRM model is not a valid GLB 2.0 file";
        return false;
    }

    NSUInteger trimmedJsonLength = jsonLength;
    const uint8_t *jsonBytes = bytes + kGlbHeaderBytes;
    while (trimmedJsonLength > 0) {
        const uint8_t value = jsonBytes[trimmedJsonLength - 1];
        if (value != 0 && value != ' ' && value != '\n' && value != '\r' && value != '\t') break;
        --trimmedJsonLength;
    }
    NSData *jsonData = [NSData dataWithBytes:jsonBytes length:trimmedJsonLength];
    NSError *jsonError = nil;
    NSMutableDictionary *root = [NSJSONSerialization JSONObjectWithData:jsonData
                                                                 options:NSJSONReadingMutableContainers
                                                                   error:&jsonError];
    if (![root isKindOfClass:NSMutableDictionary.class]) {
        if (errorMessage) *errorMessage = @"VRM GLB JSON is invalid";
        return false;
    }
    if (!parseVrmDescriptor(root, prepared.descriptor, errorMessage)) return false;

    NSMutableArray *nodes = root[@"nodes"];
    std::unordered_set<std::string> existingNames;
    for (id rawNode in nodes) {
        NSDictionary *node = dictionaryValue(rawNode);
        NSString *name = [node[@"name"] isKindOfClass:NSString.class] ? node[@"name"] : nil;
        if (name.length > 0) existingNames.insert(utf8String(name));
    }
    uint32_t namespaceIndex = 0;
    std::string prefix;
    do {
        prefix = "__mobile_live_vrm_" + std::to_string(namespaceIndex++) + "_";
    } while ([&] {
        for (uint32_t nodeIndex : prepared.descriptor.referencedNodes) {
            if (existingNames.count(prefix + std::to_string(nodeIndex)) > 0) return true;
        }
        return false;
    }());

    for (uint32_t nodeIndex : prepared.descriptor.referencedNodes) {
        if (nodeIndex >= nodes.count || ![nodes[nodeIndex] isKindOfClass:NSMutableDictionary.class]) {
            if (errorMessage) *errorMessage = @"VRM extension references an invalid scene node";
            return false;
        }
        const std::string lookupName = prefix + std::to_string(nodeIndex);
        ((NSMutableDictionary *)nodes[nodeIndex])[@"name"] = [NSString stringWithUTF8String:lookupName.c_str()];
        prepared.lookupNames[nodeIndex] = lookupName;
    }

    prepared.materialLookupNames = mtoon::assignLabels(root, prepared.descriptor.materials);
    prepared.gltf = mtoon::sourceForCustomSwap(root, prepared.materialLookupNames);
    prepared.renderGltf = root;
    if (prepared.lookupNames.empty() && prepared.materialLookupNames.empty()) {
        prepared.data = source;
        return true;
    }
    NSData *serializedJson = [NSJSONSerialization dataWithJSONObject:root options:0 error:&jsonError];
    prepared.data = mtoon::replaceGlbJson(source, serializedJson);
    if (!prepared.data && errorMessage) *errorMessage = @"Prepared VRM model exceeds the mobile render limit or has invalid chunks";
    return prepared.data != nil;
}

static bool parsePose(NSString *poseJSON, VrmPose &pose, NSString **errorMessage) {
    NSString *trimmed = [poseJSON stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (trimmed.length == 0) return true;
    NSData *data = [trimmed dataUsingEncoding:NSUTF8StringEncoding];
    if (!data || data.length > kMaximumPoseBytes) {
        if (errorMessage) *errorMessage = @"VRM pose payload exceeds the mobile render limit";
        return false;
    }
    NSDictionary *root = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![root isKindOfClass:NSDictionary.class] ||
            (numberValue(root[@"schemaVersion"]) && [numberValue(root[@"schemaVersion"]) integerValue] != 1) ||
            (root[@"rotationUnit"] && ![root[@"rotationUnit"] isEqual:@"degrees"]) ||
            (root[@"rotationOrder"] && ![root[@"rotationOrder"] isEqual:@"XYZ"]) ||
            (root[@"rootOffsetUnit"] && ![root[@"rootOffsetUnit"] isEqual:@"model-height"])) {
        if (errorMessage) *errorMessage = @"VRM pose payload uses an unsupported schema";
        return false;
    }
    for (id rawRotation in arrayValue(root[@"humanoidRotations"]) ?: @[]) {
        NSDictionary *rotation = dictionaryValue(rawRotation);
        NSString *bone = [rotation[@"bone"] isKindOfClass:NSString.class] ? rotation[@"bone"] : nil;
        if (bone.length == 0) continue;
        pose.rotations[utf8String(bone)] = {
                std::clamp(numberValue(rotation[@"x"]).floatValue, -180.0f, 180.0f),
                std::clamp(numberValue(rotation[@"y"]).floatValue, -180.0f, 180.0f),
                std::clamp(numberValue(rotation[@"z"]).floatValue, -180.0f, 180.0f)};
    }
    NSDictionary *expressions = dictionaryValue(root[@"expressions"]);
    [expressions enumerateKeysAndObjectsUsingBlock:^(id rawName, id rawWeight, BOOL *) {
        if (![rawName isKindOfClass:NSString.class]) return;
        if (const auto weight = expressionWeightValue(rawWeight)) {
            pose.expressions[normalizeExpressionName((NSString *)rawName)] = *weight;
        }
    }];
    NSDictionary *rootOffset = dictionaryValue(root[@"rootOffset"]);
    pose.rootX = std::clamp(numberValue(rootOffset[@"x"]).floatValue, -0.25f, 0.25f);
    pose.rootY = std::clamp(numberValue(rootOffset[@"y"]).floatValue, -0.25f, 0.25f);
    pose.rootZ = std::clamp(numberValue(rootOffset[@"z"]).floatValue, -0.25f, 0.25f);
    return true;
}

static mat4f rotationMatrix(const PoseRotation &rotation) {
    const float x = rotation.x * kPi / 180.0f;
    const float y = rotation.y * kPi / 180.0f;
    const float z = rotation.z * kPi / 180.0f;
    return mat4f::rotation(z, float3{0, 0, 1}) *
            mat4f::rotation(y, float3{0, 1, 0}) *
            mat4f::rotation(x, float3{1, 0, 0});
}

static CGImageRef createImage(const std::vector<uint8_t> &pixels) {
    if (pixels.size() != static_cast<size_t>(kRenderWidth) * kRenderHeight * 4) return nullptr;
    const size_t rowBytes = static_cast<size_t>(kRenderWidth) * 4;
    NSMutableData *flipped = [NSMutableData dataWithLength:pixels.size()];
    uint8_t *destination = static_cast<uint8_t *>(flipped.mutableBytes);
    for (uint32_t row = 0; row < kRenderHeight; ++row) {
        memcpy(destination + static_cast<size_t>(row) * rowBytes,
                pixels.data() + static_cast<size_t>(kRenderHeight - row - 1) * rowBytes,
                rowBytes);
    }
    CGDataProviderRef provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)flipped);
    CGColorSpaceRef colorSpace = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGImageRef image = CGImageCreate(
            kRenderWidth,
            kRenderHeight,
            8,
            32,
            rowBytes,
            colorSpace,
            static_cast<CGBitmapInfo>(
                    static_cast<uint32_t>(kCGBitmapByteOrder32Big) |
                    static_cast<uint32_t>(kCGImageAlphaLast)),
            provider,
            nullptr,
            false,
            kCGRenderingIntentDefault);
    CGColorSpaceRelease(colorSpace);
    CGDataProviderRelease(provider);
    return image;
}

class FilamentVrmMaterialWriter : public mtoon::Writer {
public:
    explicit FilamentVrmMaterialWriter(
            filament::MaterialInstance *instance, mtoon::WriterMode mode = mtoon::WriterMode::Ubershader)
        : _instance(instance), _mode(mode) {}

    mtoon::WriterMode mode() const override { return _mode; }
    std::string label() const override { return _instance->getName(); }
    bool unlit() const override { return _instance->getMaterial()->getShading() == filament::Shading::UNLIT; }
    bool masked() const override { return _instance->getMaterial()->getBlendingMode() == filament::BlendingMode::MASKED; }
    bool hasParameter(const char *name) const override { return _instance->getMaterial()->hasParameter(name); }

    void setMatrix(const char *name, const mtoon::Matrix &values) override {
        _instance->setParameter(name, filament::math::mat3f{
            filament::math::float3{values[0], values[1], values[2]},
            filament::math::float3{values[3], values[4], values[5]},
            filament::math::float3{values[6], values[7], values[8]}
        });
    }
    void setScalar(const char *name, float value) override { _instance->setParameter(name, value); }
    void setColor(const mtoon::Parameter &value) override {
        _instance->setParameter("baseColorFactor", filament::math::float4{value[0], value[1], value[2], value[3]});
    }
    void setEmission(const mtoon::Parameter &value) override {
        _instance->setParameter("emissiveFactor", float3{value[0], value[1], value[2]});
    }
    void setVector(const char *name, const mtoon::Parameter &value, size_t count) override {
        if (count == 4) {
            _instance->setParameter(name, filament::math::float4{value[0], value[1], value[2], value[3]});
        } else {
            _instance->setParameter(name, float3{value[0], value[1], value[2]});
        }
    }
    void setMaskThreshold(float value) override { _instance->setMaskThreshold(value); }

private:
    filament::MaterialInstance *_instance;
    mtoon::WriterMode _mode;
};

struct CustomMtoonBinding {
    RenderableManager::Instance renderable;
    size_t primitive = 0;
    filament::MaterialInstance *original = nullptr;
    filament::MaterialInstance *replacement = nullptr;
    bool outline = false;
    bool outlineSurface = false;
    bool fade = false;
};

// Per-model resources owned by the optional custom MToon swap (the asset owns the originals).
struct CustomMtoonSwap {
    std::map<NSUInteger, filament::MaterialInstance *> instances;
    std::map<NSUInteger, filament::MaterialInstance *> outlineInstances;
    std::map<NSUInteger, mtoon::CustomMaterial> materials;
    std::unordered_set<std::string> labels;
    std::vector<filament::Texture *> textures;
    std::vector<CustomMtoonBinding> bindings;
};

static filament::TextureSampler::WrapMode filamentWrap(mtoon::Wrap wrap) {
    switch (wrap) {
        case mtoon::Wrap::ClampToEdge: return filament::TextureSampler::WrapMode::CLAMP_TO_EDGE;
        case mtoon::Wrap::MirroredRepeat: return filament::TextureSampler::WrapMode::MIRRORED_REPEAT;
        case mtoon::Wrap::Repeat: break;
    }
    return filament::TextureSampler::WrapMode::REPEAT;
}

static filament::TextureSampler filamentSampler(const mtoon::Sampler &sampler) {
    // mtoon::MinFilter / MagFilter enumerators share Filament's ordinal values.
    return filament::TextureSampler(
            static_cast<filament::TextureSampler::MinFilter>(sampler.minFilter),
            static_cast<filament::TextureSampler::MagFilter>(sampler.magFilter),
            filamentWrap(sampler.wrapS),
            filamentWrap(sampler.wrapT),
            filament::TextureSampler::WrapMode::REPEAT);
}

// The CGImageSource borrows the plan's bytes; callers release it before the plan goes away.
static CGImageSourceRef createImageSource(const mtoon::ImageBytes &image) {
    NSData *bytes = [NSData dataWithBytesNoCopy:const_cast<uint8_t *>(image.bytes())
                                         length:image.length
                                   freeWhenDone:NO];
    NSString *hint = image.mimeType == "image/png" ? @"public.png" : @"public.jpeg";
    CGImageSourceRef source = CGImageSourceCreateWithData(
            (__bridge CFDataRef)bytes,
            (__bridge CFDictionaryRef)@{(__bridge NSString *)kCGImageSourceTypeIdentifierHint: hint});
    if (source && (!CGImageSourceGetType(source) ||
            ![(__bridge NSString *)CGImageSourceGetType(source) isEqualToString:hint])) {
        CFRelease(source);
        return nullptr;
    }
    return source;
}

// Reads pixel bounds from the container header only (no full decode).
static bool imageBounds(const mtoon::ImageBytes &image, uint32_t &width, uint32_t &height) {
    CGImageSourceRef source = createImageSource(image);
    if (!source) return false;
    NSDictionary *properties = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(
            source, 0, (__bridge CFDictionaryRef)@{(__bridge NSString *)kCGImageSourceShouldCache: @NO}));
    CFRelease(source);
    NSNumber *pixelWidth = numberValue(properties[(__bridge NSString *)kCGImagePropertyPixelWidth]);
    NSNumber *pixelHeight = numberValue(properties[(__bridge NSString *)kCGImagePropertyPixelHeight]);
    if (!pixelWidth || !pixelHeight || pixelWidth.longLongValue <= 0 || pixelHeight.longLongValue <= 0 ||
            pixelWidth.longLongValue > UINT16_MAX || pixelHeight.longLongValue > UINT16_MAX) {
        return false;
    }
    width = static_cast<uint32_t>(pixelWidth.unsignedIntValue);
    height = static_cast<uint32_t>(pixelHeight.unsignedIntValue);
    return true;
}

// Decodes to straight (non-premultiplied) RGBA8, top row first, matching glTF/Android upload layout.
// 8-bit RGBA/RGBX images with unassociated alpha (the usual PNG/JPEG decode) are copied verbatim.
// Anything else is rasterized through CGBitmapContext, which only supports premultiplied 8-bit RGBA,
// and then un-premultiplied: exact for opaque texels, rounding-limited for translucent ones.
static bool decodeStraightRgba(const mtoon::ImageBytes &image, uint32_t width, uint32_t height, uint8_t *pixels) {
    CGImageSourceRef source = createImageSource(image);
    if (!source) return false;
    CGImageRef decoded = CGImageSourceCreateImageAtIndex(
            source, 0, (__bridge CFDictionaryRef)@{(__bridge NSString *)kCGImageSourceShouldCacheImmediately: @YES});
    CFRelease(source);
    if (!decoded) return false;
    const size_t rowBytes = static_cast<size_t>(width) * 4;
    bool ok = CGImageGetWidth(decoded) == width && CGImageGetHeight(decoded) == height;
    CGColorSpaceRef space = CGImageGetColorSpace(decoded);
    const bool rgb = space && CGColorSpaceGetModel(space) == kCGColorSpaceModelRGB;
    const CGBitmapInfo info = CGImageGetBitmapInfo(decoded);
    const uint32_t byteOrder = static_cast<uint32_t>(info) & static_cast<uint32_t>(kCGBitmapByteOrderMask);
    const CGImageAlphaInfo alpha = CGImageGetAlphaInfo(decoded);
    const bool straight = alpha == kCGImageAlphaLast || alpha == kCGImageAlphaNoneSkipLast;
    if (ok && rgb && straight && CGImageGetBitsPerComponent(decoded) == 8 && CGImageGetBitsPerPixel(decoded) == 32 &&
            !(static_cast<uint32_t>(info) & static_cast<uint32_t>(kCGBitmapFloatComponents)) &&
            (byteOrder == static_cast<uint32_t>(kCGBitmapByteOrderDefault) ||
             byteOrder == static_cast<uint32_t>(kCGBitmapByteOrder32Big))) {
        CFDataRef data = CGDataProviderCopyData(CGImageGetDataProvider(decoded));
        const size_t sourceRowBytes = CGImageGetBytesPerRow(decoded);
        ok = data && sourceRowBytes >= rowBytes &&
                static_cast<size_t>(CFDataGetLength(data)) >= sourceRowBytes * (height - 1) + rowBytes;
        if (ok) {
            const uint8_t *bytes = CFDataGetBytePtr(data);
            for (uint32_t row = 0; row < height; ++row) {
                memcpy(pixels + row * rowBytes, bytes + row * sourceRowBytes, rowBytes);
            }
            if (alpha == kCGImageAlphaNoneSkipLast) {
                for (size_t index = 3; index < rowBytes * height; index += 4) pixels[index] = 255;
            }
        }
        if (data) CFRelease(data);
        CGImageRelease(decoded);
        return ok;
    }
    if (ok) {
        CGColorSpaceRef target = rgb ? CGColorSpaceRetain(space) : CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        CGContextRef context = CGBitmapContextCreate(
                pixels, width, height, 8, rowBytes, target,
                static_cast<uint32_t>(kCGImageAlphaPremultipliedLast) | static_cast<uint32_t>(kCGBitmapByteOrder32Big));
        CGColorSpaceRelease(target);
        ok = context != nullptr;
        if (context) {
            CGContextSetBlendMode(context, kCGBlendModeCopy);
            CGContextDrawImage(context, CGRectMake(0, 0, width, height), decoded);
            CGContextRelease(context);
            for (size_t index = 0; index < rowBytes * height; index += 4) {
                const uint32_t a = pixels[index + 3];
                if (a == 0 || a == 255) continue;
                for (size_t channel = 0; channel < 3; ++channel) {
                    pixels[index + channel] = static_cast<uint8_t>(
                            std::min<uint32_t>(255, (pixels[index + channel] * 255u + a / 2) / a));
                }
            }
        }
    }
    CGImageRelease(decoded);
    return ok;
}

// Only the worker touches SwapChains. A result (including a Fade pin) shares
// the storage, never the Engine, and can be released on any consumer queue.
struct AvatarStorage {
    CVPixelBufferRef buffer = nullptr;
    std::atomic<bool> valid{true};
    ~AvatarStorage() { if (buffer) CVPixelBufferRelease(buffer); }
};
using AvatarLease = std::shared_ptr<AvatarStorage>;

static bool beginFrameWithRetry(Engine &engine, Renderer &renderer, SwapChain *chain) {
    for (int attempt = 0; attempt < 3; ++attempt) {
        if (renderer.beginFrame(chain)) return true;
        engine.flushAndWait();
    }
    return false;
}

class AvatarTargets {
    struct Slot {
        AvatarLease storage;
        SwapChain *chain = nullptr;
    };
    struct Proof { uint32_t visible, clearCorners; };
    Engine &engine;
    std::array<Slot, 3> slots{};
    CVMetalTextureCacheRef cache = nullptr;
    id<MTLCommandQueue> queue = nil;
    id<MTLComputePipelineState> pipeline = nil;
    id<MTLBuffer> result = nil;

    bool prove(CVPixelBufferRef buffer) {
        CVMetalTextureRef view = nullptr;
        if (CVMetalTextureCacheCreateTextureFromImage(nullptr, cache, buffer, nullptr,
                MTLPixelFormatBGRA8Unorm, kRenderWidth, kRenderHeight, 0, &view) != kCVReturnSuccess || !view)
            return false;
        id<MTLTexture> texture = CVMetalTextureGetTexture(view);
        id<MTLCommandBuffer> command = [queue commandBuffer];
        id<MTLComputeCommandEncoder> encoder = [command computeCommandEncoder];
        auto *proof = static_cast<Proof *>(result.contents);
        *proof = {};
        if (texture && encoder) {
            [encoder setComputePipelineState:pipeline];
            [encoder setTexture:texture atIndex:0];
            [encoder setBuffer:result offset:0 atIndex:0];
            [encoder dispatchThreadgroups:MTLSizeMake(1, 1, 1)
                    threadsPerThreadgroup:MTLSizeMake(256, 1, 1)];
            [encoder endEncoding];
            [command commit];
            [command waitUntilCompleted];
        }
        CFRelease(view);
        CVMetalTextureCacheFlush(cache, 0);
        return command.status == MTLCommandBufferStatusCompleted &&
                proof->visible >= 16 && proof->clearCorners == 4;
    }

public:
    explicit AvatarTargets(Engine &engine) : engine(engine) {}
    ~AvatarTargets() {
        for (auto &slot : slots) {
            if (slot.storage) slot.storage->valid = false;
            if (slot.chain) engine.destroy(slot.chain);
        }
        if (cache) CFRelease(cache);
    }

    bool initialize() {
        id<MTLDevice> device = MTLCreateSystemDefaultDevice();
        queue = [device newCommandQueue];
        if (!queue || CVMetalTextureCacheCreate(nullptr, nullptr, device, nullptr, &cache) != kCVReturnSuccess)
            return false;
        NSString *source = @R"metal(
            #include <metal_stdlib>
            using namespace metal;
            kernel void alphaProof(texture2d<float, access::read> image [[texture(0)]],
                                   device atomic_uint *proof [[buffer(0)]],
                                   uint lane [[thread_index_in_threadgroup]]) {
                uint w = image.get_width(), h = image.get_height();
                uint visible = 0;
                for (uint i = lane * 16; i < w * h; i += 256 * 16) {
                    uint alpha = uint(round(image.read(uint2(i % w, i / w)).a * 255.0f));
                    visible += (alpha > 8);
                }
                atomic_fetch_add_explicit(&proof[0], visible, memory_order_relaxed);
                if (lane < 4) {
                    uint2 corner = uint2((lane & 1) ? w - 1 : 0, (lane & 2) ? h - 1 : 0);
                    if (round(image.read(corner).a * 255.0f) < 32)
                        atomic_fetch_add_explicit(&proof[1], 1u, memory_order_relaxed);
                }
            }
        )metal";
        id<MTLLibrary> library = [device newLibraryWithSource:source options:nil error:nil];
        id<MTLFunction> kernel = [library newFunctionWithName:@"alphaProof"];
        if (!kernel) return false;
        pipeline = [device newComputePipelineStateWithFunction:kernel error:nil];
        result = [device newBufferWithLength:sizeof(Proof) options:MTLResourceStorageModeShared];
        if (pipeline.maxTotalThreadsPerThreadgroup < 256 || !result.contents) return false;

        NSDictionary *attributes = @{
            (id)kCVPixelBufferWidthKey: @(kRenderWidth),
            (id)kCVPixelBufferHeightKey: @(kRenderHeight),
            (id)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_32BGRA),
            (id)kCVPixelBufferMetalCompatibilityKey: @YES,
            (id)kCVPixelBufferIOSurfacePropertiesKey: @{}
        };
        CVPixelBufferPoolRef pool = nullptr;
        if (CVPixelBufferPoolCreate(nullptr, nullptr, (__bridge CFDictionaryRef)attributes, &pool)
                != kCVReturnSuccess) return false;
        NSDictionary *limit = @{ (id)kCVPixelBufferPoolAllocationThresholdKey: @(slots.size()) };
        for (auto &slot : slots) {
            slot.storage = std::make_shared<AvatarStorage>();
            if (CVPixelBufferPoolCreatePixelBufferWithAuxAttributes(nullptr, pool,
                    (__bridge CFDictionaryRef)limit, &slot.storage->buffer) != kCVReturnSuccess) break;
            slot.chain = engine.createSwapChain((void *)slot.storage->buffer,
                    SwapChain::CONFIG_APPLE_CVPIXELBUFFER | SwapChain::CONFIG_TRANSPARENT);
            if (!slot.chain) break;
        }
        CVPixelBufferPoolRelease(pool);
        return slots.back().chain != nullptr;
    }

    AvatarLease render(Renderer &renderer, View *view, bool &timedOut) {
        timedOut = false;
        for (auto &slot : slots) {
            if (slot.storage.use_count() != 1) continue;
            if (!beginFrameWithRetry(engine, renderer, slot.chain)) return {};
            renderer.render(view);
            renderer.endFrame();
            timedOut = !engine.flushAndWait(250'000'000);
            if (timedOut || !prove(slot.storage->buffer)) return {};
            return slot.storage;
        }
        return {};
    }
};

class FilamentSession {
public:
    explicit FilamentSession(mtoon::CandidateFault candidateFault = {}) : _candidateFault(candidateFault) {
        _entityManager = &EntityManager::get();
        _engine = Engine::create(Engine::Backend::METAL);
        if (!_engine) return;
        _renderer = _engine->createRenderer();
        _scene = _engine->createScene();
        _cameraEntity = _entityManager->create();
        _camera = _engine->createCamera(_cameraEntity);
        _view = _engine->createView();
        _swapChain = _engine->createSwapChain(
                kRenderWidth,
                kRenderHeight,
                SwapChain::CONFIG_TRANSPARENT | SwapChain::CONFIG_READABLE);
        if (!_renderer || !_scene || !_camera || !_view || !_swapChain) return;

        _camera->setExposure(16.0f, 1.0f / 125.0f, 100.0f);
        _view->setScene(_scene);
        _view->setCamera(_camera);
        _view->setViewport({0, 0, kRenderWidth, kRenderHeight});
        _view->setBlendMode(View::BlendMode::TRANSLUCENT);
        _view->setPostProcessingEnabled(false);
        Renderer::ClearOptions clearOptions;
        clearOptions.clearColor = {0.0, 0.0, 0.0, 0.0};
        clearOptions.clear = true;
        clearOptions.discard = true;
        _renderer->setClearOptions(clearOptions);

        _materialProvider = filament::gltfio::createUbershaderProvider(
                _engine, UBERARCHIVE_DEFAULT_DATA, UBERARCHIVE_DEFAULT_SIZE);
        _nameManager = new NameComponentManager(*_entityManager);
        AssetConfiguration assetConfig{};
        assetConfig.engine = _engine;
        assetConfig.materials = _materialProvider;
        assetConfig.names = _nameManager;
        assetConfig.entities = _entityManager;
        _assetLoader = AssetLoader::create(assetConfig);
        ResourceConfiguration resourceConfig{};
        resourceConfig.engine = _engine;
        resourceConfig.gltfPath = nullptr;
        resourceConfig.normalizeSkinningWeights = true;
        _resourceLoader = new ResourceLoader(resourceConfig);
        _stbDecoder = filament::gltfio::createStbProvider(_engine);
        if (_resourceLoader && _stbDecoder) {
            _resourceLoader->addTextureProvider("image/png", _stbDecoder);
            _resourceLoader->addTextureProvider("image/jpeg", _stbDecoder);
        }
        addDirectionalLight(75000.0f, {-0.35f, -0.85f, -0.45f});
        addDirectionalLight(28000.0f, {0.55f, -0.35f, 0.35f});
    }

    ~FilamentSession() {
        disableGpuDirect();
        destroyModel();
        if (!_engine) return;
        destroyCustomMaterials();
        _engine->flushAndWait();
        if (_resourceLoader) delete _resourceLoader;
        if (_assetLoader) AssetLoader::destroy(&_assetLoader);
        if (_nameManager) delete _nameManager;
        if (_stbDecoder) delete _stbDecoder;
        if (_materialProvider) {
            _materialProvider->destroyMaterials();
            delete _materialProvider;
        }
        for (Entity light : _lights) {
            _engine->destroy(light);
            _entityManager->destroy(light);
        }
        if (_swapChain) _engine->destroy(_swapChain);
        if (_view) _engine->destroy(_view);
        if (_camera) _engine->destroyCameraComponent(_cameraEntity);
        if (_cameraEntity) _entityManager->destroy(_cameraEntity);
        if (_scene) _engine->destroy(_scene);
        if (_renderer) _engine->destroy(_renderer);
        Engine::destroy(&_engine);
    }

    bool ready() const {
        return _engine && _renderer && _scene && _camera && _view && _swapChain &&
                _materialProvider && _assetLoader && _resourceLoader && _stbDecoder;
    }

    void disableGpuDirect() { _targets.reset(); }

    CGImageRef render(
            BOOL &gpuDirectEnabled, AvatarLease &lease,
            NSURL *modelURL,
            NSString *poseJSON,
            NSInteger &appliedBoneCount,
            NSInteger &appliedExpressionCount,
            bool &productionCompatible,
            NSInteger &visibleAlphaSamples,
            bool &transparentCorners,
            NSString **errorMessage,
            BroadcastVrmRendererErrorCode &errorCode) {
        errorCode = BroadcastVrmRendererErrorSessionFailure;
        if (!ready()) {
            if (errorMessage) *errorMessage = @"Filament Metal renderer could not be initialized";
            errorCode = BroadcastVrmRendererErrorSessionFailure;
            return nullptr;
        }
        const std::string modelKey = utf8String(modelURL.path);
        if (!_asset || _loadedModelKey != modelKey) {
            if (!loadModel(modelURL, errorMessage)) {
                errorCode = BroadcastVrmRendererErrorSessionFailure;
                return nullptr;
            }
        }
        VrmPose pose;
        if (!parsePose(poseJSON, pose, errorMessage)) {
            errorCode = BroadcastVrmRendererErrorTransientFrame;
            return nullptr;
        }
        applyPose(pose, appliedBoneCount, appliedExpressionCount);
        productionCompatible = !_descriptor.requiresMtoonFallback && !_descriptor.requiresExpressionFallback;
        if (gpuDirectEnabled) {
            bool initialized = _targets != nullptr;
            if (!initialized) {
                _targets = std::make_unique<AvatarTargets>(*_engine);
                initialized = _targets->initialize();
            }
            bool timedOut = false;
            if (initialized) lease = _targets->render(*_renderer, _view, timedOut);
            if (lease) {
                visibleAlphaSamples = 16; // Same saturation as the CPU probe.
                transparentCorners = true;
                return nullptr;
            }
            // A busy slot or unproven pose must leave outgoing Fade leases intact.
            if (!initialized || timedOut) {
                gpuDirectEnabled = NO;
                disableGpuDirect();
            }
        }
        CGImageRef image = renderImage(errorMessage, errorCode, visibleAlphaSamples, transparentCorners);
        if (!image && errorCode != BroadcastVrmRendererErrorTransientFrame) destroyModel();
        return image;
    }

private:
    void addDirectionalLight(float intensity, float3 direction) {
        if (!_engine || !_scene) return;
        Entity light = _entityManager->create();
        LightManager::Builder(LightManager::Type::DIRECTIONAL)
                .color({1.0f, 1.0f, 1.0f})
                .intensity(intensity)
                .direction(direction)
                .castShadows(false)
                .build(*_engine, light);
        _scene->addEntity(light);
        _lights.push_back(light);
    }

    bool loadModel(NSURL *modelURL, NSString **errorMessage) {
        destroyModel();
        NSNumber *fileSize = nil;
        [modelURL getResourceValue:&fileSize forKey:NSURLFileSizeKey error:nil];
        if (!fileSize || fileSize.unsignedLongLongValue == 0 || fileSize.unsignedLongLongValue > kMaximumModelBytes) {
            if (errorMessage) *errorMessage = @"VRM model file is missing or exceeds the mobile render limit";
            return false;
        }
        NSData *source = [NSData dataWithContentsOfURL:modelURL options:NSDataReadingMappedIfSafe error:nil];
        PreparedModel prepared;
        if (!source || !prepareModel(source, prepared, errorMessage)) return false;
        auto plan = mtoon::planCustomSwap(prepared.gltf, prepared.descriptor.materials,
            prepared.materialLookupNames, mtoon::locateGlbBin(prepared.data));
        const bool hasOutline = std::any_of(plan.eligible.begin(), plan.eligible.end(),
            [](const auto &entry) { return entry.second.outline.has_value(); });
        return mtoon::loadWithOutlineFallback(hasOutline, [&] {
            const auto augmentation = mtoon::augmentOutline(prepared.renderGltf, plan);
            if (augmentation.meshes.empty()) return false;
            _candidateFault.check(mtoon::CandidateStep::Serialize);
            NSData *json = [NSJSONSerialization dataWithJSONObject:augmentation.root options:0 error:nil];
            NSData *data = mtoon::replaceGlbJson(prepared.data, json);
            if (!data) return false;
            return loadPreparedAsset(prepared, data, augmentation.plan, &augmentation, modelURL, errorMessage);
        }, [&] {
            for (auto it = plan.eligible.begin(); it != plan.eligible.end();) {
                if (it->second.outline) it = plan.eligible.erase(it);
                else ++it;
            }
            if (errorMessage) *errorMessage = nil;
            return loadPreparedAsset(prepared, prepared.data, plan, nullptr, modelURL, errorMessage);
        });
    }

    bool loadPreparedAsset(PreparedModel &prepared, NSData *data, const mtoon::SwapPlan &plan,
                           const mtoon::AugmentedOutline *augmentation, NSURL *modelURL, NSString **errorMessage) {
        using Step = mtoon::CandidateStep;
        const mtoon::CandidateFault fault = augmentation ? _candidateFault : mtoon::CandidateFault{};
        FilamentAsset *nextAsset = nullptr;
        std::unique_ptr<CustomMtoonSwap> nextSwap;
        std::unique_ptr<mtoon::Runtime> nextRuntime;
        bool sceneTouched = false;
        mtoon::CandidateCleanup cleanup(
            [&] { nextRuntime.reset(); },
            [&] {
                if (!nextAsset) return;
                if (sceneTouched) removeAssetFromScene(nextAsset);
                _assetLoader->destroyAsset(nextAsset);
                _resourceLoader->evictResourceData();
            },
            [&] { if (nextSwap) destroyCustomResources(*nextSwap); });
        try {
            fault.check(Step::CreateAsset);
            nextAsset = _assetLoader->createAsset(static_cast<const uint8_t *>(data.bytes), static_cast<uint32_t>(data.length));
            if (!nextAsset) {
                if (errorMessage) *errorMessage = @"Filament could not create the VRM asset";
                return false;
            }
            fault.check(Step::LoadResources);
            if (!hasEmbeddedResources(nextAsset) || !_resourceLoader->loadResources(nextAsset)) {
                if (errorMessage) *errorMessage = @"VRM model must embed all buffers and supported textures";
                return false;
            }
            _resourceLoader->evictResourceData();

            std::unordered_map<uint32_t, Entity> entities;
            for (const auto &entry : prepared.lookupNames) {
                Entity entity;
                const size_t count = nextAsset->getEntitiesByName(entry.second.c_str(), &entity, 1);
                if (count != 1 || !entity) {
                    if (errorMessage) *errorMessage = @"VRM rig node could not be mapped to a unique scene entity";
                    return false;
                }
                entities.emplace(entry.first, entity);
            }

            if (!prepared.materialLookupNames.empty() && nextAsset->getInstance()) {
                auto *instance = nextAsset->getInstance();
                auto *originals = instance->getMaterialInstances();
                const size_t count = instance->getMaterialInstanceCount();
                nextSwap = stageCustomMtoon(plan, nextAsset, augmentation, fault);
                if (augmentation && !nextSwap) return false;
                if (nextSwap) {
                    try {
                        fault.check(Step::CreateExpressions);
                        std::vector<std::unique_ptr<mtoon::Writer>> writers;
                        for (size_t i = 0; i < count; ++i) {
                            if (originals[i] && nextSwap->labels.count(originals[i]->getName()) == 0) {
                                writers.push_back(std::make_unique<FilamentVrmMaterialWriter>(originals[i]));
                            }
                        }
                        for (const auto *instances : {&nextSwap->instances, &nextSwap->outlineInstances}) {
                            for (const auto &entry : *instances) {
                                writers.push_back(std::make_unique<FilamentVrmMaterialWriter>(
                                    entry.second, mtoon::WriterMode::CustomMtoon));
                            }
                        }
                        nextRuntime = std::make_unique<mtoon::Runtime>(
                            prepared.descriptor.materials, prepared.materialLookupNames, std::move(writers),
                            nextSwap->materials);
                        commitCustomMtoon(*nextSwap, fault);
                    } catch (...) {
                        if (augmentation) throw;
                        nextRuntime.reset();
                        // Keep resources attached to the asset if any ordinary binding cannot be restored.
                        if (rollbackCustomMtoon(*nextSwap)) nextSwap.reset();
                    }
                }
                if (!nextRuntime) {
                    std::vector<std::unique_ptr<mtoon::Writer>> writers;
                    writers.reserve(count);
                    for (size_t i = 0; i < count; ++i) {
                        if (originals[i]) writers.push_back(std::make_unique<FilamentVrmMaterialWriter>(originals[i]));
                    }
                    nextRuntime = std::make_unique<mtoon::Runtime>(
                        prepared.descriptor.materials, prepared.materialLookupNames, std::move(writers));
                }
            } else if (augmentation) {
                return false;
            }

            std::unordered_map<uint32_t, mat4f> restTransforms;
            TransformManager &transforms = _engine->getTransformManager();
            for (const auto &entry : entities) {
                const auto instance = transforms.getInstance(entry.second);
                if (instance) restTransforms.emplace(entry.first, transforms.getTransform(instance));
            }
            const auto root = nextAsset->getRoot();
            const auto rootInstance = transforms.getInstance(root);
            const auto rootRest = rootInstance ? transforms.getTransform(rootInstance) : mat4f{};
            auto *instance = nextAsset->getInstance();
            if (instance && instance->getAnimator()) instance->getAnimator()->updateBoneMatrices();
            const std::string modelKey = utf8String(modelURL.path);
            configureCamera(nextAsset, prepared.descriptor.cameraZSign);
            sceneTouched = true;
            _scene->addEntities(nextAsset->getRenderableEntities(), nextAsset->getRenderableEntityCount());
            // Exercise cleanup even if insertion fails after a subset of the entities enters the scene.
            fault.check(Step::InsertScene);
            _scene->addEntities(nextAsset->getLightEntities(), nextAsset->getLightEntityCount());
            if (augmentation && (!sceneContains(nextAsset->getRenderableEntities(), nextAsset->getRenderableEntityCount()) ||
                    !sceneContains(nextAsset->getLightEntities(), nextAsset->getLightEntityCount()))) return false;
            nextAsset->releaseSourceData();

            _loadedModelKey = modelKey;
            _descriptor = std::move(prepared.descriptor);
            _entitiesByNode = std::move(entities);
            _restTransforms = std::move(restTransforms);
            _rootEntity = root;
            _rootRestTransform = rootRest;
            _materialRuntime = std::move(nextRuntime);
            _customSwap = std::move(nextSwap);
            _asset = nextAsset;
            cleanup.publish();
            return true;
        } catch (...) {
            if (errorMessage) *errorMessage = @"Filament could not stage the VRM model";
            return false;
        }
    }

    bool hasEmbeddedResources(FilamentAsset *asset) const {
        const auto uris = asset->getResourceUris();
        for (size_t i = 0; i < asset->getResourceUriCount(); ++i) {
            const char *uri = uris[i];
            if (!uri || std::strncmp(uri, "data:", 5) != 0) return false;
        }
        return true;
    }

    bool sceneContains(const Entity *entities, size_t count) const {
        for (size_t i = 0; i < count; ++i) if (!_scene->hasEntity(entities[i])) return false;
        return true;
    }

    void removeAssetFromScene(FilamentAsset *asset) {
        _scene->removeEntities(asset->getRenderableEntities(), asset->getRenderableEntityCount());
        _scene->removeEntities(asset->getLightEntities(), asset->getLightEntityCount());
    }

    void destroyModel() {
        _materialRuntime.reset();
        if (_asset && _scene && _assetLoader) {
            removeAssetFromScene(_asset);
            _assetLoader->destroyAsset(_asset);
        }
        if (_customSwap) destroyCustomResources(*_customSwap);
        _customSwap.reset();
        _asset = nullptr;
        _loadedModelKey.clear();
        _descriptor = {};
        _entitiesByNode.clear();
        _restTransforms.clear();
        _rootEntity = {};
        _rootRestTransform = {};
        _modelHeight = 1.0f;
    }

    void validateCustomAttributes(RenderableManager::Instance instance, size_t primitive,
                                  const filament::Material &shader) {
        const auto attributes = _engine->getRenderableManager().getEnabledAttributesAt(instance, primitive);
        if ((attributes & shader.getRequiredAttributes()) != shader.getRequiredAttributes()) {
            throw std::runtime_error("Custom MToon vertex attributes are missing");
        }
    }

    std::unique_ptr<CustomMtoonSwap> stageCustomMtoon(const mtoon::SwapPlan &plan, FilamentAsset *model,
            const mtoon::AugmentedOutline *augmentation, const mtoon::CandidateFault &fault) {
        using Step = mtoon::CandidateStep;
        auto swap = std::make_unique<CustomMtoonSwap>();
        try {
            if (plan.eligible.empty()) return nullptr;
            fault.check(Step::MatchPrimitives);
            RenderableManager &manager = _engine->getRenderableManager();
            using Live = mtoon::LivePrimitive<RenderableManager::Instance>;
            std::vector<Live> live;
            std::map<NSUInteger, std::vector<Live>> outlines;
            std::set<std::string> syntheticLabels, matchedNodes;
            for (const auto &[index, material] : plan.eligible) {
                if (!material.outlineLabel.empty()) syntheticLabels.insert(material.outlineLabel);
            }
            const Entity *entities = model->getRenderableEntities();
            for (size_t i = 0; i < model->getRenderableEntityCount(); ++i) {
                const auto entity = entities[i];
                const auto instance = manager.getInstance(entity);
                if (!instance) continue;
                const size_t count = manager.getPrimitiveCount(instance);
                std::map<size_t, NSUInteger> expected;
                if (augmentation) {
                    const char *name = model->getName(entity);
                    const auto mesh = augmentation->nodeMeshes.find(name ? name : "");
                    if (mesh != augmentation->nodeMeshes.end()) {
                        if (!matchedNodes.insert(mesh->first).second) {
                            throw std::runtime_error("Duplicate custom MToon outline renderable");
                        }
                        const auto &layout = augmentation->meshes.at(mesh->second);
                        if (count != layout.primitiveCount || manager.getMorphTargetCount(instance) != layout.morphTargets) {
                            throw std::runtime_error("Custom MToon outline renderable layout mismatch");
                        }
                        for (const auto &pair : layout.pairs) {
                            const auto &material = plan.eligible.at(pair.material);
                            const auto *source = manager.getMaterialInstanceAt(instance, pair.sourcePrimitive);
                            const auto *shell = manager.getMaterialInstanceAt(instance, pair.outlinePrimitive);
                            if (!source || !shell || material.label != source->getName() ||
                                    material.outlineLabel != shell->getName()) {
                                throw std::runtime_error("Custom MToon outline primitive pair is missing");
                            }
                            expected.emplace(pair.outlinePrimitive, pair.material);
                        }
                    }
                }
                for (size_t primitive = 0; primitive < count; ++primitive) {
                    const auto *original = manager.getMaterialInstanceAt(instance, primitive);
                    if (!original) continue;
                    Live match{instance, primitive, original->getName()};
                    if (const auto found = expected.find(primitive); found != expected.end()) {
                        outlines[found->second].push_back(std::move(match));
                    } else if (syntheticLabels.count(match.name)) {
                        throw std::runtime_error("Unexpected custom MToon outline primitive");
                    } else {
                        live.push_back(std::move(match));
                    }
                }
            }
            if (augmentation && matchedNodes.size() != augmentation->nodeMeshes.size()) {
                throw std::runtime_error("Custom MToon outline renderable is missing");
            }
            const auto matches = mtoon::matchLivePrimitives(live, plan);
            if (matches.empty() || (augmentation && outlines.empty())) return nullptr;
            std::map<NSUInteger, mtoon::CustomMaterial> materials;
            std::map<NSUInteger, filament::Material *> surfaces, shells;
            for (const auto &[index, primitives] : matches) {
                const auto &material = plan.eligible.at(index);
                const auto outlinesAtIndex = outlines.find(index);
                if (material.outline && (outlinesAtIndex == outlines.end() || outlinesAtIndex->second.size() != primitives.size())) {
                    throw std::runtime_error("Custom MToon outline coverage mismatch");
                }
                materials.emplace(index, material);
                fault.check(Step::LoadMaterial);
                const auto surface = customMaterial(material.variant, false);
                if (!surface) return nullptr;
                for (const auto &primitive : primitives) validateCustomAttributes(primitive.renderable, primitive.primitive, *surface);
                surfaces.emplace(index, surface);
                if (outlinesAtIndex != outlines.end()) {
                    const auto shell = customMaterial(material.variant, true);
                    if (!shell) return nullptr;
                    for (const auto &primitive : outlinesAtIndex->second) {
                        validateCustomAttributes(primitive.renderable, primitive.primitive, *shell);
                    }
                    shells.emplace(index, shell);
                }
            }
            const auto textures = stageCustomTextures(plan, materials, *swap, fault);
            filament::Texture *white = whiteTexture();
            if (!white) return discardCustomSwap(*swap);
            for (const auto &[index, material] : materials) {
                const auto stageInstance = [&](bool outline, filament::Material *shader) {
                    fault.check(outline ? Step::CreateOutline : Step::CreateSurface);
                    auto &owned = outline ? swap->outlineInstances : swap->instances;
                    auto &instance = owned[index];
                    const std::string &label = outline ? material.outlineLabel : material.label;
                    instance = shader->createInstance(label.c_str());
                    if (!instance) throw std::runtime_error("Custom MToon instance could not be created");
                    stageCustomUniforms(*instance, material, outline);
                    const auto bindSlot = [&](size_t slot, const char *name) {
                        if (!shader->hasParameter(name)) throw std::runtime_error("Custom MToon sampler is missing");
                        const auto binding = std::find_if(material.textures.begin(), material.textures.end(),
                            [slot](const auto &row) { return static_cast<size_t>(row.slot) == slot; });
                        if (binding == material.textures.end()) instance->setParameter(name, white, filament::TextureSampler{});
                        else instance->setParameter(name, textures.at(binding->key()), filamentSampler(binding->sampler));
                    };
                    for (size_t slot = 0; slot < mtoon::surfaceTextureSlotParameters.size(); ++slot) {
                        bindSlot(slot, mtoon::surfaceTextureSlotParameters[slot]);
                    }
                    if (outline) {
                        bindSlot(static_cast<size_t>(mtoon::TextureSlot::OutlineWidth), mtoon::outlineTextureSlotParameters[0]);
                    }
                    instance->setDoubleSided(!outline && material.doubleSided);
                    using Culling = filament::MaterialInstance::CullingMode;
                    instance->setCullingMode(outline ? Culling::FRONT : material.doubleSided ? Culling::NONE : Culling::BACK);
                    swap->labels.insert(label);
                };
                stageInstance(false, surfaces.at(index));
                if (material.outline) stageInstance(true, shells.at(index));
                swap->materials.emplace(index, material);
            }
            const auto bind = [&](const auto &matched, const auto &instances, bool outline) {
                for (const auto &[index, primitives] : matched) {
                    const auto &material = materials.at(index);
                    for (const auto &primitive : primitives) {
                        swap->bindings.push_back({primitive.renderable, primitive.primitive,
                            manager.getMaterialInstanceAt(primitive.renderable, primitive.primitive), instances.at(index),
                            outline, !outline && material.outline.has_value(), material.variant == mtoon::Variant::Fade});
                    }
                }
            };
            bind(matches, swap->instances, false);
            bind(outlines, swap->outlineInstances, true);
            return swap;
        } catch (...) {
            return discardCustomSwap(*swap);
        }
    }

    void stageCustomUniforms(filament::MaterialInstance &instance, const mtoon::CustomMaterial &material, bool outline) {
        const auto *shader = instance.getMaterial();
        for (const auto &[name, values] : material.uniforms) {
            const char *parameter = name.c_str();
            if (!shader->hasParameter(parameter)) throw std::runtime_error("Custom MToon uniform is missing");
            switch (values.size()) {
                case 1: instance.setParameter(parameter, values[0]); break;
                case 3: instance.setParameter(parameter, float3{values[0], values[1], values[2]}); break;
                case 4: instance.setParameter(parameter, filament::math::float4{values[0], values[1], values[2], values[3]}); break;
                case 9: instance.setParameter(parameter, filament::math::mat3f{
                            float3{values[0], values[1], values[2]}, float3{values[3], values[4], values[5]},
                            float3{values[6], values[7], values[8]}}); break;
                default: throw std::runtime_error("Custom MToon uniform size is invalid");
            }
        }
        if (material.maskThreshold) instance.setMaskThreshold(*material.maskThreshold);
        if (!outline) return;
        const auto &shell = material.outline.value();
        const std::pair<const char *, float> parameters[] = {
            {"outlineLightingMixFactor", shell.mix}, {"outlineWidthFactor", shell.width},
            {"outlineScreenMode", shell.screen ? 1.0f : 0.0f}, {"outlineLegacy", shell.legacy ? 1.0f : 0.0f},
            {"outlineScaledMaxDistance", shell.maxDistance}
        };
        if (!shader->hasParameter("outlineColorFactor")) throw std::runtime_error("Custom MToon outline color is missing");
        instance.setParameter("outlineColorFactor", float3{shell.color[0], shell.color[1], shell.color[2]});
        for (const auto &[name, value] : parameters) {
            if (!shader->hasParameter(name)) throw std::runtime_error("Custom MToon outline uniform is missing");
            instance.setParameter(name, value);
        }
    }

    // Preflights every texture's bounds against the per-model budget before any full decode.
    std::map<mtoon::TextureKey, filament::Texture *> stageCustomTextures(
            const mtoon::SwapPlan &plan,
            const std::map<NSUInteger, mtoon::CustomMaterial> &materials,
            CustomMtoonSwap &swap, const mtoon::CandidateFault &fault) {
        struct Request {
            uint32_t width = 0;
            uint32_t height = 0;
            uint32_t levels = 1;
        };
        const size_t maximumSize = filament::Texture::getMaxTextureSize(*_engine, filament::Texture::Sampler::SAMPLER_2D);
        std::map<mtoon::TextureKey, Request> requests;
        uint64_t budget = 0;
        for (const auto &entry : mtoon::SwapPlan::textureRequests(materials)) {
            Request request;
            if (!imageBounds(plan.images.at(entry.first.image), request.width, request.height) ||
                    request.width > maximumSize || request.height > maximumSize) {
                throw std::runtime_error("Custom MToon texture bounds are invalid");
            }
            request.levels = entry.second ? mtoon::mipLevels(request.width, request.height) : 1;
            const auto bytes = mtoon::textureBytes(request.width, request.height, request.levels);
            if (!mtoon::fitsByteBudget(budget, bytes, mtoon::textureBudgetBytes)) {
                throw std::runtime_error("Custom MToon textures exceed the budget");
            }
            budget += bytes;
            requests.emplace(entry.first, request);
        }
        std::map<mtoon::TextureKey, filament::Texture *> textures;
        swap.textures.reserve(requests.size());
        for (const auto &entry : requests) {
            const Request &request = entry.second;
            const size_t size = static_cast<size_t>(request.width) * request.height * 4;
            std::unique_ptr<uint8_t, decltype(&free)> pixels(static_cast<uint8_t *>(malloc(size)), &free);
            if (!pixels || !decodeStraightRgba(plan.images.at(entry.first.image), request.width, request.height, pixels.get())) {
                throw std::runtime_error("Custom MToon texture could not be decoded");
            }
            filament::Texture *texture = filament::Texture::Builder()
                    .width(request.width)
                    .height(request.height)
                    .levels(static_cast<uint8_t>(request.levels))
                    .sampler(filament::Texture::Sampler::SAMPLER_2D)
                    .format(entry.first.srgb ? filament::Texture::InternalFormat::SRGB8_A8
                                             : filament::Texture::InternalFormat::RGBA8)
                    .usage(request.levels > 1
                            ? filament::Texture::Usage::DEFAULT | filament::Texture::Usage::GEN_MIPMAPPABLE
                            : filament::Texture::Usage::DEFAULT)
                    .build(*_engine);
            if (!texture) throw std::runtime_error("Custom MToon texture could not be created");
            swap.textures.push_back(texture);
            fault.check(mtoon::CandidateStep::UploadTexture, swap.textures.size() - 1);
            texture->setImage(*_engine, 0, PixelBufferDescriptor(
                    pixels.release(), size, PixelDataFormat::RGBA, PixelDataType::UBYTE,
                    [](void *buffer, size_t, void *) { free(buffer); }));
            if (request.levels > 1) texture->generateMipmaps(*_engine);
            textures.emplace(entry.first, texture);
        }
        return textures;
    }

    void commitCustomMtoon(const CustomMtoonSwap &swap, const mtoon::CandidateFault &fault) {
        RenderableManager &manager = _engine->getRenderableManager();
        using Step = mtoon::CandidateStep;
        for (size_t i = 0; i < swap.bindings.size(); ++i) {
            const auto &binding = swap.bindings[i];
            manager.setMaterialInstanceAt(binding.renderable, binding.primitive, binding.replacement);
            fault.check(Step::AssignMaterial, i);
        }
        for (const auto &binding : swap.bindings) {
            if (binding.outline) manager.setCulling(binding.renderable, false);
            if (binding.fade && (binding.outline || binding.outlineSurface)) {
                manager.setGlobalBlendOrderEnabledAt(binding.renderable, binding.primitive, false);
                manager.setBlendOrderAt(binding.renderable, binding.primitive, binding.outline ? 0 : 1);
                fault.check(Step::AssignBlendOrder);
            }
        }
        fault.check(Step::ValidateBinding);
        for (const auto &binding : swap.bindings) {
            if (manager.getMaterialInstanceAt(binding.renderable, binding.primitive) != binding.replacement) {
                throw std::runtime_error("Custom MToon binding failed validation");
            }
        }
    }

    // Restores the original bindings before any replacement instance or texture is freed. Returns false (freeing
    // nothing) when a restore failed, since a replacement may still be bound to a live renderable.
    bool rollbackCustomMtoon(CustomMtoonSwap &swap) {
        RenderableManager &renderableManager = _engine->getRenderableManager();
        return mtoon::rollbackCustomBindings(swap.bindings, [&renderableManager](const CustomMtoonBinding &binding) {
            if (!binding.renderable.isValid() || !binding.original) return false;
            renderableManager.setMaterialInstanceAt(binding.renderable, binding.primitive, binding.original);
            return renderableManager.getMaterialInstanceAt(binding.renderable, binding.primitive) == binding.original;
        }, [this, &swap] { destroyCustomResources(swap); });
    }

    std::unique_ptr<CustomMtoonSwap> discardCustomSwap(CustomMtoonSwap &swap) {
        destroyCustomResources(swap);
        return nullptr;
    }

    void destroyCustomResources(CustomMtoonSwap &swap) {
        for (const auto &entry : swap.outlineInstances) if (entry.second) _engine->destroy(entry.second);
        for (const auto &entry : swap.instances) if (entry.second) _engine->destroy(entry.second);
        swap.outlineInstances.clear();
        for (filament::Texture *texture : swap.textures) _engine->destroy(texture);
        swap.instances.clear();
        swap.materials.clear();
        swap.labels.clear();
        swap.textures.clear();
        swap.bindings.clear();
    }

    void destroyCustomMaterials() {
        for (filament::Material *&material : _customMaterials) {
            if (material) _engine->destroy(material);
            material = nullptr;
        }
        if (_customWhiteTexture) _engine->destroy(_customWhiteTexture);
        _customWhiteTexture = nullptr;
    }

    filament::Material *customMaterial(mtoon::Variant variant, bool outline) {
        const auto index = static_cast<size_t>(variant);
        filament::Material *&cached = _customMaterials[index + (outline ? mtoon::variantNames.size() : 0)];
        if (cached) return cached;
        NSString *name = [NSString stringWithFormat:@"vrm_mtoon_%s%s",
            outline ? "outline_" : "", mtoon::variantNames[index]];
        NSURL *url = [[NSBundle bundleForClass:BroadcastVrmRendererBridge.class] URLForResource:name
                                                                                withExtension:@"filamat"];
        NSData *payload = url ? [NSData dataWithContentsOfURL:url options:0 error:nil] : nil;
        if (payload.length == 0) return nullptr;
        cached = filament::Material::Builder().package(payload.bytes, payload.length).build(*_engine);
        return cached;
    }

    filament::Texture *whiteTexture() {
        if (_customWhiteTexture) return _customWhiteTexture;
        _customWhiteTexture = filament::Texture::Builder()
                .width(1)
                .height(1)
                .levels(1)
                .sampler(filament::Texture::Sampler::SAMPLER_2D)
                .format(filament::Texture::InternalFormat::RGBA8)
                .build(*_engine);
        if (_customWhiteTexture) {
            static const uint8_t white[4] = {255, 255, 255, 255};
            _customWhiteTexture->setImage(*_engine, 0, PixelBufferDescriptor(
                    white, sizeof(white), PixelDataFormat::RGBA, PixelDataType::UBYTE));
        }
        return _customWhiteTexture;
    }

    void configureCamera(FilamentAsset *asset, double cameraZSign) {
        const filament::Aabb bounds = asset->getBoundingBox();
        const float3 center = bounds.center();
        const float3 halfExtent = bounds.extent();
        _modelHeight = std::max(halfExtent.y * 2.0f, 0.01f);
        const double aspect = static_cast<double>(kRenderWidth) / kRenderHeight;
        const double halfHeight = std::max(static_cast<double>(halfExtent.y), static_cast<double>(halfExtent.x) / aspect) * 1.12;
        const double distance = halfHeight / std::tan(kCameraVerticalFovDegrees * M_PI / 360.0) + halfExtent.z;
        const double maximumExtent = std::max({halfExtent.x, halfExtent.y, halfExtent.z, 0.01f});
        const double nearPlane = std::max(0.01, distance - maximumExtent * 2.5);
        const double farPlane = std::max(nearPlane + 1.0, distance + maximumExtent * 4.0);
        _camera->setProjection(kCameraVerticalFovDegrees, aspect, nearPlane, farPlane, Camera::Fov::VERTICAL);
        _camera->lookAt(
                double3{center.x, center.y, center.z + distance * cameraZSign},
                double3{center.x, center.y, center.z},
                double3{0.0, 1.0, 0.0});
    }

    void applyPose(const VrmPose &pose, NSInteger &boneCount, NSInteger &expressionCount) {
        boneCount = 0;
        expressionCount = 0;
        TransformManager &transformManager = _engine->getTransformManager();
        TransformManager::Instance rootInstance = transformManager.getInstance(_rootEntity);
        if (rootInstance) {
            mat4f root = _rootRestTransform;
            root[3].x += pose.rootX * _modelHeight;
            root[3].y += pose.rootY * _modelHeight;
            root[3].z += pose.rootZ * _modelHeight;
            transformManager.setTransform(rootInstance, root);
        }
        transformManager.openLocalTransformTransaction();
        for (const auto &entry : _restTransforms) {
            const auto entity = _entitiesByNode.find(entry.first);
            if (entity == _entitiesByNode.end()) continue;
            TransformManager::Instance instance = transformManager.getInstance(entity->second);
            if (instance) transformManager.setTransform(instance, entry.second);
        }
        for (const auto &entry : _descriptor.bones) {
            const auto rotation = pose.rotations.find(entry.first);
            const auto entity = _entitiesByNode.find(entry.second);
            const auto rest = _restTransforms.find(entry.second);
            if (rotation == pose.rotations.end() || entity == _entitiesByNode.end() || rest == _restTransforms.end()) continue;
            TransformManager::Instance instance = transformManager.getInstance(entity->second);
            if (!instance) continue;
            transformManager.setTransform(instance, rest->second * rotationMatrix(rotation->second));
            ++boneCount;
        }
        transformManager.commitLocalTransformTransaction();

        RenderableManager &renderableManager = _engine->getRenderableManager();
        std::unordered_map<uint32_t, std::vector<float>> weightsByNode;
        for (const auto &expression : _descriptor.expressions) {
            for (const MorphBind &bind : expression.second) {
                if (weightsByNode.count(bind.nodeIndex) > 0) continue;
                const auto entity = _entitiesByNode.find(bind.nodeIndex);
                if (entity == _entitiesByNode.end()) continue;
                RenderableManager::Instance instance = renderableManager.getInstance(entity->second);
                const size_t count = instance ? renderableManager.getMorphTargetCount(instance) : 0;
                if (count > 0) weightsByNode[bind.nodeIndex] = std::vector<float>(count, 0.0f);
            }
        }
        for (const auto &poseExpression : pose.expressions) {
            if (poseExpression.second <= 0.001f || poseExpression.first == "neutral") continue;
            const auto descriptorExpression = _descriptor.expressions.find(poseExpression.first);
            if (descriptorExpression == _descriptor.expressions.end()) continue;
            bool applied = false;
            for (const MorphBind &bind : descriptorExpression->second) {
                auto weights = weightsByNode.find(bind.nodeIndex);
                if (weights == weightsByNode.end() || bind.targetIndex >= weights->second.size()) continue;
                weights->second[bind.targetIndex] = std::clamp(
                        weights->second[bind.targetIndex] + poseExpression.second * bind.weight,
                        0.0f,
                        1.0f);
                applied = true;
            }
            if (applied) ++expressionCount;
        }
        for (auto &entry : weightsByNode) {
            const auto entity = _entitiesByNode.find(entry.first);
            if (entity == _entitiesByNode.end()) continue;
            RenderableManager::Instance instance = renderableManager.getInstance(entity->second);
            if (instance) renderableManager.setMorphWeights(instance, entry.second.data(), entry.second.size(), 0);
        }
        if (_materialRuntime) _materialRuntime->apply(pose.expressions);
        if (_asset->getInstance() && _asset->getInstance()->getAnimator()) {
            _asset->getInstance()->getAnimator()->updateBoneMatrices();
        }
    }

    CGImageRef renderImage(
            NSString **errorMessage, BroadcastVrmRendererErrorCode &errorCode,
            NSInteger &visibleAlphaSamples, bool &transparentCorners) {
        errorCode = BroadcastVrmRendererErrorSessionFailure;
        const bool beganFrame = beginFrameWithRetry(*_engine, *_renderer, _swapChain);
        if (!beganFrame) {
            if (errorMessage) *errorMessage = @"Filament rejected the offscreen VRM frame";
            errorCode = BroadcastVrmRendererErrorSessionFailure;
            return nullptr;
        }
        _readback.assign(static_cast<size_t>(kRenderWidth) * kRenderHeight * 4, 0);
        _renderer->render(_view);
        _renderer->readPixels(
                0,
                0,
                kRenderWidth,
                kRenderHeight,
                PixelBufferDescriptor(
                        _readback.data(),
                        _readback.size(),
                        PixelDataFormat::RGBA,
                        PixelDataType::UBYTE,
                        1));
        _renderer->endFrame();
        _engine->flushAndWait();

        size_t visibleSamples = 0;
        for (size_t index = 3; index < _readback.size(); index += 4 * 16) {
            if (_readback[index] > 8 && ++visibleSamples >= 16) break;
        }
        const size_t rowBytes = static_cast<size_t>(kRenderWidth) * 4;
        const size_t lastRow = static_cast<size_t>(kRenderHeight - 1) * rowBytes;
        const bool transparentCorner = _readback[3] < 32 &&
                _readback[rowBytes - 1] < 32 &&
                _readback[lastRow + 3] < 32 &&
                _readback[lastRow + rowBytes - 1] < 32;
        if (visibleSamples < 16 || !transparentCorner) {
            if (errorMessage) *errorMessage = visibleSamples < 16
                    ? @"Filament produced an empty VRM frame"
                    : @"Filament VRM frame did not preserve a transparent background";
            errorCode = BroadcastVrmRendererErrorTransientFrame;
            return nullptr;
        }
        visibleAlphaSamples = static_cast<NSInteger>(visibleSamples);
        transparentCorners = transparentCorner;
        CGImageRef image = createImage(_readback);
        if (!image) {
            if (errorMessage) *errorMessage = @"VRM readback could not be converted to a compositing image";
            errorCode = BroadcastVrmRendererErrorSessionFailure;
        }
        return image;
    }

    EntityManager *_entityManager = nullptr;
    Engine *_engine = nullptr;
    Renderer *_renderer = nullptr;
    Scene *_scene = nullptr;
    View *_view = nullptr;
    Entity _cameraEntity{};
    Camera *_camera = nullptr;
    SwapChain *_swapChain = nullptr;
    std::unique_ptr<AvatarTargets> _targets;
    MaterialProvider *_materialProvider = nullptr;
    NameComponentManager *_nameManager = nullptr;
    AssetLoader *_assetLoader = nullptr;
    ResourceLoader *_resourceLoader = nullptr;
    TextureProvider *_stbDecoder = nullptr;
    std::vector<Entity> _lights;
    FilamentAsset *_asset = nullptr;
    std::string _loadedModelKey;
    VrmDescriptor _descriptor;
    std::unique_ptr<mtoon::Runtime> _materialRuntime;
    std::unique_ptr<CustomMtoonSwap> _customSwap;
    std::array<filament::Material *, mtoon::variantNames.size() * 2> _customMaterials{};
    mtoon::CandidateFault _candidateFault;
    filament::Texture *_customWhiteTexture = nullptr;
    std::unordered_map<uint32_t, Entity> _entitiesByNode;
    std::unordered_map<uint32_t, mat4f> _restTransforms;
    Entity _rootEntity{};
    mat4f _rootRestTransform{};
    float _modelHeight = 1.0f;
    std::vector<uint8_t> _readback;
};

} // namespace

@interface BroadcastVrmRendererResult ()

- (instancetype)initWithImage:(CGImageRef)image
                        lease:(const AvatarLease &)lease
                   modelLoaded:(BOOL)modelLoaded
               appliedBoneCount:(NSInteger)appliedBoneCount
         appliedExpressionCount:(NSInteger)appliedExpressionCount
          productionCompatible:(BOOL)productionCompatible
          visibleAlphaSamples:(NSInteger)visibleAlphaSamples
           transparentCorners:(BOOL)transparentCorners;

@end

@implementation BroadcastVrmRendererResult {
    CGImageRef _image;
    AvatarLease _lease;
}

@synthesize image = _image;

- (CVPixelBufferRef)pixelBuffer {
    return _lease && _lease->valid.load() ? _lease->buffer : nullptr;
}

- (instancetype)initWithImage:(CGImageRef)image
                        lease:(const AvatarLease &)lease
                   modelLoaded:(BOOL)modelLoaded
              appliedBoneCount:(NSInteger)appliedBoneCount
        appliedExpressionCount:(NSInteger)appliedExpressionCount
         productionCompatible:(BOOL)productionCompatible
          visibleAlphaSamples:(NSInteger)visibleAlphaSamples
           transparentCorners:(BOOL)transparentCorners {
    self = [super init];
    if (self) {
        _image = image ? CGImageRetain(image) : nullptr;
        _lease = lease;
        _modelLoaded = modelLoaded;
        _appliedBoneCount = appliedBoneCount;
        _appliedExpressionCount = appliedExpressionCount;
        _productionCompatible = productionCompatible;
        _visibleAlphaSamples = visibleAlphaSamples;
        _transparentCorners = transparentCorners;
    }
    return self;
}

- (void)dealloc {
    if (_image) CGImageRelease(_image);
}

@end

@implementation BroadcastVrmRendererBridge {
    std::unique_ptr<FilamentSession> _session;
}

- (nullable BroadcastVrmRendererResult *)renderModelAtURL:(NSURL *)modelURL
                                                  poseJSON:(NSString *)poseJSON
                                                     error:(NSError **)error {
    if (!modelURL.isFileURL) {
        if (error) *error = [NSError errorWithDomain:BroadcastVrmRendererErrorDomain
                                                code:BroadcastVrmRendererErrorInvalidURL
                                            userInfo:@{
            NSLocalizedDescriptionKey: @"VRM renderer accepts extension-accessible local files only"
        }];
        return nil;
    }
    if (!_session) _session = std::make_unique<FilamentSession>();
    NSInteger appliedBoneCount = 0;
    NSInteger appliedExpressionCount = 0;
    bool productionCompatible = false;
    NSInteger visibleAlphaSamples = 0;
    bool transparentCorners = false;
    NSString *message = nil;
    BroadcastVrmRendererErrorCode errorCode = BroadcastVrmRendererErrorSessionFailure;
    AvatarLease lease;
    CGImageRef image = _session->render(
            _gpuDirectEnabled, lease,
            modelURL,
            poseJSON,
            appliedBoneCount,
            appliedExpressionCount,
            productionCompatible,
            visibleAlphaSamples,
            transparentCorners,
            &message,
            errorCode);
    if (!image && !lease) {
        if (error) *error = [NSError errorWithDomain:BroadcastVrmRendererErrorDomain
                                                code:errorCode
                                            userInfo:@{
            NSLocalizedDescriptionKey: message ?: @"VRM render failed"
        }];
        return nil;
    }
    BroadcastVrmRendererResult *result = [[BroadcastVrmRendererResult alloc]
            initWithImage:image
            lease:lease
            modelLoaded:YES
            appliedBoneCount:appliedBoneCount
            appliedExpressionCount:appliedExpressionCount
            productionCompatible:productionCompatible
            visibleAlphaSamples:visibleAlphaSamples
            transparentCorners:transparentCorners];
    if (image) CGImageRelease(image);
    return result;
}

- (void)disableGpuDirect {
    _gpuDirectEnabled = NO;
    if (_session) _session->disableGpuDirect();
}

- (void)releaseResources {
    _session.reset();
}

@end
