#pragma once

#import <Foundation/Foundation.h>
#import <CoreFoundation/CoreFoundation.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <iterator>
#include <limits>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <tuple>
#include <unordered_map>
#include <utility>
#include <vector>

namespace broadcast_vrm_mtoon {

enum class Channel { Color, Shade, Emission, Matcap, Rim, Outline };
enum class AlphaMode { Opaque, Mask, Blend };

using Color = std::array<double, 4>;
using Parameter = std::array<float, 4>;
inline constexpr Color white{1.0, 1.0, 1.0, 0.0};
inline constexpr Color black{};
inline constexpr Color whiteRGBA{1.0, 1.0, 1.0, 1.0};
inline constexpr float maxFloat = std::numeric_limits<float>::max();

inline bool isFiniteFloat(double value) {
    return std::isfinite(value) && std::fabs(value) <= static_cast<double>(std::numeric_limits<float>::max());
}

inline float boundedFloat(double value) {
    if (std::isnan(value)) return 0.0f;
    if (value > static_cast<double>(maxFloat)) return maxFloat;
    if (value < -static_cast<double>(maxFloat)) return -maxFloat;
    return static_cast<float>(value);
}

using Vec2 = std::array<double, 2>;
using Matrix = std::array<float, 9>;
enum class UvSlot { BaseColor, Emissive, Normal, MetallicRoughness, Occlusion };
enum class UvScope { All, Main, Emission };
enum class UvAxes { Both, S, T };

inline constexpr std::array uvParameters{
    "baseColorUvMatrix", "emissiveUvMatrix", "normalUvMatrix",
    "metallicRoughnessUvMatrix", "occlusionUvMatrix"
};

struct UvTransform {
    Vec2 scale{1.0, 1.0};
    Vec2 offset{};
    double rotation = 0.0;

    bool matches(const UvTransform &other) const {
        return scale == other.scale && offset == other.offset && rotation == other.rotation;
    }

    bool componentsFitFloat() const {
        return isFiniteFloat(scale[0]) && isFiniteFloat(scale[1]) &&
            isFiniteFloat(offset[0]) && isFiniteFloat(offset[1]) && isFiniteFloat(rotation);
    }

    std::optional<Matrix> matrix() const {
        const double c = std::cos(rotation), s = std::sin(rotation);
        // Filament's ubershader multiplies a row vector by this matrix.
        const std::array values{c * scale[0], -s * scale[1], offset[0],
            s * scale[0], c * scale[1], offset[1], 0.0, 0.0, 1.0};
        for (double value : values) {
            if (!isFiniteFloat(value)) return std::nullopt;
        }
        Matrix result;
        for (size_t i = 0; i < result.size(); ++i) {
            const float value = static_cast<float>(values[i]);
            result[i] = value == 0.0f ? 0.0f : value;
        }
        return result;
    }

    // Custom MToon multiplies this column-major matrix by a column vector (matrix * vec3(uv, 1)).
    // Out-of-range elements return infinity; callers check finiteness.
    Matrix customMatrix() const {
        const double c = std::cos(rotation), s = std::sin(rotation);
        const std::array values{c * scale[0], s * scale[0], 0.0,
            -s * scale[1], c * scale[1], 0.0, offset[0], offset[1], 1.0};
        Matrix result;
        for (size_t i = 0; i < result.size(); ++i) {
            const double raw = values[i];
            constexpr float infinity = std::numeric_limits<float>::infinity();
            const float value = std::isnan(raw) || isFiniteFloat(raw) ? static_cast<float>(raw)
                : (raw > 0.0 ? infinity : -infinity);
            result[i] = value == 0.0f ? 0.0f : value;
        }
        return result;
    }
};

inline bool finiteMatrix(const Matrix &values) {
    return std::all_of(values.begin(), values.end(), [](float value) { return std::isfinite(value); });
}

struct UvBind {
    NSUInteger materialIndex;
    UvScope scope;
    UvTransform target;
    UvAxes axes;
};

struct UvBaseline {
    UvTransform transform;
    UvScope scope;
};

inline double sat(double value) { return std::clamp(value, 0.0, 1.0); }

struct Lighting {
    double shift, toony, gi, rimPower, rimLift, rimMix;

    double lit() const {
        return sat(0.5 + (0.05 + std::clamp(shift, -1.0, 1.0)) / (2.0 * std::max(1.0 - sat(toony), 1e-5)));
    }

