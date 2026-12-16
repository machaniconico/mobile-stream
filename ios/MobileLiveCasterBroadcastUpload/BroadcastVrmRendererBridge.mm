#import "BroadcastVrmRendererBridge.h"
#import "BroadcastVrmMtoon.h"

#import <CoreFoundation/CoreFoundation.h>
#import <ImageIO/ImageIO.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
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
constexpr uint64_t kMaximumModelBytes = 80ull * 1024ull * 1024ull;
constexpr uint32_t kMaximumJsonBytes = 16u * 1024u * 1024u;
constexpr uint32_t kMaximumPoseBytes = 256u * 1024u;
constexpr uint32_t kGlbHeaderBytes = 20;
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

static uint32_t readLittleEndianUInt32(const uint8_t *bytes) {
    uint32_t value = 0;
    memcpy(&value, bytes, sizeof(value));
    return CFSwapInt32LittleToHost(value);
}

static void writeLittleEndianUInt32(uint8_t *bytes, uint32_t value) {
    const uint32_t littleEndian = CFSwapInt32HostToLittle(value);
    memcpy(bytes, &littleEndian, sizeof(littleEndian));
}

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
    const uint32_t declaredLength = readLittleEndianUInt32(bytes + 8);
    const uint32_t jsonLength = readLittleEndianUInt32(bytes + 12);
    if (readLittleEndianUInt32(bytes) != kGlbMagic || readLittleEndianUInt32(bytes + 4) != kGlbVersion ||
            readLittleEndianUInt32(bytes + 16) != kJsonChunkType || declaredLength > source.length ||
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
    if (prepared.lookupNames.empty() && prepared.materialLookupNames.empty()) {
        prepared.data = source;
        return true;
    }
    NSData *serializedJson = [NSJSONSerialization dataWithJSONObject:root options:0 error:&jsonError];
    if (!serializedJson || serializedJson.length > kMaximumJsonBytes) {
        if (errorMessage) *errorMessage = @"Prepared VRM metadata exceeds the mobile render limit";
        return false;
    }
    const uint32_t paddedJsonLength = static_cast<uint32_t>((serializedJson.length + 3u) & ~3u);
    const uint32_t oldRemainderOffset = kGlbHeaderBytes + jsonLength;
    const uint32_t remainderLength = declaredLength - oldRemainderOffset;
    const uint64_t nextLength64 = static_cast<uint64_t>(kGlbHeaderBytes) + paddedJsonLength + remainderLength;
    if (nextLength64 > kMaximumModelBytes || nextLength64 > UINT32_MAX) {
        if (errorMessage) *errorMessage = @"Prepared VRM model exceeds the mobile render limit";
        return false;
    }
    const uint32_t nextLength = static_cast<uint32_t>(nextLength64);
    NSMutableData *nextData = [NSMutableData dataWithLength:nextLength];
    uint8_t *nextBytes = static_cast<uint8_t *>(nextData.mutableBytes);
    memcpy(nextBytes, bytes, 12);
    writeLittleEndianUInt32(nextBytes + 8, nextLength);
    writeLittleEndianUInt32(nextBytes + 12, paddedJsonLength);
    writeLittleEndianUInt32(nextBytes + 16, kJsonChunkType);
    memset(nextBytes + kGlbHeaderBytes, ' ', paddedJsonLength);
    memcpy(nextBytes + kGlbHeaderBytes, serializedJson.bytes, serializedJson.length);
    memcpy(nextBytes + kGlbHeaderBytes + paddedJsonLength, bytes + oldRemainderOffset, remainderLength);
    prepared.data = nextData;
    return true;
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
};