    static Lighting legacy(double shift, double toony, double indirect, double power, double lift, double mix) {
        const double lo = std::clamp(shift, -1.0, 1.0);
        const double hi = 1.0 + (lo - 1.0) * sat(toony);
        return {-(lo + hi) / 2.0, sat(1.0 - (hi - lo) / 2.0), sat(1.0 - indirect), power, lift, mix};
    }
};

inline constexpr Lighting vrm1Lighting{0.0, 0.9, 0.9, 5.0, 0.0, 1.0};
inline const Lighting vrm0Lighting = Lighting::legacy(0.0, 0.9, 0.1, 1.0, 0.0, 0.0);

struct Material {
    bool mtoon = false;
    bool unlit = false;
    Color color = whiteRGBA;
    Color shade = white;
    Color emission = black;
    Color matcap = white;
    Color rim = black;
    Color outline = black;
    double roughness = 1.0;
    double metallic = 1.0;
    AlphaMode alphaMode = AlphaMode::Opaque;
    double cutoff = 0.5;
    Color gltfColor = whiteRGBA;
    Color gltfEmission = black;
    float emissiveStrength = 1.0f;
    Lighting lighting = vrm1Lighting;
    Lighting defaultLighting = vrm1Lighting;
    std::map<UvSlot, UvBaseline> uvBaselines;
};

struct Bind {
    NSUInteger index;
    Channel channel;
    Color target;
};

struct Descriptor {
    std::map<NSUInteger, Material> materials;
    std::map<std::string, std::vector<Bind>> expressions;
    std::map<std::string, std::vector<UvBind>> uvExpressions;
    std::optional<std::map<std::string, std::vector<UvBind>>> legacyUvExpressions;
    std::optional<std::map<std::string, std::vector<Bind>>> legacyColorExpressions;
    std::map<std::string, std::vector<UvBind>> vrm1UvExpressions;
};

using Labels = std::map<NSUInteger, std::string>;

// Custom MToon instances report UNLIT, so the writer mode is explicit instead of inferred.
enum class WriterMode { Ubershader, CustomMtoon };

struct Writer {
    virtual ~Writer() = default;
    virtual WriterMode mode() const { return WriterMode::Ubershader; }
    virtual std::string label() const = 0;
    virtual bool unlit() const = 0;
    virtual bool masked() const = 0;
    virtual bool hasParameter(const char *name) const = 0;
    virtual void setMatrix(const char *name, const Matrix &values) = 0;
    virtual void setScalar(const char *name, float value) = 0;
    virtual void setColor(const Parameter &value) = 0;
    virtual void setEmission(const Parameter &value) = 0;
    // Writes the first `count` (3 or 4) components of a float vector parameter.
    virtual void setVector(const char *name, const Parameter &value, size_t count) = 0;
    virtual void setMaskThreshold(float value) = 0;
};

inline NSDictionary *dictionary(id value) {
    return [value isKindOfClass:NSDictionary.class] ? (NSDictionary *)value : nil;
}

inline NSArray *array(id value) {
    return [value isKindOfClass:NSArray.class] ? (NSArray *)value : nil;
}

inline NSString *string(id value) {
    return [value isKindOfClass:NSString.class] ? (NSString *)value : nil;
}

inline std::string normalizeExpressionName(NSString *rawName) {
    NSString *name = [rawName stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    NSString *lower = name.lowercaseString;
    if ([lower isEqualToString:@"neutral"]) return "neutral";
    if ([lower isEqualToString:@"a"] || [lower isEqualToString:@"aa"]) return "aa";
    if ([lower isEqualToString:@"i"] || [lower isEqualToString:@"ih"]) return "ih";
    if ([lower isEqualToString:@"u"] || [lower isEqualToString:@"ou"]) return "ou";
    if ([lower isEqualToString:@"e"] || [lower isEqualToString:@"ee"]) return "ee";
    if ([lower isEqualToString:@"o"] || [lower isEqualToString:@"oh"]) return "oh";
    if ([lower isEqualToString:@"joy"] || [lower isEqualToString:@"happy"]) return "happy";
    if ([lower isEqualToString:@"angry"]) return "angry";
    if ([lower isEqualToString:@"fun"] || [lower isEqualToString:@"surprise"] || [lower isEqualToString:@"surprised"]) return "surprised";
    if ([lower isEqualToString:@"blink"]) return "blink";
    if ([lower isEqualToString:@"lookleft"]) return "lookLeft";
    if ([lower isEqualToString:@"lookright"]) return "lookRight";
    if ([lower isEqualToString:@"lookup"]) return "lookUp";
    if ([lower isEqualToString:@"lookdown"]) return "lookDown";
    // Preserve the existing C-string normalization used by the pose parser.
    return name.UTF8String ?: "";
}

inline std::string utf8Bytes(NSString *value) {
    const char *bytes = value.UTF8String;
    return bytes ? std::string(bytes, [value lengthOfBytesUsingEncoding:NSUTF8StringEncoding]) : std::string{};
}

inline std::optional<std::string> normalizeLegacyCustomName(NSString *rawName) {
    // The pose path uses C strings, so a name containing NUL cannot address a custom bind.
    if (utf8Bytes(rawName).find('\0') != std::string::npos) return std::nullopt;
    static NSCharacterSet *whitespace = []() {
        NSMutableCharacterSet *characters = [NSCharacterSet.whitespaceAndNewlineCharacterSet mutableCopy];
        [characters addCharactersInRange:NSMakeRange(0x1C, 4)];
        [characters addCharactersInRange:NSMakeRange(0x85, 1)];
        [characters addCharactersInRange:NSMakeRange(0x200B, 1)];
        return [characters copy];
    }();
    NSString *name = [rawName stringByTrimmingCharactersInSet:whitespace];
    if ([name.lowercaseString isEqualToString:@"unknown"]) return "unknown";
    return normalizeExpressionName(name);
}

inline std::optional<double> number(id value) {
    if (![value isKindOfClass:NSNumber.class] || CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID()) {
        return std::nullopt;
    }
    const double result = ((NSNumber *)value).doubleValue;
    return isFiniteFloat(result) ? std::optional<double>(result) : std::nullopt;
}

inline std::optional<Color> vectorValue(NSArray *values, NSUInteger size) {
    if (values.count != size) return std::nullopt;
    Color result{};
    for (NSUInteger i = 0; i < size; ++i) {
        auto value = number(values[i]);
        if (!value) return std::nullopt;
        result[i] = *value;
    }
    return result;
}

inline double srgbToLinear(double value) {
    return value <= 0.04045 ? value / 12.92 : std::pow((value + 0.055) / 1.055, 2.4);
}

inline std::optional<Color> legacyVector(NSArray *values, Channel channel) {
    const bool rgba = channel == Channel::Color;
    auto result = vectorValue(values, rgba || values.count == 4 ? 4 : 3);
    if (!result) return std::nullopt;
    if (!rgba) (*result)[3] = 0.0;
    if (rgba || channel == Channel::Shade) {
        for (NSUInteger i = 0; i < 3; ++i) {
            (*result)[i] = srgbToLinear((*result)[i]);
        }
    }
    return result;
}

inline std::optional<Color> customLegacyVector(NSArray *values, Channel channel) {
    auto result = legacyVector(values, channel);
    if (!result || (channel != Channel::Rim && channel != Channel::Emission && channel != Channel::Outline)) return result;
    for (size_t i = 0; i < 3; ++i) {
        (*result)[i] = srgbToLinear(channel == Channel::Outline ? sat((*result)[i]) : std::max(0.0, (*result)[i]));
        if (!isFiniteFloat((*result)[i])) return std::nullopt;
    }
    return result;
}

inline std::optional<UvTransform> readTransform(NSDictionary *row, bool includeRotation = true) {
    if (!row) return std::nullopt;
    UvTransform result;
    if (id rawScale = row[@"scale"]) {
        auto scale = vectorValue(array(rawScale), 2);
        if (!scale) return std::nullopt;
        result.scale = {(*scale)[0], (*scale)[1]};
    }
    if (id rawOffset = row[@"offset"]) {
        auto offset = vectorValue(array(rawOffset), 2);
        if (!offset) return std::nullopt;
        result.offset = {(*offset)[0], (*offset)[1]};
    }
    if (id rawRotation = includeRotation ? row[@"rotation"] : nil) {
        auto rotation = number(rawRotation);
        if (!rotation) return std::nullopt;
        result.rotation = *rotation;
    }
    return result;
}

inline UvTransform unityTransform(const Color &values, size_t scaleIndex, size_t offsetIndex) {
    const double sy = values[scaleIndex + 1];
    return {{values[scaleIndex], sy}, {values[offsetIndex], 1.0 - sy - values[offsetIndex + 1]}, 0.0};
}

inline std::optional<UvBind> legacyUvBind(NSUInteger index, NSDictionary *row) {
    NSString *property = string(row[@"propertyName"]);
    UvAxes axes = UvAxes::Both;
    if ([property hasSuffix:@"_S"]) axes = UvAxes::S;
    if ([property hasSuffix:@"_T"]) axes = UvAxes::T;
    if (axes != UvAxes::Both) property = [property substringToIndex:property.length - 2];

    UvScope scope;
    if ([property isEqualToString:@"_MainTex_ST"]) scope = UvScope::Main;
    else if ([property isEqualToString:@"_EmissionMap_ST"]) scope = UvScope::Emission;
    else return std::nullopt;
    auto values = vectorValue(array(row[@"targetValue"]), 4);
    if (!values) return std::nullopt;
    return UvBind{index, scope, unityTransform(*values, 0, 2), axes};
}

inline NSDictionary *texture(NSDictionary *material, NSString *key) {
    NSDictionary *info = dictionary(material[key]);
    auto index = number(info[@"index"]);
    return index && *index >= 0 && std::floor(*index) == *index ? info : nil;
}

inline std::map<UvSlot, UvBaseline> parseUvBaselines(NSDictionary *material, NSDictionary *legacy,
                                                   bool emissionBound, bool vrm1) {
    NSDictionary *pbr = dictionary(material[@"pbrMetallicRoughness"]);
    NSDictionary *specular = dictionary(dictionary(material[@"extensions"])[@"KHR_materials_pbrSpecularGlossiness"]);
    const std::array textures{
        texture(specular, @"diffuseTexture") ?: texture(pbr, @"baseColorTexture"),
        texture(material, @"emissiveTexture"),
        texture(material, @"normalTexture"),
        specular ? texture(specular, @"specularGlossinessTexture") : texture(pbr, @"metallicRoughnessTexture"),
        texture(material, @"occlusionTexture")
    };
    const bool legacyMtoon = [string(legacy[@"shader"]) isEqualToString:@"VRM/MToon"];
    NSDictionary *vectors = legacyMtoon ? dictionary(legacy[@"vectorProperties"]) : nil;
    const auto staticTransform = [vectors](NSString *name) -> std::optional<UvTransform> {
        if (auto st = vectorValue(array(vectors[[name stringByAppendingString:@"_ST"]]), 4)) {
            auto transform = unityTransform(*st, 0, 2);
            if (isFiniteFloat(transform.offset[1])) return transform;
        }
        if (auto st = vectorValue(array(vectors[name]), 4)) {
            auto transform = unityTransform(*st, 2, 0);
            if (isFiniteFloat(transform.offset[1])) return transform;
        }
        return std::nullopt;
    };
    const auto main = staticTransform(@"_MainTex"), emission = staticTransform(@"_EmissionMap");
    const bool shareEmission = legacyMtoon && !emission && !emissionBound;
    std::map<UvSlot, UvBaseline> result;
    for (size_t i = 0; i < textures.size(); ++i) {
        NSDictionary *info = textures[i];
        if (!info) continue;
        const auto slot = static_cast<UvSlot>(i);
        UvScope scope = UvScope::All;
        if (!vrm1) {
            if (slot == UvSlot::BaseColor || (legacyMtoon && slot == UvSlot::Normal)) scope = UvScope::Main;
            if (slot == UvSlot::Emissive) scope = shareEmission ? UvScope::Main : UvScope::Emission;
        }
        auto baseline = readTransform(dictionary(dictionary(info[@"extensions"])[@"KHR_texture_transform"]));
        if (!baseline && scope == UvScope::Main) baseline = main;
        if (!baseline && scope == UvScope::Emission) baseline = emission;
        result.emplace(slot, UvBaseline{baseline.value_or(UvTransform{}), scope});
    }
    return result;
}

// Use the loader's float multiplication for both the baseline and VRM 1.0 targets.
inline void scaleEmission(Color &value, float strength) {
    for (NSUInteger i = 0; i < 3; ++i) {
        const float base = isFiniteFloat(value[i])
                ? static_cast<float>(value[i])
                : (value[i] < 0.0 ? 0.0f : maxFloat);
        const float scaled = base * strength;
        value[i] = std::isfinite(scaled) ? std::clamp(scaled, 0.0f, maxFloat)
                : (scaled < 0.0f ? 0.0f : maxFloat);
    }
}

inline Material parseMaterial(NSDictionary *material, NSDictionary *legacy) {
    NSDictionary *pbr = dictionary(material[@"pbrMetallicRoughness"]);
    NSDictionary *extensions = dictionary(material[@"extensions"]);
    NSDictionary *mtoon = dictionary(extensions[@"VRMC_materials_mtoon"]);
    const bool legacyMtoon = [string(legacy[@"shader"]) isEqualToString:@"VRM/MToon"];
    NSDictionary *vectors = legacyMtoon ? dictionary(legacy[@"vectorProperties"]) : nil;
    NSDictionary *specularGlossiness = dictionary(extensions[@"KHR_materials_pbrSpecularGlossiness"]);
    const Color gltfColor = vectorValue(array(pbr[@"baseColorFactor"]), 4).value_or(whiteRGBA);
    const double strength = number(dictionary(extensions[@"KHR_materials_emissive_strength"])[@"emissiveStrength"]).value_or(1.0);

    Material result;
    if (strength >= 0.0 && isFiniteFloat(strength)) result.emissiveStrength = static_cast<float>(strength);
    result.mtoon = legacyMtoon || mtoon != nil;
    result.unlit = dictionary(extensions[@"KHR_materials_unlit"]) != nil;
    result.gltfColor = specularGlossiness
            ? vectorValue(array(specularGlossiness[@"diffuseFactor"]), 4).value_or(whiteRGBA)
            : gltfColor;
    result.gltfEmission = vectorValue(array(material[@"emissiveFactor"]), 3).value_or(black);
    scaleEmission(result.gltfEmission, result.emissiveStrength);
    result.color = legacyVector(array(vectors[@"_Color"]), Channel::Color).value_or(gltfColor);
    result.shade = legacyVector(array(vectors[@"_ShadeColor"]), Channel::Shade)
            .value_or(vectorValue(array(mtoon[@"shadeColorFactor"]), 3).value_or(white));
    result.emission = legacyVector(array(vectors[@"_EmissionColor"]), Channel::Emission).value_or(result.gltfEmission);
    result.matcap = vectorValue(array(mtoon[@"matcapFactor"]), 3).value_or(white);
    result.rim = legacyVector(array(vectors[@"_RimColor"]), Channel::Rim)
            .value_or(vectorValue(array(mtoon[@"parametricRimColorFactor"]), 3).value_or(black));
    result.outline = legacyVector(array(vectors[@"_OutlineColor"]), Channel::Outline)
            .value_or(vectorValue(array(mtoon[@"outlineColorFactor"]), 3).value_or(black));
    result.roughness = number(pbr[@"roughnessFactor"]).value_or(1.0);
    result.metallic = number(pbr[@"metallicFactor"]).value_or(1.0);
    if ([string(material[@"alphaMode"]) isEqualToString:@"MASK"]) result.alphaMode = AlphaMode::Mask;
    if ([string(material[@"alphaMode"]) isEqualToString:@"BLEND"]) result.alphaMode = AlphaMode::Blend;
    auto legacyCutoff = number(dictionary(legacy[@"floatProperties"])[@"_Cutoff"]);
    result.cutoff = legacyMtoon && legacyCutoff ? *legacyCutoff : number(material[@"alphaCutoff"]).value_or(0.5);
    NSDictionary *floats = dictionary(legacy[@"floatProperties"]);
    const auto legacyFloat = [floats](NSString *key, double fallback) { return number(floats[key]).value_or(fallback); };
    const auto modernFloat = [mtoon](NSString *key, double fallback) { return number(mtoon[key]).value_or(fallback); };
    result.defaultLighting = legacyMtoon ? vrm0Lighting : vrm1Lighting;
    result.lighting = legacyMtoon ? Lighting::legacy(
        legacyFloat(@"_ShadeShift", 0.0), legacyFloat(@"_ShadeToony", 0.9),
        legacyFloat(@"_IndirectLightIntensity", 0.1), legacyFloat(@"_RimFresnelPower", 1.0),
        legacyFloat(@"_RimLift", 0.0), legacyFloat(@"_RimLightingMix", 0.0)
    ) : Lighting{
        modernFloat(@"shadingShiftFactor", 0.0), modernFloat(@"shadingToonyFactor", 0.9),
        modernFloat(@"giEqualizationFactor", 0.9), modernFloat(@"parametricRimFresnelPowerFactor", 5.0),
        modernFloat(@"parametricRimLiftFactor", 0.0), modernFloat(@"rimLightingMixFactor", 1.0)
    };
    return result;
}

inline std::optional<Channel> bindChannel(NSString *name, bool legacy) {
    if ([name isEqualToString:legacy ? @"_Color" : @"color"]) return Channel::Color;
    if ([name isEqualToString:legacy ? @"_ShadeColor" : @"shadeColor"]) return Channel::Shade;
    if ([name isEqualToString:legacy ? @"_EmissionColor" : @"emissionColor"] ||
            (!legacy && [name isEqualToString:@"emissiveColor"])) return Channel::Emission;
    if (!legacy && [name isEqualToString:@"matcapColor"]) return Channel::Matcap;
    if ([name isEqualToString:legacy ? @"_RimColor" : @"rimColor"]) return Channel::Rim;
    if ([name isEqualToString:legacy ? @"_OutlineColor" : @"outlineColor"]) return Channel::Outline;
    return std::nullopt;
}

template<typename MaterialIndex>
inline void appendBinds(const Descriptor &descriptor, std::map<std::string, std::vector<Bind>> &expressions,
                        const std::string &name, NSArray *binds, bool legacy,
                        MaterialIndex materialIndex, bool customLegacy = false) {
    if (name.empty()) return;
    for (id rawBind in binds) {
        NSDictionary *bind = dictionary(rawBind);
        auto index = materialIndex(bind);
        auto channel = bindChannel(string(bind[legacy ? @"propertyName" : @"type"]), legacy);
        if (!index || !channel) continue;
        NSArray *values = array(bind[@"targetValue"]);
        auto target = customLegacy ? customLegacyVector(values, *channel) :
            (legacy ? legacyVector(values, *channel) : vectorValue(values, 4));
        if (!target) continue;
        if (*channel != Channel::Color) (*target)[3] = 0.0;
        if (!legacy && *channel == Channel::Emission) {
            scaleEmission(*target, descriptor.materials.at(*index).emissiveStrength);
        }
        expressions[name].push_back({*index, *channel, *target});
    }
}

template<typename MaterialIndex, typename ParseBind>
inline void appendUvBinds(std::map<std::string, std::vector<UvBind>> &expressions, const std::string &name, NSArray *rows,
                          MaterialIndex materialIndex, ParseBind parseBind) {
    if (name.empty()) return;
    for (id rawRow in rows) {
        NSDictionary *row = dictionary(rawRow);
        auto index = materialIndex(row);
        if (!index) continue;
        if (auto bind = parseBind(*index, row)) expressions[name].push_back(*bind);
    }
}

inline Descriptor parse(NSDictionary *root) {
    NSDictionary *extensions = dictionary(root[@"extensions"]);
    NSDictionary *vrm1 = dictionary(extensions[@"VRMC_vrm"]);
    NSDictionary *vrm0 = vrm1 ? nil : dictionary(extensions[@"VRM"]);
    const bool customLegacy = vrm0 && !extensions[@"VRMC_vrm"];
    NSArray *materials = array(root[@"materials"]);
    NSArray *legacy = array(vrm0[@"materialProperties"]);
    Descriptor result;
    if (customLegacy) {
        result.legacyColorExpressions.emplace();
        result.legacyUvExpressions.emplace();
    }
    std::unordered_map<std::string, std::vector<NSUInteger>> names, customNames;
    for (NSUInteger index = 0; index < materials.count; ++index) {
        NSDictionary *material = dictionary(materials[index]);
        if (!material) continue;
        NSDictionary *properties = index < legacy.count ? dictionary(legacy[index]) : nil;
        NSString *name = string(material[@"name"]);
        NSString *legacyName = string(properties[@"name"]);
        NSString *fallbackName = name ?: legacyName;
        if (vrm0 && fallbackName.length) names[utf8Bytes(fallbackName)].push_back(index);
        NSString *customName = name.length ? name : legacyName;
        if (customLegacy && customName.length) customNames[utf8Bytes(customName)].push_back(index);
        result.materials.emplace(index, parseMaterial(material, properties));
    }
    if (vrm1) {
        NSDictionary *expressionRoot = dictionary(vrm1[@"expressions"]);
        for (NSString *groupName in @[@"preset", @"custom"]) {
            NSDictionary *group = dictionary(expressionRoot[groupName]);
            std::map<std::string, NSString *> orderedKeys;
            for (NSString *key in group) orderedKeys.emplace(utf8Bytes(key), key);
            for (const auto &entry : orderedKeys) {
                NSString *rawName = entry.second;
                const auto name = normalizeExpressionName(rawName);
                NSDictionary *expression = dictionary(group[rawName]);
                const auto materialIndex = [&](NSDictionary *bind) -> std::optional<NSUInteger> {
                    auto index = number(bind[@"material"]);
                    if (!index || *index < 0 || *index >= materials.count || std::floor(*index) != *index ||
                            !result.materials.count(static_cast<NSUInteger>(*index))) return std::nullopt;
                    return static_cast<NSUInteger>(*index);
                };
                appendBinds(result, result.expressions, name, array(expression[@"materialColorBinds"]), false, materialIndex);
                appendUvBinds(result.uvExpressions, name, array(expression[@"textureTransformBinds"]), materialIndex,
                    [](NSUInteger index, NSDictionary *bind) -> std::optional<UvBind> {
                        auto target = readTransform(bind, false);
                        if (!target) return std::nullopt;
                        return UvBind{index, UvScope::All, *target, UvAxes::Both};
                    });
            }
        }
    } else {
        for (id rawGroup in array(dictionary(vrm0[@"blendShapeMaster"])[@"blendShapeGroups"])) {
            NSDictionary *group = dictionary(rawGroup);
            NSString *preset = string(group[@"presetName"]);
            NSString *custom = string(group[@"name"]);
            auto name = normalizeExpressionName(preset);
            if (name.empty() || name == "unknown") name = normalizeExpressionName(custom);
            const auto resolveName = [](const auto &indicesByName, NSDictionary *bind) -> std::optional<NSUInteger> {
                auto indices = indicesByName.find(utf8Bytes(string(bind[@"materialName"])));
                if (indices == indicesByName.end() || indices->second.size() != 1) return std::nullopt;
                return indices->second.front();
            };
            NSArray *rows = array(group[@"materialValues"]);
            if (name != "unknown") {
                const auto materialIndex = [&](NSDictionary *bind) { return resolveName(names, bind); };
                appendBinds(result, result.expressions, name, rows, true, materialIndex);
                appendUvBinds(result.uvExpressions, name, rows, materialIndex, legacyUvBind);
            }
            if (!customLegacy) continue;
            auto customName = normalizeLegacyCustomName(preset);
            if (customName && (customName->empty() || *customName == "unknown")) {
                customName = normalizeLegacyCustomName(custom);
            }
            if (!customName || customName->empty() || *customName == "unknown" || *customName == "neutral") continue;
            const auto customIndex = [&](NSDictionary *bind) { return resolveName(customNames, bind); };
            appendBinds(result, *result.legacyColorExpressions, *customName, rows, true, customIndex, true);
            appendUvBinds(*result.legacyUvExpressions, *customName, rows, customIndex,
                [](NSUInteger index, NSDictionary *bind) -> std::optional<UvBind> {
                    auto target = legacyUvBind(index, bind);
                    if (!target || !target->target.componentsFitFloat()) return std::nullopt;
                    return target;
                });
        }
    }
    if (vrm1) result.vrm1UvExpressions = result.uvExpressions;
    std::set<NSUInteger> independentEmission;
    for (const auto &expression : result.uvExpressions) {
        for (const auto &bind : expression.second) {
            if (bind.scope == UvScope::Emission) independentEmission.insert(bind.materialIndex);
        }
    }
    for (auto &entry : result.materials) {
        const auto index = entry.first;
        NSDictionary *properties = index < legacy.count ? dictionary(legacy[index]) : nil;
        entry.second.uvBaselines = parseUvBaselines(dictionary(materials[index]), properties,
                                                  independentEmission.count(index) != 0, vrm1 != nil);
    }
    for (auto it = result.uvExpressions.begin(); it != result.uvExpressions.end();) {
        auto &binds = it->second;
        binds.erase(std::remove_if(binds.begin(), binds.end(), [&](const UvBind &bind) {
            const auto &baselines = result.materials.at(bind.materialIndex).uvBaselines;
            return std::none_of(baselines.begin(), baselines.end(), [&](const auto &entry) {
                return entry.second.scope == bind.scope;
            });
        }), binds.end());
        if (binds.empty()) it = result.uvExpressions.erase(it);
        else ++it;
    }
    return result;
}

inline NSArray<NSMutableDictionary *> *invalidUvTransforms(NSDictionary *material) {
    NSDictionary *pbr = dictionary(material[@"pbrMetallicRoughness"]);
    NSDictionary *specular = dictionary(dictionary(material[@"extensions"])[@"KHR_materials_pbrSpecularGlossiness"]);
    const std::array infos{
        pbr[@"baseColorTexture"], pbr[@"metallicRoughnessTexture"],
        specular[@"diffuseTexture"], specular[@"specularGlossinessTexture"],
        material[@"normalTexture"], material[@"emissiveTexture"], material[@"occlusionTexture"]
    };
    NSMutableArray<NSMutableDictionary *> *invalid = [NSMutableArray array];
    for (id info : infos) {
        auto *extensions = (NSMutableDictionary *)dictionary(dictionary(info)[@"extensions"]);
        id transform = extensions[@"KHR_texture_transform"];
        if (transform && !readTransform(dictionary(transform))) [invalid addObject:extensions];
    }
    return invalid;
}

// The renderer calls this on its mutable GLB JSON after resolving original legacy names.
inline Labels assignLabels(NSMutableDictionary *root, const Descriptor &descriptor) {
    NSArray *materials = array(root[@"materials"]);
    std::set<std::string> used;
    for (id rawMaterial in materials) {
        NSString *name = string(dictionary(rawMaterial)[@"name"]);
        if (name.UTF8String) used.emplace(name.UTF8String);
    }
    std::set<NSUInteger> affected;
    for (const auto &entry : descriptor.materials) {
        if (entry.second.mtoon) affected.insert(entry.first);
    }
    for (const auto &expression : descriptor.expressions) {
        for (const Bind &bind : expression.second) affected.insert(bind.index);
    }
    for (const auto &expression : descriptor.uvExpressions) {
        for (const UvBind &bind : expression.second) affected.insert(bind.materialIndex);
    }
    Labels labels;
    for (NSUInteger index : affected) {
        const std::string stem = "__mlc_vrm_mat_" + std::to_string(index);
        std::string label = stem;
        size_t suffix = 0;
        while (!used.insert(label).second) label = stem + "_" + std::to_string(++suffix);
        auto *material = (NSMutableDictionary *)materials[index];
        material[@"name"] = [NSString stringWithUTF8String:label.c_str()];
        labels.emplace(index, std::move(label));
    }
    return labels;
}

// Copy containers only when a material needs both its authored and sanitized values.
inline id copyJsonContainers(id value) {
    if (NSDictionary *object = dictionary(value)) {
        NSMutableDictionary *copy = [NSMutableDictionary dictionaryWithCapacity:object.count];
        for (id key in object) copy[key] = copyJsonContainers(object[key]);
        return copy;
    }
    if (NSArray *items = array(value)) {
        NSMutableArray *copy = [NSMutableArray arrayWithCapacity:items.count];
        for (id item in items) [copy addObject:copyJsonContainers(item)];
        return copy;
    }
    return value;
}

// Keep the authored material data for planning, and sanitize only the tree passed to Filament.
inline NSDictionary *sourceForCustomSwap(NSMutableDictionary *root, const Labels &labels) {
    NSArray *materials = array(root[@"materials"]);
    NSMutableArray *authoredMaterials = nil;
    for (const auto &entry : labels) {
        NSDictionary *material = dictionary(materials[entry.first]);
        NSArray<NSMutableDictionary *> *invalid = invalidUvTransforms(material);
        if (invalid.count == 0) continue;
        if (!authoredMaterials) authoredMaterials = [materials mutableCopy];
        authoredMaterials[entry.first] = copyJsonContainers(material);
        for (NSMutableDictionary *extensions in invalid) {
            auto *transform = (NSMutableDictionary *)dictionary(extensions[@"KHR_texture_transform"]);
            if (transform) {
                [transform removeObjectsForKeys:@[@"scale", @"offset", @"rotation"]];
            } else {
                [extensions removeObjectForKey:@"KHR_texture_transform"];
            }
        }
    }
    if (!authoredMaterials) return root;
    NSMutableDictionary *authored = [root mutableCopy];
    authored[@"materials"] = authoredMaterials;
    return authored;
}

// MARK: - Custom MToon shader swap (PR 3B)
//
// Pure eligibility, uniform, texture-source, and GLB bounds logic for the custom MToon swap. Every
// rejection is a stable reason code shared with Android through vrm/mtoon-custom-swap.json.

enum class Variant { Opaque, Masked, Fade };
inline constexpr std::array variantNames{"opaque", "masked", "fade"};

enum class TextureSlot { BaseColor, ShadeMultiply, ShadingShift, Emissive, RimMultiply, Matcap, Normal, OutlineWidth };
inline constexpr std::array surfaceTextureSlotParameters{
    "baseColorMap", "shadeMultiplyMap", "shadingShiftMap", "emissiveMap", "rimMultiplyMap", "matcapMap", "normalMap"
};
inline constexpr std::array outlineTextureSlotParameters{"outlineWidthMultiplyMap"};
inline constexpr std::array textureSlotParameters{
    surfaceTextureSlotParameters[0], surfaceTextureSlotParameters[1], surfaceTextureSlotParameters[2],
    surfaceTextureSlotParameters[3], surfaceTextureSlotParameters[4], surfaceTextureSlotParameters[5],
    surfaceTextureSlotParameters[6], outlineTextureSlotParameters[0]
};
inline constexpr bool textureSlotSrgb(TextureSlot slot) {
    return slot != TextureSlot::ShadingShift && slot != TextureSlot::Normal && slot != TextureSlot::OutlineWidth;
}

// Enumerator order and names match Filament's TextureSampler enums; codes are the glTF sampler values.
enum class Wrap { Repeat, ClampToEdge, MirroredRepeat };
enum class MagFilter { Nearest, Linear };
enum class MinFilter {
    Nearest, Linear, NearestMipmapNearest, LinearMipmapNearest, NearestMipmapLinear, LinearMipmapLinear
};
inline constexpr std::array<NSUInteger, 3> wrapCodes{10497, 33071, 33648};
inline constexpr std::array wrapNames{"REPEAT", "CLAMP_TO_EDGE", "MIRRORED_REPEAT"};
inline constexpr std::array<NSUInteger, 2> magFilterCodes{9728, 9729};
inline constexpr std::array magFilterNames{"NEAREST", "LINEAR"};
inline constexpr std::array<NSUInteger, 6> minFilterCodes{9728, 9729, 9984, 9985, 9986, 9987};
inline constexpr std::array minFilterNames{
    "NEAREST", "LINEAR", "NEAREST_MIPMAP_NEAREST", "LINEAR_MIPMAP_NEAREST", "NEAREST_MIPMAP_LINEAR",
    "LINEAR_MIPMAP_LINEAR"
};
inline constexpr bool mipmapped(MinFilter filter) { return static_cast<int>(filter) >= 2; }

struct Sampler {
    Wrap wrapS = Wrap::Repeat;
    Wrap wrapT = Wrap::Repeat;
    MagFilter magFilter = MagFilter::Linear;
    MinFilter minFilter = MinFilter::LinearMipmapLinear;
};

struct TextureKey {
    NSUInteger image;
    bool srgb;
    bool operator<(const TextureKey &other) const { return std::tie(image, srgb) < std::tie(other.image, other.srgb); }
};

struct TextureBinding {
    TextureSlot slot;
    NSUInteger image;
    Sampler sampler;
    TextureKey key() const { return {image, textureSlotSrgb(slot)}; }
};

// A byte range inside `data`, which owns (or retains) the storage.
struct ImageBytes {
    NSData *data = nil;
    NSUInteger offset = 0;
    NSUInteger length = 0;
    std::string mimeType;
    std::string source;
    const uint8_t *bytes() const { return static_cast<const uint8_t *>(data.bytes) + offset; }
};

struct GlbBin {
    NSData *data = nil;
    NSUInteger offset = 0;
    NSUInteger length = 0;
};

struct Outline {
    float width = 0;
    bool screen = false;
    bool legacy = false;
    float maxDistance = 1;
    std::array<float, 3> color{};
    float mix = 1;
};

struct CustomMaterial {
    NSUInteger materialIndex = 0;
    std::string label;
    Variant variant = Variant::Opaque;
    std::optional<float> maskThreshold;
    bool doubleSided = false;
    std::map<std::string, std::vector<float>> uniforms;
    std::vector<TextureBinding> textures;
    std::map<UvSlot, UvBaseline> uvBaselines;
    std::optional<Outline> outline;
    std::string outlineLabel;
};

struct SwapPlan {
    NSUInteger sourceMaterialCount = 0;
    std::map<NSUInteger, CustomMaterial> eligible;
    std::map<NSUInteger, std::string> rejected;
    std::map<NSUInteger, ImageBytes> images;

    /** Unique GPU textures keyed by (image, sRGB); the value is whether any use samples mipmaps. */
    static std::map<TextureKey, bool> textureRequests(const std::map<NSUInteger, CustomMaterial> &materials) {
        std::map<TextureKey, bool> requests;
        for (const auto &entry : materials) {
            for (const auto &binding : entry.second.textures) {
                requests[binding.key()] |= mipmapped(binding.sampler.minFilter);
            }
        }
        return requests;
    }
    std::map<TextureKey, bool> textureRequests() const { return textureRequests(eligible); }
};

template<typename Renderable>
struct LivePrimitive {
    Renderable renderable;
    size_t primitive;
    std::string name;
};

inline constexpr uint64_t textureBudgetBytes = 32ull * 1024ull * 1024ull;

inline std::array<float, 3> lightDirection() {
    const double length = std::sqrt(0.35 * 0.35 + 0.85 * 0.85 + 0.45 * 0.45);
    return {static_cast<float>(0.35 / length), static_cast<float>(0.85 / length), static_cast<float>(0.45 / length)};
}
inline constexpr std::array<float, 3> lightColor{1.0f, 1.0f, 1.0f};
inline constexpr std::array<float, 3> ambientSkyColor{
    static_cast<float>(28000.0 / 75000.0), static_cast<float>(28000.0 / 75000.0), static_cast<float>(28000.0 / 75000.0)
};
inline constexpr std::array<float, 3> ambientGroundColor{0.0f, 0.0f, 0.0f};

inline uint32_t mipLevels(uint32_t width, uint32_t height) {
    uint32_t size = std::max({width, height, 1u}), levels = 0;
    while (size) { ++levels; size >>= 1; }
    return levels;
}

inline uint64_t textureBytes(uint32_t width, uint32_t height, uint32_t levels) {
    uint64_t total = 0;
    for (uint32_t level = 0; level < levels && level < 32; ++level) {
        total += std::max<uint64_t>(1, width >> level) * std::max<uint64_t>(1, height >> level) * 4;
    }
    return total;
}

/** Locates the GLB BIN chunk with unsigned, overflow-free bounds checks. */
inline std::optional<GlbBin> locateGlbBin(NSData *data) {
    const uint64_t size = data.length;
    if (size < 20) return std::nullopt;
    const auto *bytes = static_cast<const uint8_t *>(data.bytes);
    const auto read = [bytes](uint64_t offset) {
        uint32_t value = 0;
        std::memcpy(&value, bytes + offset, sizeof(value));
        return CFSwapInt32LittleToHost(value);
    };
    if (read(0) != 0x46546C67u || read(4) != 2u) return std::nullopt;
    const uint64_t declared = read(8);
    if (declared < 20 || declared > size || read(16) != 0x4E4F534Au) return std::nullopt;
    const uint64_t binHeader = 20ull + read(12);
    if (binHeader + 8 > declared || read(binHeader + 4) != 0x004E4942u) return std::nullopt;
    const uint64_t binLength = read(binHeader);
    if (binHeader + 8 + binLength > declared) return std::nullopt;
    return GlbBin{data, static_cast<NSUInteger>(binHeader + 8), static_cast<NSUInteger>(binLength)};
}

/** Strict canonical RFC 4648 base64 (padding required, no whitespace). */
inline NSData *decodeBase64(const std::string &text) {
    if (text.empty() || text.size() % 4 != 0) return nil;
    const size_t padding = text.size() >= 2 && text.compare(text.size() - 2, 2, "==") == 0 ? 2
        : text.back() == '=' ? 1 : 0;
    NSMutableData *output = [NSMutableData dataWithLength:text.size() / 4 * 3 - padding];
    auto *bytes = static_cast<uint8_t *>(output.mutableBytes);
    static constexpr char alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    uint32_t buffer = 0, bits = 0;
    size_t written = 0;
    for (size_t i = 0; i < text.size() - padding; ++i) {
        const char *found = text[i] ? std::strchr(alphabet, text[i]) : nullptr;
        if (!found) return nil;
        buffer = (buffer << 6) | static_cast<uint32_t>(found - alphabet);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            if (written >= output.length) return nil;
            bytes[written++] = static_cast<uint8_t>(buffer >> bits);
            buffer &= (1u << bits) - 1u;
        }
    }
    return buffer == 0 && written == output.length ? output : nil;
}

/**
 * Restores every original binding (newest first) and frees custom resources only if all restores succeeded.
 * On any failure a replacement may still be bound to a live renderable, so nothing is freed and the caller
 * must keep the swap owned by the model until after destroyAsset. Returns whether resources were freed.
 */
template<typename Binding, typename Restore, typename Release>
inline bool rollbackCustomBindings(const std::vector<Binding> &bindings, Restore restore, Release release) {
    bool restored = true;
    for (auto binding = bindings.rbegin(); binding != bindings.rend(); ++binding) {
        try {
            if (!restore(*binding)) restored = false;
        } catch (...) {
            restored = false;
        }
    }
    if (restored) release();
    return restored;
}

/** Groups live renderable primitives by eligible material, matching original instance names exactly. */
template<typename Renderable>
inline std::map<NSUInteger, std::vector<LivePrimitive<Renderable>>> matchLivePrimitives(
        const std::vector<LivePrimitive<Renderable>> &live, const SwapPlan &plan) {
    std::unordered_map<std::string, NSUInteger> indexByLabel;
    for (const auto &entry : plan.eligible) indexByLabel.emplace(entry.second.label, entry.first);
    std::map<NSUInteger, std::vector<LivePrimitive<Renderable>>> result;
    for (const auto &primitive : live) {
        const auto found = indexByLabel.find(primitive.name);
        if (found != indexByLabel.end()) result[found->second].push_back(primitive);
    }
    return result;
}

namespace swap_detail {

struct Rejection {
    const char *reason;
};

[[noreturn]] inline void reject(const char *reason) { throw Rejection{reason}; }

inline bool isBoolean(id value) {
    return [value isKindOfClass:NSNumber.class] && CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID();
}

/** A non-negative integral JSON number below `limit`. */
inline std::optional<NSUInteger> index(id value, double limit) {
    const auto result = number(value);
    if (!result || *result < 0.0 || std::floor(*result) != *result || *result >= limit) return std::nullopt;
    return static_cast<NSUInteger>(*result);
}

inline constexpr double intLimit = 2147483647.0;

/** A non-negative integral byte count/offset that fits a signed 32-bit size (Android's array limit). */
inline std::optional<uint64_t> byteSize(id value) {
    const auto result = number(value);
    if (!result || *result < 0.0 || std::floor(*result) != *result || *result > intLimit) return std::nullopt;
    return static_cast<uint64_t>(*result);
}

inline NSDictionary *optionalObject(NSDictionary *owner, NSString *key) {
    id value = owner[key];
    if (!value) return nil;
    NSDictionary *result = dictionary(value);
    if (!result) reject("malformed-material");
    return result;
}

inline double scalar(NSDictionary *owner, NSString *key, double fallback) {
    id value = owner[key];
    if (!value) return fallback;
    const auto result = number(value);
    if (!result) reject("malformed-material");
    return *result;
}

inline NSUInteger integer(NSDictionary *owner, NSString *key, NSUInteger fallback) {
    id value = owner[key];
    if (!value) return fallback;
    const auto result = index(value, intLimit);
    if (!result) reject("malformed-material");
    return *result;
}

inline std::vector<double> factor(NSDictionary *owner, NSString *key, std::vector<double> fallback) {
    id raw = owner[key];
    if (!raw) return fallback;
    NSArray *values = array(raw);
    if (!values || values.count != fallback.size()) reject("malformed-material");
    for (NSUInteger i = 0; i < values.count; ++i) {
        const auto value = number(values[i]);
        if (!value) reject("malformed-material");
        fallback[i] = *value;
    }
    return fallback;
}

inline NSDictionary *textureInfo(NSDictionary *owner, NSString *key) {
    id value = owner[key];
    if (!value) return nil;
    NSDictionary *result = dictionary(value);
    if (!result) reject("invalid-texture");
    return result;
}

inline std::vector<float> floats(const std::vector<double> &values) {
    std::vector<float> result;
    for (double value : values) result.push_back(static_cast<float>(value));
    return result;
}

inline std::vector<double> clamped(std::vector<double> values) {
    for (double &value : values) value = std::clamp(value, 0.0, 1.0);
    return values;
}

inline const char *modelRejection(NSDictionary *root) {
    NSDictionary *extensions = dictionary(root[@"extensions"]);
    if (extensions[@"VRMC_vrm"]) {
        if (![string(dictionary(extensions[@"VRMC_vrm"])[@"specVersion"]) isEqualToString:@"1.0"]) return "vrm-spec-version";
    } else if (!dictionary(extensions[@"VRM"])) return "vrm-spec-version";
    bool variants = extensions[@"KHR_materials_variants"] != nil;
    for (id mesh in array(root[@"meshes"])) {
        for (id primitive in array(dictionary(mesh)[@"primitives"])) {
            if (dictionary(dictionary(primitive)[@"extensions"])[@"KHR_materials_variants"]) variants = true;
        }
    }
    if (variants) return "material-variants";
    bool lights = extensions[@"KHR_lights_punctual"] != nil;
    for (id node in array(root[@"nodes"])) {
        if (dictionary(dictionary(node)[@"extensions"])[@"KHR_lights_punctual"]) lights = true;
    }
    return lights ? "lights-punctual" : nullptr;
}

inline bool usesMainUv(TextureSlot slot) {
    return slot != TextureSlot::Emissive && slot != TextureSlot::Matcap;
}

inline void checkNormalUv(const UvTransform &main, UvScope scope, const std::vector<UvBind> &uvBinds) {
    if (main.rotation != 0.0 || main.scale[0] <= 0.0 || main.scale[1] <= 0.0) reject("texture-transform");
    for (const auto &bind : uvBinds) {
        if (bind.scope != scope) continue;
        if ((bind.axes != UvAxes::T && bind.target.scale[0] < 0.0) ||
            (bind.axes != UvAxes::S && bind.target.scale[1] < 0.0)) reject("texture-transform");
    }
}

inline std::optional<UvTransform> checkTextureInfo(NSDictionary *info, bool transformable) {
    if (integer(info, @"texCoord", 0) != 0) reject("tex-coord");
    NSDictionary *extensions = optionalObject(info, @"extensions");
    if (!extensions) return std::nullopt;
    for (id key in extensions) {
        if (![key isEqual:@"KHR_texture_transform"]) reject("texture-extension");
    }
    NSDictionary *transform = optionalObject(extensions, @"KHR_texture_transform");
    if (!transform) return std::nullopt;
    if (integer(transform, @"texCoord", 0) != 0) reject("tex-coord");
    const auto values = readTransform(transform);
    if (!values) reject("malformed-material");
    if (!transformable && !values->matches(UvTransform{})) reject("texture-transform");
    return values;
}

template<typename Enum, size_t Count>
inline Enum samplerCode(NSDictionary *row, NSString *key, const std::array<NSUInteger, Count> &codes, Enum fallback) {
    if (!row[key]) return fallback;
    const auto value = index(row[key], intLimit);
    if (!value) reject("invalid-sampler");
    for (size_t i = 0; i < Count; ++i) {
        if (codes[i] == *value) return static_cast<Enum>(i);
    }
    reject("invalid-sampler");
}

inline ImageBytes resolveImage(NSDictionary *root, NSUInteger imageIndex, const std::optional<GlbBin> &bin) {
    NSArray *images = array(root[@"images"]);
    NSDictionary *image = imageIndex < images.count ? dictionary(images[imageIndex]) : nil;
    if (!image) reject("invalid-image");
    id uri = image[@"uri"];
    const bool hasView = image[@"bufferView"] != nil;
    if ((uri == nil) == !hasView) reject("invalid-image");
    id declaredMime = image[@"mimeType"];
    ImageBytes resolved;
    if (uri) {
        NSString *text = string(uri);
        if (!text) reject("invalid-image");
        if (![text hasPrefix:@"data:"]) reject("image-uri");
        NSString *mime = nil;
        NSString *payload = nil;
        for (NSString *candidate in @[@"image/png", @"image/jpeg"]) {
            NSString *prefix = [NSString stringWithFormat:@"data:%@;base64,", candidate];
            if ([text hasPrefix:prefix]) {
                mime = candidate;
                payload = [text substringFromIndex:prefix.length];
                break;
            }
        }
        if (!mime) reject("image-data-uri");
        NSData *bytes = decodeBase64(utf8Bytes(payload));
        if (!bytes) reject("image-data-uri");
        if (declaredMime && ![declaredMime isEqual:mime]) reject("image-mime");
        resolved = {bytes, 0, bytes.length, mime.UTF8String, "data-uri"};
    } else {
        NSString *mime = string(declaredMime);
        if (![mime isEqualToString:@"image/png"] && ![mime isEqualToString:@"image/jpeg"]) reject("image-mime");
        NSArray *views = array(root[@"bufferViews"]);
        const auto viewIndex = index(image[@"bufferView"], views.count);
        NSDictionary *view = viewIndex ? dictionary(views[*viewIndex]) : nil;
        if (!view) reject("buffer-bounds");
        const auto bufferIndex = index(view[@"buffer"], intLimit);
        if (!bufferIndex || *bufferIndex != 0) reject("buffer-bounds");
        NSArray *buffers = array(root[@"buffers"]);
        NSDictionary *buffer = buffers.count > 0 ? dictionary(buffers[0]) : nil;
        if (!buffer || buffer[@"uri"] || !bin) reject("buffer-bounds");
        const auto bufferLength = byteSize(buffer[@"byteLength"]);
        if (!bufferLength) reject("buffer-bounds");
        uint64_t offset = 0;
        if (view[@"byteOffset"]) {
            const auto value = byteSize(view[@"byteOffset"]);
            if (!value) reject("buffer-bounds");
            offset = *value;
        }
        const auto length = byteSize(view[@"byteLength"]);
        if (!length) reject("buffer-bounds");
        if (*bufferLength > bin->length || *length == 0 || offset + *length > *bufferLength) reject("buffer-bounds");
        resolved = {bin->data, static_cast<NSUInteger>(bin->offset + offset), static_cast<NSUInteger>(*length),
            mime.UTF8String, "bufferView"};
    }
    static constexpr uint8_t png[] = {0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A};
    static constexpr uint8_t jpeg[] = {0xFF, 0xD8, 0xFF};
    const bool isPng = resolved.mimeType == "image/png";
    const size_t magicSize = isPng ? sizeof(png) : sizeof(jpeg);
    if (resolved.length < magicSize || std::memcmp(resolved.bytes(), isPng ? png : jpeg, magicSize) != 0) {
        reject("image-signature");
    }
    return resolved;
}

inline TextureBinding resolveTexture(NSDictionary *root, TextureSlot slot, NSDictionary *info,
                                     const std::optional<GlbBin> &bin, std::map<NSUInteger, ImageBytes> &images) {
    NSArray *textures = array(root[@"textures"]);
    const auto textureIndex = index(info[@"index"], textures.count);
    NSDictionary *texture = textureIndex ? dictionary(textures[*textureIndex]) : nil;
    if (!texture) reject("invalid-texture");
    id extensions = texture[@"extensions"];
    if (extensions && (!dictionary(extensions) || dictionary(extensions).count > 0)) reject("texture-extension");
    const auto image = index(texture[@"source"], array(root[@"images"]).count);
    if (!image) reject("invalid-texture");
    Sampler sampler;
    if (texture[@"sampler"]) {
        NSArray *samplers = array(root[@"samplers"]);
        const auto samplerIndex = index(texture[@"sampler"], samplers.count);
        NSDictionary *row = samplerIndex ? dictionary(samplers[*samplerIndex]) : nil;
        if (!row) reject("invalid-sampler");
        sampler.wrapS = samplerCode(row, @"wrapS", wrapCodes, Wrap::Repeat);
        sampler.wrapT = samplerCode(row, @"wrapT", wrapCodes, Wrap::Repeat);
        sampler.magFilter = samplerCode(row, @"magFilter", magFilterCodes, MagFilter::Linear);
        sampler.minFilter = samplerCode(row, @"minFilter", minFilterCodes, MinFilter::LinearMipmapLinear);
    }
    if (!images.count(*image)) images.emplace(*image, resolveImage(root, *image, bin));
    return {slot, *image, sampler};
}

inline void checkGeometry(NSDictionary *root, NSUInteger materialIndex, bool pinned) {
    NSArray *accessors = array(root[@"accessors"]);
    const NSUInteger accessorCount = accessors.count;
    bool referenced = false;
    for (id mesh in array(root[@"meshes"])) {
        for (id rawPrimitive in array(dictionary(mesh)[@"primitives"])) {
            NSDictionary *primitive = dictionary(rawPrimitive);
            if (!primitive || !primitive[@"material"]) continue;
            const auto material = index(primitive[@"material"], intLimit);
            if (!material || *material != materialIndex) continue;
            referenced = true;
            if (primitive[@"mode"]) {
                const auto mode = index(primitive[@"mode"], intLimit);
                if (!mode || *mode != 4) reject("primitive-mode");
            }
            NSDictionary *attributes = dictionary(primitive[@"attributes"]);
            if (!attributes) reject("missing-attribute");
            const auto position = index(attributes[@"POSITION"], accessorCount);
            const auto normal = index(attributes[@"NORMAL"], accessorCount);
            const auto uv = index(attributes[@"TEXCOORD_0"], accessorCount);
            if (!position || !normal || !uv) reject("missing-attribute");
            if (*position == *normal || *position == *uv || *normal == *uv) reject("invalid-attribute");
            for (const auto &[accessor, type] : {std::pair{*position, @"VEC3"}, std::pair{*normal, @"VEC3"},
                                                 std::pair{*uv, @"VEC2"}}) {
                if (![string(dictionary(accessors[accessor])[@"type"]) isEqualToString:type]) reject("invalid-attribute");
            }
            if (pinned) continue;
            for (id key in attributes) {
                NSString *name = string(key);
                if ([name hasPrefix:@"TEXCOORD_"] && ![name isEqualToString:@"TEXCOORD_0"]) reject("extra-uv-set");
            }
        }
    }
    if (!referenced) reject("unreferenced");
}

inline NSDictionary *checkMaterialFeatures(NSDictionary *material, NSDictionary *extensions) {
    NSDictionary *pbr = optionalObject(material, @"pbrMetallicRoughness");
    if (material[@"occlusionTexture"]) reject("occlusion-texture");
    if (pbr[@"metallicRoughnessTexture"]) reject("metallic-roughness-texture");
    static NSSet *allowedExtensions = [NSSet setWithArray:@[
        @"VRMC_materials_mtoon", @"KHR_materials_unlit", @"KHR_materials_emissive_strength"
    ]];
    for (id key in extensions) {
        if (![allowedExtensions containsObject:key]) reject("material-extension");
    }
    return pbr;
}

inline std::optional<float> maskThreshold(Variant variant, double cutoff) {
    if (variant != Variant::Masked) return std::nullopt;
    return static_cast<float>(std::clamp(cutoff, 0.0, 1.0));
}

inline std::map<std::string, std::vector<float>> uniforms(
        const std::vector<double> &color, const std::vector<double> &shade, std::vector<double> emission,
        const std::vector<double> &matcap, const std::vector<double> &rim, const std::vector<double> &shading,
        const std::vector<double> &rimParams, double normalScale, const std::map<UvSlot, UvBaseline> &uv) {
    for (double &value : emission) value = std::clamp(value, 0.0, static_cast<double>(maxFloat));
    const auto uvMatrix = [&uv](UvSlot slot) {
        const auto found = uv.find(slot);
        const auto values = (found == uv.end() ? UvTransform{} : found->second.transform).customMatrix();
        return std::vector<float>(values.begin(), values.end());
    };
    const auto vector3 = [](const std::array<float, 3> &values) { return std::vector<float>(values.begin(), values.end()); };
    return {
        {"baseColorFactor", floats(color)},
        {"shadeColorFactor", floats(shade)},
        {"emissiveFactor", floats(emission)},
        {"matcapFactor", floats(matcap)},
        {"parametricRimColorFactor", floats(rim)},
        {"shadingParams", floats(shading)},
        {"rimParams", floats(rimParams)},
        {"normalScale", floats({normalScale})},
        {"lightDirection", vector3(lightDirection())},
        {"lightColor", vector3(lightColor)},
        {"ambientSkyColor", vector3(ambientSkyColor)},
        {"ambientGroundColor", vector3(ambientGroundColor)},
        {"baseColorUvMatrix", uvMatrix(UvSlot::BaseColor)},
        {"emissiveUvMatrix", uvMatrix(UvSlot::Emissive)}
    };
}

inline double outlineScalar(NSDictionary *owner, NSString *key, double fallback, const char *reason) {
    if (!owner[key]) return fallback;
    const auto value = number(owner[key]);
    if (!value) reject(reason);
    return *value;
}

inline bool normalized(double value) { return value >= 0.0 && value <= 1.0; }

inline std::optional<Outline> modernOutline(NSDictionary *mtoon) {
    id mode = mtoon[@"outlineWidthMode"] ?: @"none";
    const bool screen = [mode isEqual:@"screenCoordinates"];
    const bool enabled = screen || [mode isEqual:@"worldCoordinates"];
    if (!enabled && ![mode isEqual:@"none"]) reject("outline-mode");
    const double width = outlineScalar(mtoon, @"outlineWidthFactor", 0, "outline-width");
    if (width < 0) reject("outline-width");
    const auto color = factor(mtoon, @"outlineColorFactor", {0, 0, 0});
    const double mix = scalar(mtoon, @"outlineLightingMixFactor", 1);
    if (!normalized(mix) || !std::all_of(color.begin(), color.end(), normalized)) reject("malformed-material");
    if (!enabled || static_cast<float>(width) == 0) return std::nullopt;
    return Outline{static_cast<float>(width), screen, false, 1,
        {static_cast<float>(color[0]), static_cast<float>(color[1]), static_cast<float>(color[2])},
        static_cast<float>(mix)};
}

inline NSUInteger legacyOutlineMode(NSDictionary *values, NSString *key, NSUInteger maxMode,
                                    std::optional<NSUInteger> keywordMode, const char *reason) {
    if (!values[key]) return keywordMode.value_or(0);
    const auto mode = index(values[key], maxMode + 1);
    if (!mode || (keywordMode && *mode != *keywordMode)) reject(reason);
    return *mode;
}

inline std::optional<Outline> legacyOutline(NSDictionary *values, NSDictionary *vectors, NSDictionary *keywords) {
    const bool world = [keywords[@"MTOON_OUTLINE_WIDTH_WORLD"] boolValue];
    const bool screen = [keywords[@"MTOON_OUTLINE_WIDTH_SCREEN"] boolValue];
    if (world && screen) reject("outline-mode");
    const auto widthMode = legacyOutlineMode(values, @"_OutlineWidthMode", 2,
        world || screen ? std::optional<NSUInteger>(screen ? 2 : 1) : std::nullopt, "outline-mode");
    const bool fixed = [keywords[@"MTOON_OUTLINE_COLOR_FIXED"] boolValue];
    const bool mixed = [keywords[@"MTOON_OUTLINE_COLOR_MIXED"] boolValue];
    if (fixed && mixed) reject("outline-color-mode");
    const auto colorMode = legacyOutlineMode(values, @"_OutlineColorMode", 1,
        fixed || mixed ? std::optional<NSUInteger>(mixed ? 1 : 0) : std::nullopt, "outline-color-mode");
    const double width = outlineScalar(values, @"_OutlineWidth", 0.5, "outline-width");
    if (width < 0) reject("outline-width");
    const double distance = outlineScalar(values, @"_OutlineScaledMaxDistance", 1, "outline-distance");
    const double cull = outlineScalar(values, @"_OutlineCullMode", 1, "outline-cull-mode");
    const double mix = scalar(values, @"_OutlineLightingMix", 1);
    if (!normalized(mix)) reject("malformed-material");
    const auto color = customLegacyVector(array(vectors[@"_OutlineColor"]), Channel::Outline).value_or(black);
    const float scaledWidth = static_cast<float>(width * (widthMode == 2 ? 0.005 : 0.01));
    if (widthMode == 0 || scaledWidth == 0) return std::nullopt;
    if (widthMode == 2 && static_cast<float>(distance) <= 0) reject("outline-distance");
    if (cull != 1) reject("outline-cull-mode");
    return Outline{scaledWidth, widthMode == 2, true, static_cast<float>(distance),
        {static_cast<float>(color[0]), static_cast<float>(color[1]), static_cast<float>(color[2])},
        colorMode == 0 ? 0.0f : static_cast<float>(mix)};
}

inline CustomMaterial planMaterial(NSDictionary *root, NSUInteger index, NSDictionary *material, const std::string *label,
                                   const Material *descriptor, const std::vector<UvBind> &uvBinds, const std::optional<GlbBin> &bin,
                                   std::map<NSUInteger, ImageBytes> &images) {
    NSDictionary *extensions = optionalObject(material, @"extensions");
    NSDictionary *mtoon = dictionary(extensions[@"VRMC_materials_mtoon"]);
    if (!mtoon) reject("not-mtoon");
    if (![string(mtoon[@"specVersion"]) isEqualToString:@"1.0"]) reject("mtoon-spec-version");
    if (!label || !descriptor) reject("unlabeled");
    Variant variant;
    id alphaMode = material[@"alphaMode"];
    if (!alphaMode || [alphaMode isEqual:@"OPAQUE"]) variant = Variant::Opaque;
    else if ([alphaMode isEqual:@"MASK"]) variant = Variant::Masked;
    else if ([alphaMode isEqual:@"BLEND"]) variant = Variant::Fade;
    else reject("alpha-mode");
    NSDictionary *pbr = checkMaterialFeatures(material, extensions);
    const auto outline = modernOutline(mtoon);
    if (mtoon[@"uvAnimationMaskTexture"]) reject("uv-animation");
    for (NSString *key in @[@"uvAnimationScrollXSpeedFactor", @"uvAnimationScrollYSpeedFactor",
                            @"uvAnimationRotationSpeedFactor"]) {
        if (scalar(mtoon, key, 0.0) != 0.0) reject("uv-animation");
    }
    if (variant == Variant::Fade) {
        if (id zWrite = mtoon[@"transparentWithZWrite"]) {
            if (!isBoolean(zWrite)) reject("malformed-material");
            if ([zWrite boolValue]) reject("blend-zwrite");
        }
        if (scalar(mtoon, @"renderQueueOffsetNumber", 0.0) != 0.0) reject("render-queue");
    }

    bool doubleSided = false;
    if (id value = material[@"doubleSided"]) {
        if (!isBoolean(value)) reject("malformed-material");
        doubleSided = [value boolValue];
    }
    const double cutoff = scalar(material, @"alphaCutoff", 0.5);
    if (cutoff < 0.0) reject("malformed-material");
    NSDictionary *emissiveStrength = optionalObject(extensions, @"KHR_materials_emissive_strength");
    const double rawStrength = emissiveStrength ? scalar(emissiveStrength, @"emissiveStrength", 1.0) : 1.0;
    if (rawStrength < 0.0) reject("malformed-material");
    const float strength = static_cast<float>(rawStrength);
    const auto color = clamped(factor(pbr, @"baseColorFactor", {1.0, 1.0, 1.0, 1.0}));
    const auto emissive = factor(material, @"emissiveFactor", {0.0, 0.0, 0.0});
    Color scaledEmission{emissive[0], emissive[1], emissive[2], 0.0};
    scaleEmission(scaledEmission, strength);
    const std::vector<double> emission(scaledEmission.begin(), scaledEmission.begin() + 3);
    const auto shade = clamped(factor(mtoon, @"shadeColorFactor", {0.0, 0.0, 0.0}));
    const auto matcap = clamped(factor(mtoon, @"matcapFactor", {1.0, 1.0, 1.0}));
    const auto rim = clamped(factor(mtoon, @"parametricRimColorFactor", {0.0, 0.0, 0.0}));

    const std::array<NSDictionary *, textureSlotParameters.size()> infos{
        textureInfo(pbr, @"baseColorTexture"), textureInfo(mtoon, @"shadeMultiplyTexture"),
        textureInfo(mtoon, @"shadingShiftTexture"), textureInfo(material, @"emissiveTexture"),
        textureInfo(mtoon, @"rimMultiplyTexture"), textureInfo(mtoon, @"matcapTexture"),
        textureInfo(material, @"normalTexture"), textureInfo(mtoon, @"outlineWidthMultiplyTexture")
    };
    const auto info = [&infos](TextureSlot slot) { return infos[static_cast<size_t>(slot)]; };
    std::array<UvTransform, infos.size()> transforms;
    for (size_t i = 0; i < infos.size(); ++i) {
        const auto slot = static_cast<TextureSlot>(i);
        if (infos[i]) transforms[i] = checkTextureInfo(infos[i], slot != TextureSlot::Matcap).value_or(UvTransform{});
    }
    const bool hasMain = info(TextureSlot::BaseColor) || info(TextureSlot::ShadeMultiply) ||
        info(TextureSlot::ShadingShift) || info(TextureSlot::RimMultiply) || info(TextureSlot::Normal);
    const auto &main = transforms[static_cast<size_t>(hasMain ? TextureSlot::BaseColor : TextureSlot::OutlineWidth)];
    std::map<UvSlot, UvBaseline> uv;
    for (size_t i = 0; i < infos.size(); ++i) {
        const auto slot = static_cast<TextureSlot>(i);
        if (!infos[i] || !usesMainUv(slot) || (slot == TextureSlot::OutlineWidth && !outline)) continue;
        if (!transforms[i].matches(main)) reject("texture-transform");
        uv.try_emplace(UvSlot::BaseColor, UvBaseline{main, UvScope::All});
    }
    if (info(TextureSlot::Normal)) checkNormalUv(main, UvScope::All, uvBinds);
    if (info(TextureSlot::Emissive)) {
        uv.emplace(UvSlot::Emissive, UvBaseline{transforms[static_cast<size_t>(TextureSlot::Emissive)], UvScope::All});
    }
    std::vector<TextureBinding> bindings;
    for (size_t i = 0; i < infos.size(); ++i) {
        if (!infos[i]) continue;
        const auto slot = static_cast<TextureSlot>(i);
        if (slot == TextureSlot::OutlineWidth && !outline) {
            std::map<NSUInteger, ImageBytes> unused;
            resolveTexture(root, slot, infos[i], bin, unused);
        } else {
            bindings.push_back(resolveTexture(root, slot, infos[i], bin, images));
        }
    }
    checkGeometry(root, index, info(TextureSlot::BaseColor) || info(TextureSlot::Emissive) ||
                  info(TextureSlot::Normal));

    NSDictionary *shift = info(TextureSlot::ShadingShift);
    const double shiftScale = shift ? scalar(shift, @"scale", 1.0) : 0.0;
    NSDictionary *normal = info(TextureSlot::Normal);
    const double normalScale = normal ? scalar(normal, @"scale", 1.0) : 0.0;
    const std::vector<double> shading{scalar(mtoon, @"shadingShiftFactor", 0.0),
        scalar(mtoon, @"shadingToonyFactor", 0.9), shiftScale, scalar(mtoon, @"giEqualizationFactor", 0.9)};
    const std::vector<double> rimParams{scalar(mtoon, @"parametricRimFresnelPowerFactor", 5.0),
        scalar(mtoon, @"parametricRimLiftFactor", 0.0), scalar(mtoon, @"rimLightingMixFactor", 1.0),
        info(TextureSlot::Matcap) ? 1.0 : 0.0};
    return {index, *label, variant, maskThreshold(variant, cutoff), doubleSided,
        uniforms(color, shade, emission, matcap, rim, shading, rimParams, normalScale, uv),
        std::move(bindings), std::move(uv), outline, {}};
}

inline CustomMaterial planLegacyMaterial(NSDictionary *root, NSUInteger materialIndex, NSDictionary *material,
                                         NSDictionary *properties, const std::string *label, const Material *descriptor,
                                         const std::vector<UvBind> &uvBinds, const std::optional<GlbBin> &bin,
                                         std::map<NSUInteger, ImageBytes> &images) {
    NSDictionary *extensions = optionalObject(material, @"extensions");
    if (extensions[@"VRMC_materials_mtoon"]) reject("vrm-spec-version");
    NSString *shader = string(properties[@"shader"]);
    if (!shader) reject("malformed-material");
    if (![shader isEqualToString:@"VRM/MToon"]) reject("not-mtoon");
    if (!label || !descriptor) reject("unlabeled");

    NSDictionary *floats = optionalObject(properties, @"floatProperties");
    static NSSet *outlineScalars = [NSSet setWithArray:@[
        @"_OutlineWidthMode", @"_OutlineWidth", @"_OutlineScaledMaxDistance", @"_OutlineColorMode",
        @"_OutlineLightingMix", @"_OutlineCullMode"
    ]];
    for (NSString *key in floats) {
        if (![outlineScalars containsObject:key]) scalar(floats, key, 0.0);
    }
    NSDictionary *vectors = optionalObject(properties, @"vectorProperties");
    for (NSString *key in vectors) {
        const auto channel = bindChannel(key, true);
        NSArray *values = array(vectors[key]);
        if (channel == Channel::Outline) {
            const auto color = vectorValue(values, 4);
            if (!color || !std::all_of(color->begin(), color->begin() + 3, normalized)) reject("malformed-material");
        } else if (!(channel ? customLegacyVector(values, *channel) : vectorValue(values, 4))) {
            reject("malformed-material");
        }
    }
    NSDictionary *textures = optionalObject(properties, @"textureProperties");
    for (NSString *key in textures) scalar(textures, key, 0.0);
    NSDictionary *keywords = optionalObject(properties, @"keywordMap");
    for (NSString *key in keywords) {
        if (!isBoolean(keywords[key])) reject("malformed-material");
    }
    const double blend = scalar(floats, @"_BlendMode", 0.0);
    Variant variant;
    if (blend == 0.0) variant = Variant::Opaque;
    else if (blend == 1.0) variant = Variant::Masked;
    else if (blend == 2.0) variant = Variant::Fade;
    else if (blend == 3.0) reject("blend-zwrite");
    else reject("alpha-mode");
    if (variant == Variant::Fade) {
        if (scalar(floats, @"_ZWrite", 0.0) != 0.0) reject("blend-zwrite");
    }
    const double queue = scalar(properties, @"renderQueue", 3000.0);
    if (queue != std::floor(queue)) reject("malformed-material");
    if (variant == Variant::Fade && queue != 3000.0) reject("render-queue");
    const double cull = scalar(floats, @"_CullMode", 2.0);
    if (cull != 0.0 && cull != 2.0) reject("cull-mode");
    NSDictionary *pbr = checkMaterialFeatures(material, extensions);
    const auto outline = legacyOutline(floats, vectors, keywords);
    if (textures[@"_UvAnimMaskTexture"]) reject("uv-animation");
    for (NSString *key in @[@"_UvAnimScrollX", @"_UvAnimScrollY", @"_UvAnimRotation"]) {
        if (scalar(floats, key, 0.0) != 0.0) reject("uv-animation");
    }
    if (textures[@"_ShadingGradeTexture"]) reject("shading-grade-texture");
    if (scalar(floats, @"_LightColorAttenuation", 0.0) != 0.0) reject("light-color-attenuation");

    // Validate glTF defaults strictly before using the PR 2 descriptor's resolved colors.
    factor(pbr, @"baseColorFactor", {1.0, 1.0, 1.0, 1.0});
    factor(material, @"emissiveFactor", {0.0, 0.0, 0.0});
    NSDictionary *strength = optionalObject(extensions, @"KHR_materials_emissive_strength");
    if (scalar(strength, @"emissiveStrength", 1.0) < 0.0) reject("malformed-material");
    NSDictionary *gltfBase = textureInfo(pbr, @"baseColorTexture");
    NSDictionary *gltfEmission = textureInfo(material, @"emissiveTexture");
    NSDictionary *gltfNormal = textureInfo(material, @"normalTexture");
    NSArray *gltfTextures = array(root[@"textures"]);
    const auto selected = [&](NSString *key, NSDictionary *fallback = nil) -> NSDictionary * {
        id authored = textures[key];
        if (!authored) return fallback;
        const auto textureIndex = index(authored, gltfTextures.count);
        if (!textureIndex) reject("invalid-texture");
        return index(fallback[@"index"], intLimit) == textureIndex ? fallback : @{@"index": authored};
    };
    // _BumpMap wins; a core normalTexture is the fallback when it is absent.
    const std::array<NSDictionary *, textureSlotParameters.size()> infos{
        selected(@"_MainTex", gltfBase), selected(@"_ShadeTexture"), nil,
        selected(@"_EmissionMap", gltfEmission), selected(@"_RimTexture"), selected(@"_SphereAdd"),
        selected(@"_BumpMap", gltfNormal), selected(@"_OutlineWidthTexture")
    };
    const auto baseKhr = gltfBase ? checkTextureInfo(gltfBase, true) : std::nullopt;
    const auto validatedEmissionKhr = gltfEmission ? checkTextureInfo(gltfEmission, true) : std::nullopt;
    if (gltfNormal) checkTextureInfo(gltfNormal, false);
    const auto staticTransform = [vectors](NSString *key, size_t scaleIndex, size_t offsetIndex) -> std::optional<UvTransform> {
        const auto values = vectorValue(array(vectors[key]), 4);
        if (!values) return std::nullopt;
        const auto transform = unityTransform(*values, scaleIndex, offsetIndex);
        if (!transform.componentsFitFloat()) reject("malformed-material");
        return transform;
    };
    const auto info = [&infos](TextureSlot slot) { return infos[static_cast<size_t>(slot)]; };
    const auto baseInfo = info(TextureSlot::BaseColor);
    const auto emissionInfo = info(TextureSlot::Emissive);
    auto legacyMain = staticTransform(@"_MainTex_ST", 0, 2);
    if (!legacyMain) legacyMain = staticTransform(@"_MainTex", 2, 0);
    const auto legacyEmission = staticTransform(@"_EmissionMap_ST", 0, 2);
    const auto main = (baseInfo == gltfBase ? baseKhr : std::nullopt).value_or(legacyMain.value_or(UvTransform{}));
    // The legacy emission sampler uses MainTex UVs unless an explicit transform separates it.
    const auto emissionKhr = textures[@"_EmissionMap"] ? std::nullopt : validatedEmissionKhr;
    const bool independentEmission = emissionKhr || legacyEmission || std::any_of(uvBinds.begin(), uvBinds.end(),
        [](const UvBind &bind) { return bind.scope == UvScope::Emission; });
    std::map<UvSlot, UvBaseline> uv;
    if (baseInfo || info(TextureSlot::ShadeMultiply) || info(TextureSlot::RimMultiply) ||
            info(TextureSlot::Normal) || (outline && info(TextureSlot::OutlineWidth))) {
        uv.emplace(UvSlot::BaseColor, UvBaseline{main, UvScope::Main});
    }
    if (emissionInfo) {
        const auto baseline = independentEmission ? emissionKhr.value_or(legacyEmission.value_or(UvTransform{})) : main;
        uv.emplace(UvSlot::Emissive, UvBaseline{baseline, independentEmission ? UvScope::Emission : UvScope::Main});
    }
    if (info(TextureSlot::Normal)) checkNormalUv(main, UvScope::Main, uvBinds);
    std::vector<TextureBinding> bindings;
    for (size_t i = 0; i < infos.size(); ++i) {
        if (!infos[i]) continue;
        const auto slot = static_cast<TextureSlot>(i);
        if (slot == TextureSlot::OutlineWidth && !outline) {
            std::map<NSUInteger, ImageBytes> unused;
            resolveTexture(root, slot, infos[i], bin, unused);
        } else {
            bindings.push_back(resolveTexture(root, slot, infos[i], bin, images));
        }
    }
    const auto pinsUv0 = [gltfTextures](NSDictionary *row) {
        const auto textureIndex = index(row[@"index"], gltfTextures.count);
        return textureIndex && dictionary(gltfTextures[*textureIndex]);
    };
    // A legacy-only _BumpMap is not loaded by Filament, so only original glTF textures pin UV0.
    checkGeometry(root, materialIndex, pinsUv0(gltfBase) || pinsUv0(gltfEmission) || pinsUv0(gltfNormal));

    const auto rgb = [](const Color &value) { return std::vector<double>(value.begin(), value.begin() + 3); };
    // _BumpScale pairs with _BumpMap; the core scale applies only to the core-only fallback.
    const std::optional<double> coreNormalScale = gltfNormal ? std::optional(scalar(gltfNormal, @"scale", 1.0))
                                                             : std::nullopt;
    const double normalScale = textures[@"_BumpMap"] ? scalar(floats, @"_BumpScale", 1.0) : coreNormalScale.value_or(0.0);
    const auto &lighting = descriptor->lighting;
    const double hasMatcap = info(TextureSlot::Matcap) ? 1.0 : 0.0;
    const auto emission = customLegacyVector(array(vectors[@"_EmissionColor"]), Channel::Emission);
    const auto rim = customLegacyVector(array(vectors[@"_RimColor"]), Channel::Rim);
    auto staged = uniforms(clamped({descriptor->color.begin(), descriptor->color.end()}), clamped(rgb(descriptor->shade)),
        rgb(emission.value_or(descriptor->emission)), std::vector<double>(3, hasMatcap),
        rim ? rgb(*rim) : clamped(rgb(descriptor->rim)),
        {lighting.shift, lighting.toony, 0.0, lighting.gi},
        {lighting.rimPower, lighting.rimLift, lighting.rimMix, hasMatcap}, normalScale, uv);
    return {materialIndex, *label, variant, maskThreshold(variant, scalar(floats, @"_Cutoff", 0.5)), cull == 0.0,
        std::move(staged), std::move(bindings), std::move(uv), outline, {}};
}

} // namespace swap_detail

/** Plans the optional custom MToon swap. Model-level reasons apply to every material index. */
inline SwapPlan planCustomSwap(NSDictionary *root, const Descriptor &descriptor, const Labels &labels,
                               const std::optional<GlbBin> &bin) {
    NSArray *materials = array(root[@"materials"]);
    const char *modelReason = swap_detail::modelRejection(root);
    NSDictionary *extensions = dictionary(root[@"extensions"]);
    NSDictionary *legacy = extensions[@"VRMC_vrm"] ? nil : dictionary(extensions[@"VRM"]);
    NSArray *properties = array(legacy[@"materialProperties"]);
    std::map<NSUInteger, std::vector<UvBind>> uvBinds;
    const auto &rawUvExpressions = descriptor.legacyUvExpressions ? *descriptor.legacyUvExpressions : descriptor.vrm1UvExpressions;
    for (const auto &[name, binds] : rawUvExpressions) {
        if (name == "neutral") continue;
        for (const auto &bind : binds) uvBinds[bind.materialIndex].push_back(bind);
    }
    SwapPlan plan;
    plan.sourceMaterialCount = materials.count;
    for (NSUInteger index = 0; index < materials.count; ++index) {
        try {
            if (modelReason) swap_detail::reject(modelReason);
            NSDictionary *material = dictionary(materials[index]);
            if (!material) swap_detail::reject("malformed-material");
            const auto label = labels.find(index);
            const auto found = descriptor.materials.find(index);
            std::map<NSUInteger, ImageBytes> resolved;
            const auto *name = label == labels.end() ? nullptr : &label->second;
            const auto *baseline = found == descriptor.materials.end() ? nullptr : &found->second;
            if (legacy) {
                NSDictionary *row = properties.count == materials.count ? dictionary(properties[index]) : nil;
                if (!row) swap_detail::reject("malformed-material");
                plan.eligible.emplace(index, swap_detail::planLegacyMaterial(
                    root, index, material, row, name, baseline, uvBinds[index], bin, resolved));
            } else {
                plan.eligible.emplace(index, swap_detail::planMaterial(
                    root, index, material, name, baseline, uvBinds[index], bin, resolved));
            }
            plan.images.insert(resolved.begin(), resolved.end());
        } catch (const swap_detail::Rejection &rejection) {
            plan.rejected.emplace(index, rejection.reason);
        }
    }
    return plan;
}

// The source plan remains indexed by authored materials. Candidate metadata is local to the load.
struct OutlinePair {
    size_t sourcePrimitive;
    size_t outlinePrimitive;
    NSUInteger material;
};

struct OutlineMesh {
    size_t morphTargets;
    size_t primitiveCount;
    std::vector<OutlinePair> pairs;
};

struct AugmentedOutline {
    NSDictionary *root = nil;
    std::map<NSUInteger, OutlineMesh> meshes;
    std::map<std::string, NSUInteger> nodeMeshes;
    SwapPlan plan;
    uint64_t addedBytes = 0;
};

inline constexpr uint64_t addedGeometryBudgetBytes = 32ull * 1024ull * 1024ull;
inline constexpr uint64_t maximumJsonBytes = 16ull * 1024ull * 1024ull;
inline constexpr uint64_t maximumGlbBytes = 80ull * 1024ull * 1024ull;
inline constexpr size_t maximumMorphTargets = 256;
inline constexpr uint64_t glbHeaderBytes = 20;

inline uint32_t readGlbWord(const uint8_t *bytes) {
    uint32_t value;
    std::memcpy(&value, bytes, sizeof(value));
    return CFSwapInt32LittleToHost(value);
}

inline bool fitsByteBudget(uint64_t used, uint64_t extra, uint64_t limit) {
    return used <= limit && extra <= limit - used;
}

inline NSData *replaceGlbJson(NSData *source, NSData *json) {
    const uint64_t jsonLength = json.length;
    if (source.length < glbHeaderBytes || source.length > maximumGlbBytes ||
            !json || jsonLength == 0 || jsonLength > maximumJsonBytes) return nil;
    const uint64_t padded = (jsonLength + 3) & ~3ull;
    const auto *bytes = static_cast<const uint8_t *>(source.bytes);
    const uint64_t declared = readGlbWord(bytes + 8);
    const uint64_t remainderOffset = glbHeaderBytes + readGlbWord(bytes + 12);
    if (readGlbWord(bytes) != 0x46546c67 || readGlbWord(bytes + 4) != 2 ||
            readGlbWord(bytes + 16) != 0x4e4f534a || declared > source.length ||
            remainderOffset > declared || (remainderOffset & 3)) return nil;
    const uint64_t remainderLength = declared - remainderOffset;
    const uint64_t size = glbHeaderBytes + padded + remainderLength;
    if (padded > maximumJsonBytes || size > maximumGlbBytes) return nil;
    // Validate every chunk before relocating the complete declared remainder, including unknown chunks.
    for (uint64_t offset = remainderOffset; offset < declared;) {
        if (declared - offset < 8) return nil;
        const uint64_t length = readGlbWord(bytes + offset);
        if ((length & 3) || length > declared - offset - 8) return nil;
        offset += length + 8;
    }
    auto *out = static_cast<uint8_t *>(std::malloc(static_cast<size_t>(size)));
    if (!out) return nil;
    std::memcpy(out, bytes, glbHeaderBytes);
    const uint32_t totalWord = CFSwapInt32HostToLittle(static_cast<uint32_t>(size));
    const uint32_t jsonWord = CFSwapInt32HostToLittle(static_cast<uint32_t>(padded));
    std::memcpy(out + 8, &totalWord, sizeof(totalWord));
    std::memcpy(out + 12, &jsonWord, sizeof(jsonWord));
    std::memset(out + glbHeaderBytes, ' ', padded);
    std::memcpy(out + glbHeaderBytes, json.bytes, jsonLength);
    std::memcpy(out + glbHeaderBytes + padded, bytes + remainderOffset, remainderLength);
    return [NSData dataWithBytesNoCopy:out length:size freeWhenDone:YES];
}

namespace swap_detail {

inline std::string uniqueOutlineLabel(std::set<std::string> &used, const std::string &stem) {
    std::string label = stem;
    for (size_t suffix = 1; !used.insert(label).second; ++suffix) label = stem + "_" + std::to_string(suffix);
    return label;
}

inline void addOutlineJsonBytes(uint64_t &total, uint64_t count, id value) {
    if (count == 0) return;
    @autoreleasepool {
        NSData *encoded = [NSJSONSerialization dataWithJSONObject:value options:0 error:nil];
        if (!encoded || count > (maximumJsonBytes - total) / (encoded.length + 1)) reject("outline-json-budget");
        total += count * (encoded.length + 1);
    }
}

inline void addOutlineBytes(uint64_t &total, uint64_t count, uint64_t stride) {
    if (stride == 0 || count > (addedGeometryBudgetBytes - total) / stride) reject("outline-geometry-budget");
    total += count * stride;
}

inline uint64_t outlineAccessorCount(NSArray *accessors, id value) {
    const auto accessor = index(value, accessors.count);
    const auto count = accessor ? byteSize(dictionary(accessors[*accessor])[@"count"]) : std::nullopt;
    if (!count || *count == 0) reject("invalid-attribute");
    return *count;
}

inline void countOutlinePrimitive(uint64_t &bytes, NSDictionary *primitive, NSArray *accessors, size_t targetCount) {
    NSDictionary *attributes = dictionary(primitive[@"attributes"]);
    const uint64_t vertices = outlineAccessorCount(accessors, attributes[@"POSITION"]);
    const uint64_t indices = primitive[@"indices"] ? outlineAccessorCount(accessors, primitive[@"indices"]) : vertices;
    for (id key in attributes) {
        if (outlineAccessorCount(accessors, attributes[key]) != vertices) reject("invalid-attribute");
    }
    for (id row in array(primitive[@"targets"])) {
        NSDictionary *target = dictionary(row);
        if (!target) reject("outline-morph-layout");
        for (id key in target) {
            if (outlineAccessorCount(accessors, target[key]) != vertices) reject("invalid-attribute");
        }
    }
    // Reserve expanded vec4 attributes, generated tangent frames and worst-case 32-bit indices.
    addOutlineBytes(bytes, vertices, (static_cast<uint64_t>(attributes.count) + 1) * 16);
    addOutlineBytes(bytes, indices, 4);
    if (targetCount != 0) addOutlineBytes(bytes, vertices, targetCount * 24);
}

inline void checkOutlineWeights(id weights, size_t targets) {
    if (!weights) return;
    NSArray *values = array(weights);
    if (!values || values.count != targets) reject("outline-morph-layout");
    for (id value in values) if (!number(value)) reject("outline-morph-layout");
}

} // namespace swap_detail

inline AugmentedOutline augmentOutline(NSDictionary *source, const SwapPlan &plan) {
    using namespace swap_detail;
    // Production always supplies the pristine prepared tree. Guard against passing a previous candidate.
    if (array(source[@"materials"]).count != plan.sourceMaterialCount) reject("outline-mode");
    auto *root = (NSMutableDictionary *)copyJsonContainers(source);
    NSMutableArray *materials = root[@"materials"];
    NSMutableArray *meshes = root[@"meshes"];
    NSArray *nodes = array(root[@"nodes"]);
    NSArray *accessors = array(root[@"accessors"]);
    AugmentedOutline result{root, {}, {}, plan};
    std::set<std::string> usedMaterials, usedNodes;
    std::map<std::string, size_t> nodeNameCounts;
    std::map<NSUInteger, std::vector<NSUInteger>> nodesByMesh;
    for (id row in materials) {
        usedMaterials.emplace(string(dictionary(row)[@"name"]).UTF8String ?: "");
    }
    for (NSUInteger node = 0; node < nodes.count; ++node) {
        NSDictionary *row = dictionary(nodes[node]);
        const auto mesh = index(row[@"mesh"], meshes.count);
        if (mesh) nodesByMesh[*mesh].push_back(node);
        const std::string name = string(row[@"name"]).UTF8String ?: "";
        usedNodes.insert(name);
        ++nodeNameCounts[name];
    }
    std::map<NSUInteger, NSUInteger> syntheticMaterials;
    uint64_t addedJsonBytes = 0;
    const NSUInteger originalMeshCount = meshes.count;
    for (NSUInteger mesh = 0; mesh < originalMeshCount; ++mesh) {
        NSMutableDictionary *row = meshes[mesh];
        NSArray *primitives = array(dictionary(row)[@"primitives"]);
        std::vector<OutlinePair> pairs;
        for (NSUInteger i = 0; i < primitives.count; ++i) {
            NSDictionary *primitive = dictionary(primitives[i]);
            const auto materialIndex = index(primitive[@"material"], array(source[@"materials"]).count);
            if (!materialIndex) continue;
            const auto material = result.plan.eligible.find(*materialIndex);
            if (material == result.plan.eligible.end() || !material->second.outline) continue;
            pairs.push_back({i, primitives.count + pairs.size(), *materialIndex});
        }
        if (pairs.empty()) continue;
        const auto firstPrimitive = dictionary(primitives[0]);
        const size_t targets = array(firstPrimitive[@"targets"]).count;
        if (targets > maximumMorphTargets) reject("outline-morph-layout");
        for (id raw in primitives) {
            NSDictionary *primitive = dictionary(raw);
            NSArray *morphs = array(primitive[@"targets"]);
            if (!primitive || (primitive[@"targets"] && !morphs) || morphs.count != targets) reject("outline-morph-layout");
            const auto materialIndex = index(primitive[@"material"], materials.count);
            if (materialIndex && dictionary(dictionary(materials[*materialIndex])[@"extensions"])[@"KHR_materials_unlit"]) {
                for (id morph in morphs) if (dictionary(morph)[@"NORMAL"]) reject("outline-morph-layout");
            }
        }
        checkOutlineWeights(row[@"weights"], targets);
        if (targets && !row[@"weights"]) {
            NSMutableArray *weights = [NSMutableArray arrayWithCapacity:targets];
            for (size_t i = 0; i < targets; ++i) [weights addObject:@0];
            row[@"weights"] = weights;
        }

        const auto &references = nodesByMesh[mesh];
        const size_t copies = std::max<size_t>(1, references.size());
        uint64_t shellBytes = 0;
        NSMutableArray *expanded = [primitives mutableCopy];
        for (const auto &pair : pairs) {
            NSDictionary *primitive = primitives[pair.sourcePrimitive];
            countOutlinePrimitive(shellBytes, primitive, accessors, targets);
            auto [synthetic, inserted] = syntheticMaterials.try_emplace(pair.material, materials.count);
            if (inserted) {
                auto &planned = result.plan.eligible.at(pair.material);
                planned.outlineLabel = uniqueOutlineLabel(usedMaterials, "__mlc_vrm_outline_" + std::to_string(pair.material));
                NSMutableDictionary *shell = [materials[pair.material] mutableCopy];
                shell[@"name"] = @(planned.outlineLabel.c_str());
                addOutlineJsonBytes(addedJsonBytes, 1, shell);
                [materials addObject:shell];
            }
            NSMutableDictionary *shell = [primitive mutableCopy];
            shell[@"material"] = @(synthetic->second);
            addOutlineJsonBytes(addedJsonBytes, 1, shell);
            [expanded addObject:shell];
        }
        addOutlineBytes(result.addedBytes, copies, shellBytes);
        if (targets && copies > 1) {
            uint64_t originalBytes = 0;
            for (NSDictionary *primitive in primitives) countOutlinePrimitive(originalBytes, primitive, accessors, targets);
            addOutlineBytes(result.addedBytes, copies - 1, originalBytes);
        }

        row[@"primitives"] = expanded;
        if (targets) addOutlineJsonBytes(addedJsonBytes, copies - 1, row);
        const OutlineMesh layout{targets, expanded.count, std::move(pairs)};
        result.meshes.emplace(mesh, layout);
        for (size_t instance = 0; instance < references.size(); ++instance) {
            const auto nodeIndex = references[instance];
            NSMutableDictionary *node = nodes[nodeIndex];
            checkOutlineWeights(node[@"weights"], targets);
            NSUInteger targetMesh = mesh;
            if (instance > 0 && targets) {
                targetMesh = meshes.count;
                [meshes addObject:[row mutableCopy]];
                node[@"mesh"] = @(targetMesh);
                result.meshes.emplace(targetMesh, layout);
            }
            auto nodeLabel = utf8Bytes(string(node[@"name"]));
            if (nodeLabel.empty() || nodeLabel.find('\0') != std::string::npos || nodeNameCounts[nodeLabel] != 1) {
                nodeLabel = uniqueOutlineLabel(usedNodes, "__mlc_vrm_outline_node_" + std::to_string(nodeIndex));
                node[@"name"] = @(nodeLabel.c_str());
            }
            result.nodeMeshes.emplace(std::move(nodeLabel), targetMesh);
        }
    }
    return result;
}

enum class CandidateStep {
    Serialize, CreateAsset, LoadResources, MatchPrimitives, LoadMaterial, UploadTexture,
    CreateSurface, CreateOutline, CreateExpressions, AssignMaterial, AssignBlendOrder, ValidateBinding, InsertScene
};

struct CandidateFault {
    std::optional<CandidateStep> step;
    size_t index = 0;

    void check(CandidateStep stage, size_t current = 0) const {
        if (step == stage && index == current) throw swap_detail::Rejection{"candidate fault"};
    }
};

template<typename Augmented, typename Original>
inline bool loadWithOutlineFallback(bool hasOutline, Augmented augmented, Original original) {
    if (hasOutline) {
        try {
            if (augmented()) return true;
        } catch (...) {
            // Candidate-local resources have unwound before the original asset is loaded.
        }
    }
    return original();
}

template<typename DropRuntime, typename DropAsset, typename DropResources>
class CandidateCleanup {
public:
    CandidateCleanup(DropRuntime dropRuntime, DropAsset dropAsset, DropResources dropResources)
        : runtime(dropRuntime), asset(dropAsset), resources(dropResources) {}
    CandidateCleanup(const CandidateCleanup &) = delete;
    CandidateCleanup &operator=(const CandidateCleanup &) = delete;
    ~CandidateCleanup() {
        if (!armed) return;
        runtime();
        asset();
        resources();
    }
    void publish() { armed = false; }

private:
    DropRuntime runtime;
    DropAsset asset;
    DropResources resources;
    bool armed = true;
};

class Runtime {
    struct Delta {
        std::string expression;
        Channel channel;
        Color components;
    };

    static std::optional<double> expressionWeight(const std::unordered_map<std::string, float> &weights,
                                                  const std::string &name) {
        const auto weight = weights.find(name);
        if (weight == weights.end() || !std::isfinite(weight->second) || weight->second <= 0.001f) {
            return std::nullopt;
        }
        return std::min(weight->second, 1.0f);
    }