// Per-model resources owned by the optional custom MToon swap (the asset owns the originals).
struct CustomMtoonSwap {
    std::map<NSUInteger, filament::MaterialInstance *> instances;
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

class FilamentSession {
public:
    FilamentSession() {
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

    CGImageRef render(
            NSURL *modelURL,
            NSString *poseJSON,
            NSInteger &appliedBoneCount,
            NSInteger &appliedExpressionCount,
            bool &productionCompatible,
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
        CGImageRef image = renderImage(errorMessage, errorCode);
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
        FilamentAsset *nextAsset = _assetLoader->createAsset(
                static_cast<const uint8_t *>(prepared.data.bytes),
                static_cast<uint32_t>(prepared.data.length));
        if (!nextAsset) {
            if (errorMessage) *errorMessage = @"Filament could not create the VRM asset";
            return false;
        }
        if (nextAsset->getResourceUriCount() > 0 || !_resourceLoader->loadResources(nextAsset)) {
            _assetLoader->destroyAsset(nextAsset);
            if (errorMessage) *errorMessage = @"VRM model must embed all buffers and supported textures";
            return false;
        }
        _resourceLoader->evictResourceData();

        std::unordered_map<uint32_t, Entity> resolvedEntities;
        for (const auto &entry : prepared.lookupNames) {
            Entity entity;
            const size_t count = nextAsset->getEntitiesByName(entry.second.c_str(), &entity, 1);
            if (count != 1 || !entity) {
                _assetLoader->destroyAsset(nextAsset);
                if (errorMessage) *errorMessage = @"VRM rig node could not be mapped to a unique scene entity";
                return false;
            }
            resolvedEntities[entry.first] = entity;
        }

        std::unique_ptr<CustomMtoonSwap> nextSwap;
        std::unique_ptr<mtoon::Runtime> nextRuntime;
        if (!prepared.materialLookupNames.empty() && nextAsset->getInstance()) {
            auto *instance = nextAsset->getInstance();
            auto *originals = instance->getMaterialInstances();
            const size_t count = instance->getMaterialInstanceCount();
            // Optional custom MToon swap: staged first, committed atomically, never fails the model load.
            nextSwap = stageCustomMtoon(prepared, nextAsset);
            if (nextSwap) {
                try {
                    std::vector<std::unique_ptr<mtoon::Writer>> writers;
                    for (size_t index = 0; index < count; ++index) {
                        if (originals[index] && nextSwap->labels.count(originals[index]->getName()) == 0) {
                            writers.push_back(std::make_unique<FilamentVrmMaterialWriter>(originals[index]));
                        }
                    }
                    for (const auto &entry : nextSwap->instances) {
                        writers.push_back(std::make_unique<FilamentVrmMaterialWriter>(
                                entry.second, mtoon::WriterMode::CustomMtoon));
                    }
                    nextRuntime = std::make_unique<mtoon::Runtime>(
                            prepared.descriptor.materials, prepared.materialLookupNames, std::move(writers),
                            nextSwap->materials);
                    commitCustomMtoon(*nextSwap);
                } catch (...) {
                    nextRuntime.reset();
                    // If a restore failed, keep the swap model-owned so destroyModel frees it after destroyAsset.
                    if (rollbackCustomMtoon(*nextSwap)) nextSwap.reset();
                }
            }
            if (!nextRuntime) {
                std::vector<std::unique_ptr<mtoon::Writer>> writers;
                writers.reserve(count);
                for (size_t index = 0; index < count; ++index) {
                    if (originals[index]) writers.push_back(std::make_unique<FilamentVrmMaterialWriter>(originals[index]));
                }
                nextRuntime = std::make_unique<mtoon::Runtime>(
                        prepared.descriptor.materials, prepared.materialLookupNames, std::move(writers));
            }
        }

        _scene->addEntities(nextAsset->getRenderableEntities(), nextAsset->getRenderableEntityCount());
        _scene->addEntities(nextAsset->getLightEntities(), nextAsset->getLightEntityCount());
        _descriptor = std::move(prepared.descriptor);
        _entitiesByNode = std::move(resolvedEntities);
        _asset = nextAsset;
        _materialRuntime = std::move(nextRuntime);
        _customSwap = std::move(nextSwap);
        _loadedModelKey = utf8String(modelURL.path);
        cacheRestTransforms();
        configureCamera();
        if (_asset->getInstance() && _asset->getInstance()->getAnimator()) {
            _asset->getInstance()->getAnimator()->updateBoneMatrices();
        }
        _asset->releaseSourceData();
        return true;
    }

    void destroyModel() {
        _materialRuntime.reset();
        if (_asset && _scene && _assetLoader) {
            _scene->removeEntities(_asset->getRenderableEntities(), _asset->getRenderableEntityCount());
            _scene->removeEntities(_asset->getLightEntities(), _asset->getLightEntityCount());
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

    // Plans and stages replacement instances, textures, samplers, and uniforms without touching any
    // renderable. Returns null (after freeing anything it created) whenever the swap cannot be staged.
    std::unique_ptr<CustomMtoonSwap> stageCustomMtoon(const PreparedModel &prepared, FilamentAsset *model) {
        auto swap = std::make_unique<CustomMtoonSwap>();
        try {
            const auto bin = mtoon::locateGlbBin(prepared.data);
            const mtoon::SwapPlan plan = mtoon::planCustomSwap(
                    prepared.gltf, prepared.descriptor.materials, prepared.materialLookupNames, bin);
            if (plan.eligible.empty()) return nullptr;
            RenderableManager &renderableManager = _engine->getRenderableManager();
            std::vector<mtoon::LivePrimitive<RenderableManager::Instance>> live;
            const Entity *entities = model->getRenderableEntities();
            for (size_t entity = 0; entity < model->getRenderableEntityCount(); ++entity) {
                const RenderableManager::Instance instance = renderableManager.getInstance(entities[entity]);
                if (!instance) continue;
                for (size_t primitive = 0; primitive < renderableManager.getPrimitiveCount(instance); ++primitive) {
                    filament::MaterialInstance *original = renderableManager.getMaterialInstanceAt(instance, primitive);
                    if (original) live.push_back({instance, primitive, original->getName()});
                }
            }
            const auto matches = mtoon::matchLivePrimitives(live, plan);
            if (matches.empty()) return nullptr;
            std::map<NSUInteger, mtoon::CustomMaterial> materials;
            for (const auto &entry : plan.eligible) {
                if (matches.count(entry.first) > 0) materials.insert(entry);
            }
            const auto textures = stageCustomTextures(plan, materials, *swap);
            filament::Texture *white = whiteTexture();
            if (!white) return discardCustomSwap(*swap);
            for (const auto &entry : materials) {
                const mtoon::CustomMaterial &material = entry.second;
                filament::Material *shader = customMaterial(material.variant);
                if (!shader) return discardCustomSwap(*swap);
                filament::MaterialInstance *instance = shader->createInstance(material.label.c_str());
                if (!instance) return discardCustomSwap(*swap);
                swap->instances[entry.first] = instance;
                for (const auto &uniform : material.uniforms) {
                    const char *name = uniform.first.c_str();
                    const std::vector<float> &values = uniform.second;
                    switch (values.size()) {
                        case 1:
                            if (instance->getMaterial()->hasParameter(name)) instance->setParameter(name, values[0]);
                            break;
                        case 3: instance->setParameter(name, float3{values[0], values[1], values[2]}); break;
                        case 4:
                            instance->setParameter(name, filament::math::float4{values[0], values[1], values[2], values[3]});
                            break;
                        case 9:
                            instance->setParameter(name, filament::math::mat3f{
                                    float3{values[0], values[1], values[2]},
                                    float3{values[3], values[4], values[5]},
                                    float3{values[6], values[7], values[8]}});
                            break;
                        default: return discardCustomSwap(*swap);
                    }
                }
                for (size_t slot = 0; slot < mtoon::textureSlotParameters.size(); ++slot) {
                    const char *parameter = mtoon::textureSlotParameters[slot];
                    const auto binding = std::find_if(material.textures.begin(), material.textures.end(),
                            [slot](const mtoon::TextureBinding &row) { return static_cast<size_t>(row.slot) == slot; });
                    if (binding == material.textures.end()) {
                        instance->setParameter(parameter, white, filament::TextureSampler{});
                    } else {
                        instance->setParameter(parameter, textures.at(binding->key()), filamentSampler(binding->sampler));
                    }
                }
                if (material.maskThreshold) instance->setMaskThreshold(*material.maskThreshold);
                instance->setDoubleSided(material.doubleSided);
                instance->setCullingMode(material.doubleSided
                        ? filament::MaterialInstance::CullingMode::NONE
                        : filament::MaterialInstance::CullingMode::BACK);
                swap->labels.insert(material.label);
                swap->materials.emplace(entry.first, material);
            }
            for (const auto &entry : matches) {
                filament::MaterialInstance *replacement = swap->instances.at(entry.first);
                for (const auto &primitive : entry.second) {
                    swap->bindings.push_back({
                            primitive.renderable,
                            primitive.primitive,
                            renderableManager.getMaterialInstanceAt(primitive.renderable, primitive.primitive),
                            replacement});
                }
            }
            return swap;
        } catch (...) {
            return discardCustomSwap(*swap);
        }
    }

    // Preflights every texture's bounds against the per-model budget before any full decode.
    std::map<mtoon::TextureKey, filament::Texture *> stageCustomTextures(
            const mtoon::SwapPlan &plan,
            const std::map<NSUInteger, mtoon::CustomMaterial> &materials,
            CustomMtoonSwap &swap) {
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
            budget += mtoon::textureBytes(request.width, request.height, request.levels);
            if (budget > mtoon::textureBudgetBytes) throw std::runtime_error("Custom MToon textures exceed the budget");
            requests.emplace(entry.first, request);
        }
        std::map<mtoon::TextureKey, filament::Texture *> textures;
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
            texture->setImage(*_engine, 0, PixelBufferDescriptor(
                    pixels.release(), size, PixelDataFormat::RGBA, PixelDataType::UBYTE,
                    [](void *buffer, size_t, void *) { free(buffer); }));
            if (request.levels > 1) texture->generateMipmaps(*_engine);
            textures.emplace(entry.first, texture);
        }
        return textures;
    }

    void commitCustomMtoon(const CustomMtoonSwap &swap) {
        RenderableManager &renderableManager = _engine->getRenderableManager();
        for (const CustomMtoonBinding &binding : swap.bindings) {
            renderableManager.setMaterialInstanceAt(binding.renderable, binding.primitive, binding.replacement);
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
        for (const auto &entry : swap.instances) _engine->destroy(entry.second);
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

    filament::Material *customMaterial(mtoon::Variant variant) {
        filament::Material *&cached = _customMaterials[static_cast<size_t>(variant)];
        if (cached) return cached;
        NSString *name = [NSString stringWithFormat:@"vrm_mtoon_%s", mtoon::variantNames[static_cast<size_t>(variant)]];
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

    void cacheRestTransforms() {
        TransformManager &manager = _engine->getTransformManager();
        _restTransforms.clear();
        for (const auto &entry : _entitiesByNode) {
            TransformManager::Instance instance = manager.getInstance(entry.second);
            if (instance) _restTransforms[entry.first] = manager.getTransform(instance);
        }
        _rootEntity = _asset->getRoot();
        TransformManager::Instance rootInstance = manager.getInstance(_rootEntity);
        _rootRestTransform = rootInstance ? manager.getTransform(rootInstance) : mat4f{};
    }

    void configureCamera() {
        const filament::Aabb bounds = _asset->getBoundingBox();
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
                double3{center.x, center.y, center.z + distance * _descriptor.cameraZSign},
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
            NSString **errorMessage, BroadcastVrmRendererErrorCode &errorCode) {
        errorCode = BroadcastVrmRendererErrorSessionFailure;
        bool beganFrame = false;
        for (int attempt = 0; attempt < 3 && !beganFrame; ++attempt) {
            beganFrame = _renderer->beginFrame(_swapChain);
            if (!beganFrame) _engine->flushAndWait();
        }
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
    std::array<filament::Material *, 3> _customMaterials{};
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
                   modelLoaded:(BOOL)modelLoaded
               appliedBoneCount:(NSInteger)appliedBoneCount
         appliedExpressionCount:(NSInteger)appliedExpressionCount
          productionCompatible:(BOOL)productionCompatible;

@end

@implementation BroadcastVrmRendererResult {
    CGImageRef _image;
}

@synthesize image = _image;

- (instancetype)initWithImage:(CGImageRef)image
                   modelLoaded:(BOOL)modelLoaded
              appliedBoneCount:(NSInteger)appliedBoneCount
        appliedExpressionCount:(NSInteger)appliedExpressionCount
         productionCompatible:(BOOL)productionCompatible {
    self = [super init];
    if (self) {
        _image = CGImageRetain(image);
        _modelLoaded = modelLoaded;
        _appliedBoneCount = appliedBoneCount;
        _appliedExpressionCount = appliedExpressionCount;
        _productionCompatible = productionCompatible;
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
    NSString *message = nil;
    BroadcastVrmRendererErrorCode errorCode = BroadcastVrmRendererErrorSessionFailure;
    CGImageRef image = _session->render(
            modelURL,
            poseJSON,
            appliedBoneCount,
            appliedExpressionCount,
            productionCompatible,
            &message,
            errorCode);
    if (!image) {
        if (error) *error = [NSError errorWithDomain:BroadcastVrmRendererErrorDomain
                                                code:errorCode
                                            userInfo:@{
            NSLocalizedDescriptionKey: message ?: @"VRM render failed"
        }];
        return nil;
    }
    BroadcastVrmRendererResult *result = [[BroadcastVrmRendererResult alloc]
            initWithImage:image
            modelLoaded:YES
            appliedBoneCount:appliedBoneCount
            appliedExpressionCount:appliedExpressionCount
            productionCompatible:productionCompatible];
    CGImageRelease(image);
    return result;
}

- (void)releaseResources {
    _session.reset();
}

@end