    struct UvDelta {
        std::string expression;
        Vec2 scale, offset;
    };

    struct Instance {
        Writer *writer;
        bool color;
        bool emission;
        Parameter lastColor{};
        Parameter lastEmission{};
        std::map<UvSlot, Matrix> lastMatrices;
        bool custom = false;
        std::map<std::string, Parameter> lastVectors;

        void writeMatrix(UvSlot slot, const Matrix &matrix) {
            auto last = lastMatrices.find(slot);
            if (last != lastMatrices.end() && last->second == matrix) return;
            writer->setMatrix(uvParameters[static_cast<size_t>(slot)], matrix);
            lastMatrices[slot] = matrix;
        }

        void writeVector(const char *name, const Parameter &value, size_t count) {
            auto last = lastVectors.find(name);
            if (last != lastVectors.end() && last->second == value) return;
            writer->setVector(name, value, count);
            lastVectors[name] = value;
        }
    };

    struct UvState {
        UvSlot slot;
        UvScope scope;
        UvTransform baseline, anchor;
        Matrix neutral;
        std::vector<size_t> matches;
        std::vector<UvDelta> deltas;
        Matrix customNeutral{};

        void add(const std::string &name, const UvBind &bind) {
            UvDelta delta{name, {}, {}};
            for (size_t axis = 0; axis < 2; ++axis) {
                if (bind.axes != UvAxes::Both && (bind.axes == UvAxes::S) != (axis == 0)) continue;
                delta.scale[axis] = bind.target.scale[axis] - anchor.scale[axis];
                delta.offset[axis] = bind.target.offset[axis] - anchor.offset[axis];
            }
            if (delta.scale != Vec2{} || delta.offset != Vec2{}) deltas.push_back(std::move(delta));
        }

        void apply(const std::unordered_map<std::string, float> &weights, std::set<std::string> &active,
                   std::vector<Instance> &instances) const {
            if (deltas.empty()) return;
            Vec2 scale{}, offset{};
            bool animated = false;
            for (const auto &delta : deltas) {
                auto weight = expressionWeight(weights, delta.expression);
                if (!weight) continue;
                for (size_t axis = 0; axis < 2; ++axis) {
                    scale[axis] += *weight * delta.scale[axis];
                    offset[axis] += *weight * delta.offset[axis];
                }
                active.insert(delta.expression);
                animated = true;
            }
            auto matrix = neutral;
            auto customMatrix = customNeutral;
            if (animated) {
                auto transform = baseline;
                for (size_t axis = 0; axis < 2; ++axis) {
                    const double reference = anchor.scale[axis];
                    transform.scale[axis] = reference == 0.0 ? baseline.scale[axis] + scale[axis]
                        : baseline.scale[axis] * (1.0 + scale[axis] / reference);
                    transform.offset[axis] += offset[axis];
                }
                if (transform.componentsFitFloat()) {
                    if (const auto composed = transform.matrix()) matrix = *composed;
                    if (const auto composed = transform.customMatrix(); finiteMatrix(composed)) customMatrix = composed;
                }
            }
            for (size_t index : matches) {
                instances[index].writeMatrix(slot, instances[index].custom ? customMatrix : matrix);
            }
        }
    };

    struct Group {
        Material material;
        bool toon;
        std::vector<Instance> instances;
        std::vector<Delta> deltas;
        std::vector<UvState> uv;
        bool writesColor = false;
        bool writesEmission = false;
        double shadeMix = 0.0;
        double rimGain = 0.0;

        const Color &color() const { return toon ? material.color : material.gltfColor; }
        const Color &emission() const { return toon ? material.emission : material.gltfEmission; }
        const Color *base(Channel channel) const {
            switch (channel) {
                case Channel::Color: return writesColor ? &color() : nullptr;
                case Channel::Shade: return toon && writesColor ? &material.shade : nullptr;
                case Channel::Emission: return writesEmission ? &emission() : nullptr;
                case Channel::Rim: return toon && writesColor ? &material.rim : nullptr;
                default: return nullptr;
            }
        }

        Parameter colorParameter(const Color &value, const Color &shade, const Color &rim, bool clampColor) const {
            Parameter result;
            for (NSUInteger i = 0; i < 4; ++i) {
                double component = clampColor ? sat(value[i]) : value[i];
                if (toon && i < 3) component = sat(component * (1.0 - shadeMix * (1.0 - sat(shade[i]))) + rimGain * sat(rim[i]));
                result[i] = boundedFloat(component);
            }
            return result;
        }

        void initialize() {
            const auto &light = material.lighting;
            shadeMix = std::clamp(0.2 + 0.4 * (material.defaultLighting.lit() - light.lit()) * (1.0 - 0.5 * sat(light.gi))
                + 0.1 * (0.9 - sat(light.gi)), 0.0, 0.4);
            rimGain = 0.15 * std::pow(sat(0.5 + light.rimLift), std::clamp(light.rimPower, 1e-5, 100.0))
                * (1.0 - 0.5 * sat(light.rimMix));
            const auto baseColor = colorParameter(color(), material.shade, material.rim, toon);
            const auto baseEmission = emissionParameter(emission());
            for (auto &instance : instances) {
                instance.lastColor = baseColor;
                instance.lastEmission = baseEmission;
                if (!toon) continue;
                auto &writer = *instance.writer;
                if (writer.hasParameter("roughnessFactor")) writer.setScalar("roughnessFactor", 1.0f);
                if (writer.hasParameter("metallicFactor")) writer.setScalar("metallicFactor", 0.0f);
                if (instance.color) writer.setColor(baseColor);
                if (instance.emission) writer.setEmission(baseEmission);
                if (writer.masked()) writer.setMaskThreshold(static_cast<float>(std::clamp(material.cutoff, 0.0, 1.0)));
            }
            for (const auto &entry : material.uvBaselines) {
                const auto slot = entry.first;
                const auto &baseline = entry.second;
                const Matrix neutral{1.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 0.0f, 1.0f};
                UvState state{slot, baseline.scope, baseline.transform, uvAnchor(material.uvBaselines, baseline),
                    baseline.transform.matrix().value_or(neutral), {}, {}};
                for (size_t i = 0; i < instances.size(); ++i) {
                    auto &instance = instances[i];
                    if ((material.unlit || instance.writer->unlit()) && slot != UvSlot::BaseColor) continue;
                    if (!instance.writer->hasParameter(uvParameters[static_cast<size_t>(slot)])) continue;
                    instance.writeMatrix(slot, state.neutral);
                    state.matches.push_back(i);
                }
                if (!state.matches.empty()) uv.push_back(std::move(state));
            }
        }
    };

    // Custom MToon writes expression channels straight into the shader uniforms that the swap staged.
    struct CustomGroup {
        std::vector<Instance> instances;
        std::map<Channel, std::vector<double>> bases;
        std::vector<Delta> deltas;
        std::vector<UvState> uv;

        bool legacy;

        CustomGroup(const CustomMaterial &custom, const std::vector<Writer *> &writers,
                    const std::vector<Writer *> *outlineWriters, bool legacy)
            : legacy(legacy) {
            for (Writer *writer : writers) {
                instances.push_back({writer, false, false, {}, {}, {}, true, {}});
            }
            for (Channel channel : customChannels) {
                const auto &values = custom.uniforms.at(customParameter(channel));
                bases.emplace(channel, std::vector<double>(values.begin(), values.end()));
            }
            if (custom.outline && outlineWriters) {
                for (Writer *writer : *outlineWriters) {
                    instances.push_back({writer, false, false, {}, {}, {}, true, {}});
                }
                const auto &color = custom.outline->color;
                bases.emplace(Channel::Outline, std::vector<double>(color.begin(), color.end()));
            }
            const bool hasBaseTexture = std::any_of(custom.textures.begin(), custom.textures.end(),
                [](const TextureBinding &binding) { return binding.slot == TextureSlot::BaseColor; });
            for (const auto &[slot, baseline] : custom.uvBaselines) {
                // A Main UV baseline for auxiliary samplers does not replace the emission anchor.
                const auto anchor = slot == UvSlot::Emissive && !hasBaseTexture ? baseline.transform
                    : uvAnchor(custom.uvBaselines, baseline);
                UvState state{slot, baseline.scope, baseline.transform, anchor,
                    baseline.transform.matrix().value_or(Matrix{}), {}, {}};
                state.customNeutral = baseline.transform.customMatrix();
                for (size_t i = 0; i < instances.size(); ++i) {
                    if (instances[i].writer->hasParameter(uvParameters[static_cast<size_t>(slot)])) state.matches.push_back(i);
                }
                if (!state.matches.empty()) uv.push_back(std::move(state));
            }
            // Seed change suppression with the staged uniforms; nothing is written at load.
            for (auto &instance : instances) {
                for (const auto &[channel, values] : bases) {
                    const char *name = customParameter(channel);
                    if (channel != Channel::Outline || instance.writer->hasParameter(name)) instance.lastVectors[name] = customValue(channel, values, legacy);
                }
            }
            for (const auto &state : uv) {
                for (size_t index : state.matches) instances[index].lastMatrices[state.slot] = state.customNeutral;
            }
        }

        void apply(const std::unordered_map<std::string, float> &weights, std::set<std::string> &active) {
            std::map<Channel, std::vector<double>> sums;
            for (const auto &delta : deltas) {
                const auto weight = expressionWeight(weights, delta.expression);
                if (!weight) continue;
                auto &sum = sums.try_emplace(delta.channel, bases.at(delta.channel)).first->second;
                for (size_t i = 0; i < sum.size(); ++i) sum[i] += *weight * delta.components[i];
                active.insert(delta.expression);
            }
            for (Channel channel : expressionChannels) {
                const auto base = bases.find(channel);
                if (base == bases.end()) continue;
                const auto sum = sums.find(channel);
                const auto &values = sum == sums.end() ? base->second : sum->second;
                const auto value = customValue(channel, values, legacy);
                const char *name = customParameter(channel);
                for (auto &instance : instances) {
                    if (instance.lastVectors.count(name)) instance.writeVector(name, value, values.size());
                }
            }
            for (const auto &state : uv) state.apply(weights, active, instances);
        }
    };

    static constexpr std::array customChannels{
        Channel::Color, Channel::Shade, Channel::Emission, Channel::Rim, Channel::Matcap
    };

    static constexpr std::array expressionChannels{
        Channel::Color, Channel::Shade, Channel::Emission, Channel::Rim, Channel::Matcap, Channel::Outline
    };

    static const char *customParameter(Channel channel) {
        switch (channel) {
            case Channel::Color: return "baseColorFactor";
            case Channel::Shade: return "shadeColorFactor";
            case Channel::Emission: return "emissiveFactor";
            case Channel::Rim: return "parametricRimColorFactor";
            case Channel::Matcap: return "matcapFactor";
            case Channel::Outline: return "outlineColorFactor";
        }
        return "";
    }

    static Parameter customValue(Channel channel, const std::vector<double> &values, bool legacy) {
        const double limit = channel == Channel::Emission || (legacy && channel == Channel::Rim) ? maxFloat : 1.0;
        Parameter result{};
        for (size_t i = 0; i < values.size() && i < result.size(); ++i) {
            result[i] = static_cast<float>(std::clamp(values[i], 0.0, limit));
        }
        return result;
    }

    static UvTransform uvAnchor(const std::map<UvSlot, UvBaseline> &baselines, const UvBaseline &baseline) {
        if (baseline.scope == UvScope::Main && !baselines.count(UvSlot::BaseColor)) {
            const auto normal = baselines.find(UvSlot::Normal);
            if (normal != baselines.end() && normal->second.scope == UvScope::Main) return normal->second.transform;
        }
        return std::find_if(baselines.begin(), baselines.end(),
            [&](const auto &candidate) { return candidate.second.scope == baseline.scope; })->second.transform;
    }

public:
    Runtime(const Descriptor &descriptor, const Labels &labels, std::vector<std::unique_ptr<Writer>> writers,
            const std::map<NSUInteger, CustomMaterial> &customMaterials = {})
        : _writers(std::move(writers)), _legacyCustom(descriptor.legacyUvExpressions.has_value()) {
        std::unordered_map<std::string, std::vector<Writer *>> byLabel, customByLabel;
        for (const auto &writer : _writers) {
            auto &target = writer->mode() == WriterMode::CustomMtoon ? customByLabel : byLabel;
            target[writer->label()].push_back(writer.get());
        }
        std::map<NSUInteger, std::vector<CustomGroup>> customByIndex;
        for (const auto &entry : labels) {
            const auto custom = customMaterials.find(entry.first);
            const auto matches = customByLabel.find(entry.second);
            if (custom == customMaterials.end() || custom->second.label != entry.second ||
                    matches == customByLabel.end()) continue;
            const auto outlines = customByLabel.find(custom->second.outlineLabel);
            customByIndex[entry.first].emplace_back(custom->second, matches->second,
                outlines == customByLabel.end() ? nullptr : &outlines->second, _legacyCustom);
        }
        std::map<NSUInteger, std::vector<Group>> byIndex;
        for (const auto &entry : labels) {
            auto matches = byLabel.find(entry.second);
            if (matches == byLabel.end()) continue;
            const Material &material = descriptor.materials.at(entry.first);
            auto &groups = byIndex[entry.first];
            for (Writer *writer : matches->second) {
                const bool unlit = material.unlit || writer->unlit();
                const bool toon = material.mtoon && !unlit;
                auto group = std::find_if(groups.begin(), groups.end(), [toon](const Group &candidate) {
                    return candidate.toon == toon;
                });
                if (group == groups.end()) {
                    groups.push_back({material, toon, {}, {}, {}});
                    group = std::prev(groups.end());
                }
                const bool color = writer->hasParameter("baseColorFactor");
                const bool emission = !unlit && writer->hasParameter("emissiveFactor");
                group->instances.push_back({writer, color, emission, {}, {}, {}, false, {}});
                group->writesColor |= color;
                group->writesEmission |= emission;
            }
            for (auto &group : groups) group.initialize();
        }
        for (const auto &expression : descriptor.expressions) {
            if (expression.first == "neutral") continue;
            for (const Bind &bind : expression.second) {
                const auto found = byIndex.find(bind.index);
                if (found != byIndex.end()) {
                    for (auto &group : found->second) {
                        const auto *base = group.base(bind.channel);
                        if (!base) continue;
                        Color delta{};
                        for (NSUInteger i = 0; i < delta.size(); ++i) delta[i] = bind.target[i] - (*base)[i];
                        if (delta != black) group.deltas.push_back({expression.first, bind.channel, delta});
                    }
                }
            }
        }
        const auto &customColorExpressions = descriptor.legacyColorExpressions ? *descriptor.legacyColorExpressions : descriptor.expressions;
        for (const auto &expression : customColorExpressions) {
            if (expression.first == "neutral") continue;
            for (const auto &bind : expression.second) {
                const auto custom = customByIndex.find(bind.index);
                if (custom == customByIndex.end()) continue;
                for (auto &group : custom->second) {
                    const auto base = group.bases.find(bind.channel);
                    if (base == group.bases.end()) continue;
                    Color delta{};
                    for (size_t i = 0; i < base->second.size(); ++i) delta[i] = bind.target[i] - base->second[i];
                    if (delta != black) group.deltas.push_back({expression.first, bind.channel, delta});
                }
            }
        }
        for (const auto &expression : descriptor.uvExpressions) {
            if (expression.first == "neutral") continue;
            for (const auto &bind : expression.second) {
                const auto found = byIndex.find(bind.materialIndex);
                if (found == byIndex.end()) continue;
                for (auto &group : found->second) {
                    for (auto &state : group.uv) {
                        if (state.scope == bind.scope) state.add(expression.first, bind);
                    }
                }
            }
        }
        const auto &customUvExpressions = descriptor.legacyUvExpressions ? *descriptor.legacyUvExpressions : descriptor.vrm1UvExpressions;
        for (const auto &expression : customUvExpressions) {
            if (expression.first == "neutral") continue;
            for (const auto &bind : expression.second) {
                const auto custom = customByIndex.find(bind.materialIndex);
                if (custom == customByIndex.end()) continue;
                for (auto &group : custom->second) {
                    for (auto &state : group.uv) {
                        if (state.scope == bind.scope) state.add(expression.first, bind);
                    }
                }
            }
        }
        for (auto &entry : byIndex) {
            for (auto &group : entry.second) {
                const bool animatesUv = std::any_of(group.uv.begin(), group.uv.end(),
                    [](const UvState &state) { return !state.deltas.empty(); });
                if (!group.deltas.empty() || animatesUv) _groups.push_back(std::move(group));
            }
        }
        for (auto &entry : customByIndex) {
            for (auto &group : entry.second) {
                const bool animatesUv = std::any_of(group.uv.begin(), group.uv.end(),
                    [](const UvState &state) { return !state.deltas.empty(); });
                if (!group.deltas.empty() || animatesUv) _customGroups.push_back(std::move(group));
            }
        }
    }

    size_t activeExpressionCount() const { return _activeExpressionCount; }

    void apply(const std::unordered_map<std::string, float> &weights) {
        std::set<std::string> active;
        for (auto &group : _groups) {
            Color color = group.color();
            Color shade = group.material.shade;
            Color emission = group.emission();
            Color rim = group.material.rim;
            bool colorAnimated = false;
            for (const auto &delta : group.deltas) {
                const auto weight = expressionWeight(weights, delta.expression);
                if (!weight) continue;
                Color *sum;
                switch (delta.channel) {
                    case Channel::Color: sum = &color; colorAnimated = true; break;
                    case Channel::Shade: sum = &shade; break;
                    case Channel::Emission: sum = &emission; break;
                    case Channel::Rim: sum = &rim; break;
                    default: continue;
                }
                for (NSUInteger i = 0; i < sum->size(); ++i) {
                    (*sum)[i] += *weight * delta.components[i];
                }
                active.insert(delta.expression);
            }
            const auto base = group.colorParameter(color, shade, rim, group.toon || colorAnimated);
            const auto glow = emissionParameter(emission);
            for (auto &instance : group.instances) {
                if (instance.color && instance.lastColor != base) {
                    instance.writer->setColor(base);
                    instance.lastColor = base;
                }
                if (instance.emission && instance.lastEmission != glow) {
                    instance.writer->setEmission(glow);
                    instance.lastEmission = glow;
                }
            }
            for (const auto &state : group.uv) state.apply(weights, active, group.instances);
        }
        std::unordered_map<std::string, float> normalizedWeights;
        if (_legacyCustom && !_customGroups.empty()) {
            @autoreleasepool {
                for (const auto &[rawName, weight] : weights) {
                    if (!std::isfinite(weight)) continue;
                    NSString *name = [[NSString alloc] initWithBytes:rawName.data() length:rawName.size() encoding:NSUTF8StringEncoding];
                    if (!name) continue;
                    const auto normalized = normalizeLegacyCustomName(name);
                    if (!normalized) continue;
                    // Multiple spellings of the same name represent one expression.
                    auto &value = normalizedWeights[*normalized];
                    value = std::max(value, weight);
                }
            }
        }
        const auto &customWeights = _legacyCustom ? normalizedWeights : weights;
        for (auto &group : _customGroups) group.apply(customWeights, active);
        _activeExpressionCount = active.size();
    }

private:
    static Parameter emissionParameter(const Color &color) {
        Parameter result{};
        for (NSUInteger i = 0; i < 3; ++i) result[i] = static_cast<float>(std::clamp(color[i], 0.0, double(maxFloat)));
        return result;
    }

    std::vector<std::unique_ptr<Writer>> _writers;
    std::vector<Group> _groups;
    std::vector<CustomGroup> _customGroups;
    bool _legacyCustom;
    size_t _activeExpressionCount = 0;
};

} // namespace broadcast_vrm_mtoon
