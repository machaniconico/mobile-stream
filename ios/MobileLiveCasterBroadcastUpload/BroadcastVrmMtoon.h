#pragma once

#import <Foundation/Foundation.h>
#import <CoreFoundation/CoreFoundation.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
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

inline std::optional<Color> legacyVector(NSArray *values, Channel channel) {
    const bool rgba = channel == Channel::Color;
    auto result = vectorValue(values, rgba || values.count == 4 ? 4 : 3);
    if (!result) return std::nullopt;
    if (!rgba) (*result)[3] = 0.0;
    if (rgba || channel == Channel::Shade) {
        for (NSUInteger i = 0; i < 3; ++i) {
            const double value = (*result)[i];
            (*result)[i] = value <= 0.04045 ? value / 12.92 : std::pow((value + 0.055) / 1.055, 2.4);
        }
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
inline void appendBinds(Descriptor &descriptor, const std::string &name, NSArray *binds, bool legacy,
                        MaterialIndex materialIndex) {
    if (name.empty()) return;
    for (id rawBind in binds) {
        NSDictionary *bind = dictionary(rawBind);
        auto index = materialIndex(bind);
        auto channel = bindChannel(string(bind[legacy ? @"propertyName" : @"type"]), legacy);
        if (!index || !channel) continue;
        NSArray *values = array(bind[@"targetValue"]);
        auto target = legacy ? legacyVector(values, *channel) : vectorValue(values, 4);
        if (!target) continue;
        if (*channel != Channel::Color) (*target)[3] = 0.0;
        if (!legacy && *channel == Channel::Emission) {
            scaleEmission(*target, descriptor.materials.at(*index).emissiveStrength);
        }
        descriptor.expressions[name].push_back({*index, *channel, *target});
    }
}

template<typename MaterialIndex, typename ParseBind>
inline void appendUvBinds(Descriptor &descriptor, const std::string &name, NSArray *rows,
                          MaterialIndex materialIndex, ParseBind parseBind) {
    if (name.empty()) return;
    for (id rawRow in rows) {
        NSDictionary *row = dictionary(rawRow);
        auto index = materialIndex(row);
        if (!index) continue;
        if (auto bind = parseBind(*index, row)) descriptor.uvExpressions[name].push_back(*bind);
    }
}

inline Descriptor parse(NSDictionary *root) {
    NSDictionary *extensions = dictionary(root[@"extensions"]);
    NSDictionary *vrm1 = dictionary(extensions[@"VRMC_vrm"]);
    NSDictionary *vrm0 = vrm1 ? nil : dictionary(extensions[@"VRM"]);
    NSArray *materials = array(root[@"materials"]);
    NSArray *legacy = array(vrm0[@"materialProperties"]);
    Descriptor result;
    std::unordered_map<std::string, std::vector<NSUInteger>> names;
    for (NSUInteger index = 0; index < materials.count; ++index) {
        NSDictionary *material = dictionary(materials[index]);
        if (!material) continue;
        NSDictionary *properties = index < legacy.count ? dictionary(legacy[index]) : nil;
        NSString *name = string(material[@"name"]) ?: string(properties[@"name"]);
        if (vrm0 && name.length) names[utf8Bytes(name)].push_back(index);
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
                appendBinds(result, name, array(expression[@"materialColorBinds"]), false, materialIndex);
                appendUvBinds(result, name, array(expression[@"textureTransformBinds"]), materialIndex,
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
            auto name = normalizeExpressionName(string(group[@"presetName"]));
            if (name.empty() || name == "unknown") name = normalizeExpressionName(string(group[@"name"]));
            if (name == "unknown") continue;
            const auto materialIndex = [&](NSDictionary *bind) -> std::optional<NSUInteger> {
                auto indices = names.find(utf8Bytes(string(bind[@"materialName"])));
                if (indices == names.end() || indices->second.size() != 1) return std::nullopt;
                return indices->second.front();
            };
            NSArray *rows = array(group[@"materialValues"]);
            appendBinds(result, name, rows, true, materialIndex);
            appendUvBinds(result, name, rows, materialIndex, legacyUvBind);
        }
    }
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

enum class TextureSlot { BaseColor, ShadeMultiply, ShadingShift, Emissive, RimMultiply, Matcap };
inline constexpr std::array textureSlotParameters{
    "baseColorMap", "shadeMultiplyMap", "shadingShiftMap", "emissiveMap", "rimMultiplyMap", "matcapMap"
};
inline constexpr bool textureSlotSrgb(TextureSlot slot) { return slot != TextureSlot::ShadingShift; }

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

struct CustomMaterial {
    NSUInteger materialIndex = 0;
    std::string label;
    Variant variant = Variant::Opaque;
    std::optional<float> maskThreshold;
    bool doubleSided = false;
    std::map<std::string, std::vector<float>> uniforms;
    std::vector<TextureBinding> textures;
};

struct SwapPlan {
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

inline std::set<NSUInteger> rawVrm1UvBoundMaterials(NSDictionary *root, NSUInteger materialCount) {
    NSDictionary *vrm = dictionary(dictionary(root[@"extensions"])[@"VRMC_vrm"]);
    NSDictionary *expressions = dictionary(vrm[@"expressions"]);
    std::set<NSUInteger> result;
    for (NSString *groupName in @[@"preset", @"custom"]) {
        NSDictionary *group = dictionary(expressions[groupName]);
        for (NSString *rawName in group) {
            const auto name = normalizeExpressionName(rawName);
            if (name.empty() || name == "neutral") continue;
            NSDictionary *expression = dictionary(group[rawName]);
            for (id rawBind in array(expression[@"textureTransformBinds"])) {
                NSDictionary *bind = dictionary(rawBind);
                const auto materialIndex = index(bind[@"material"], materialCount);
                if (materialIndex && readTransform(bind, false)) result.insert(*materialIndex);
            }
        }
    }
    return result;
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
    if (!extensions || ![string(dictionary(extensions[@"VRMC_vrm"])[@"specVersion"]) isEqualToString:@"1.0"]) {
        return "vrm-spec-version";
    }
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

inline void checkTextureInfo(NSDictionary *info, bool transformable) {
    if (integer(info, @"texCoord", 0) != 0) reject("tex-coord");
    NSDictionary *extensions = optionalObject(info, @"extensions");
    if (!extensions) return;
    for (id key in extensions) {
        if (![key isEqual:@"KHR_texture_transform"]) reject("texture-extension");
    }
    NSDictionary *transform = optionalObject(extensions, @"KHR_texture_transform");
    if (!transform) return;
    if (integer(transform, @"texCoord", 0) != 0) reject("tex-coord");
    const auto values = readTransform(transform);
    if (!values) reject("malformed-material");
    const UvTransform neutral;
    const bool identity = values->scale == neutral.scale && values->offset == neutral.offset &&
        values->rotation == neutral.rotation;
    if (!transformable && !identity) reject("texture-transform");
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

inline CustomMaterial planMaterial(NSDictionary *root, NSUInteger index, NSDictionary *material, const std::string *label,
                                   const Material *descriptor, bool uvBound, const std::optional<GlbBin> &bin,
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
    NSDictionary *pbr = optionalObject(material, @"pbrMetallicRoughness");
    if (material[@"normalTexture"]) reject("normal-texture");
    if (material[@"occlusionTexture"]) reject("occlusion-texture");
    if (pbr[@"metallicRoughnessTexture"]) reject("metallic-roughness-texture");
    static NSSet *allowedExtensions = [NSSet setWithArray:@[
        @"VRMC_materials_mtoon", @"KHR_materials_unlit", @"KHR_materials_emissive_strength"
    ]];
    for (id key in extensions) {
        if (![allowedExtensions containsObject:key]) reject("material-extension");
    }
    if (id mode = mtoon[@"outlineWidthMode"]) {
        if (!string(mode)) reject("malformed-material");
        if (![mode isEqual:@"none"]) reject("outline");
    }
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

    const std::array<NSDictionary *, 6> infos{
        textureInfo(pbr, @"baseColorTexture"), textureInfo(mtoon, @"shadeMultiplyTexture"),
        textureInfo(mtoon, @"shadingShiftTexture"), textureInfo(material, @"emissiveTexture"),
        textureInfo(mtoon, @"rimMultiplyTexture"), textureInfo(mtoon, @"matcapTexture")
    };
    const auto info = [&infos](TextureSlot slot) { return infos[static_cast<size_t>(slot)]; };
    for (size_t i = 0; i < infos.size(); ++i) {
        const auto slot = static_cast<TextureSlot>(i);
        if (infos[i]) checkTextureInfo(infos[i], slot == TextureSlot::BaseColor || slot == TextureSlot::Emissive);
    }
    if (NSDictionary *outline = textureInfo(mtoon, @"outlineWidthMultiplyTexture")) checkTextureInfo(outline, false);
    if (uvBound && (info(TextureSlot::ShadeMultiply) || info(TextureSlot::ShadingShift) ||
                    info(TextureSlot::RimMultiply))) reject("uv-bind-conflict");
    std::vector<TextureBinding> bindings;
    for (size_t i = 0; i < infos.size(); ++i) {
        if (infos[i]) bindings.push_back(resolveTexture(root, static_cast<TextureSlot>(i), infos[i], bin, images));
    }
    checkGeometry(root, index, info(TextureSlot::BaseColor) || info(TextureSlot::Emissive));

    NSDictionary *shift = info(TextureSlot::ShadingShift);
    const double shiftScale = shift ? scalar(shift, @"scale", 1.0) : 0.0;
    const auto uvMatrix = [descriptor](UvSlot slot) {
        const auto found = descriptor->uvBaselines.find(slot);
        const Matrix values = (found == descriptor->uvBaselines.end() ? UvTransform{} : found->second.transform).customMatrix();
        return std::vector<float>(values.begin(), values.end());
    };
    const auto vector3 = [](const std::array<float, 3> &values) { return std::vector<float>(values.begin(), values.end()); };
    CustomMaterial result;
    result.materialIndex = index;
    result.label = *label;
    result.variant = variant;
    if (variant == Variant::Masked) result.maskThreshold = static_cast<float>(std::clamp(cutoff, 0.0, 1.0));
    result.doubleSided = doubleSided;
    result.uniforms = {
        {"baseColorFactor", floats(color)},
        {"shadeColorFactor", floats(shade)},
        {"emissiveFactor", floats(emission)},
        {"matcapFactor", floats(matcap)},
        {"parametricRimColorFactor", floats(rim)},
        {"shadingParams", floats({scalar(mtoon, @"shadingShiftFactor", 0.0), scalar(mtoon, @"shadingToonyFactor", 0.9),
            shiftScale, scalar(mtoon, @"giEqualizationFactor", 0.9)})},
        {"rimParams", floats({scalar(mtoon, @"parametricRimFresnelPowerFactor", 5.0),
            scalar(mtoon, @"parametricRimLiftFactor", 0.0), scalar(mtoon, @"rimLightingMixFactor", 1.0),
            info(TextureSlot::Matcap) ? 1.0 : 0.0})},
        {"lightDirection", vector3(lightDirection())},
        {"lightColor", vector3(lightColor)},
        {"ambientSkyColor", vector3(ambientSkyColor)},
        {"ambientGroundColor", vector3(ambientGroundColor)},
        {"baseColorUvMatrix", uvMatrix(UvSlot::BaseColor)},
        {"emissiveUvMatrix", uvMatrix(UvSlot::Emissive)}
    };
    result.textures = std::move(bindings);
    return result;
}

} // namespace swap_detail

/** Plans the optional custom MToon swap. Model-level reasons apply to every material index. */
inline SwapPlan planCustomSwap(NSDictionary *root, const Descriptor &descriptor, const Labels &labels,
                               const std::optional<GlbBin> &bin) {
    NSArray *materials = array(root[@"materials"]);
    const char *modelReason = swap_detail::modelRejection(root);
    const auto uvBound = swap_detail::rawVrm1UvBoundMaterials(root, materials.count);
    SwapPlan plan;
    for (NSUInteger index = 0; index < materials.count; ++index) {
        try {
            if (modelReason) swap_detail::reject(modelReason);
            NSDictionary *material = dictionary(materials[index]);
            if (!material) swap_detail::reject("malformed-material");
            const auto label = labels.find(index);
            const auto found = descriptor.materials.find(index);
            std::map<NSUInteger, ImageBytes> resolved;
            plan.eligible.emplace(index, swap_detail::planMaterial(
                root, index, material, label == labels.end() ? nullptr : &label->second,
                found == descriptor.materials.end() ? nullptr : &found->second, uvBound.count(index) != 0, bin, resolved));
            plan.images.insert(resolved.begin(), resolved.end());
        } catch (const swap_detail::Rejection &rejection) {
            plan.rejected.emplace(index, rejection.reason);
        }
    }
    return plan;
}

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
                UvState state{slot, baseline.scope, baseline.transform, uvAnchor(material, baseline),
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

        CustomGroup(const Material &material, const CustomMaterial &custom, const std::vector<Writer *> &writers) {
            for (Writer *writer : writers) {
                instances.push_back({writer, false, false, {}, {}, {}, true, {}});
            }
            for (Channel channel : customChannels) {
                const auto &values = custom.uniforms.at(customParameter(channel));
                bases.emplace(channel, std::vector<double>(values.begin(), values.end()));
            }
            for (const auto &entry : material.uvBaselines) {
                const auto slot = entry.first;
                const auto &baseline = entry.second;
                UvState state{slot, baseline.scope, baseline.transform, uvAnchor(material, baseline),
                    baseline.transform.matrix().value_or(Matrix{}), {}, {}};
                state.customNeutral = baseline.transform.customMatrix();
                for (size_t i = 0; i < instances.size(); ++i) {
                    if (instances[i].writer->hasParameter(uvParameters[static_cast<size_t>(slot)])) state.matches.push_back(i);
                }
                if (!state.matches.empty()) uv.push_back(std::move(state));
            }
            // Seed change suppression with the staged uniforms; nothing is written at load.
            for (auto &instance : instances) {
                for (const auto &base : bases) instance.lastVectors[customParameter(base.first)] = customValue(base.first, base.second);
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
            for (Channel channel : customChannels) {
                const auto sum = sums.find(channel);
                const auto &values = sum == sums.end() ? bases.at(channel) : sum->second;
                const auto value = customValue(channel, values);
                for (auto &instance : instances) instance.writeVector(customParameter(channel), value, values.size());
            }
            for (const auto &state : uv) state.apply(weights, active, instances);
        }
    };

    // outlineColor is intentionally absent: custom MToon renders without outlines.
    static constexpr std::array customChannels{
        Channel::Color, Channel::Shade, Channel::Emission, Channel::Rim, Channel::Matcap
    };

    static const char *customParameter(Channel channel) {
        switch (channel) {
            case Channel::Color: return "baseColorFactor";
            case Channel::Shade: return "shadeColorFactor";
            case Channel::Emission: return "emissiveFactor";
            case Channel::Rim: return "parametricRimColorFactor";
            case Channel::Matcap: return "matcapFactor";
            case Channel::Outline: break;
        }
        return "";
    }

    // Custom color/shade/rim/matcap clamp to [0, 1]; emission only clamps to >= 0.
    static Parameter customValue(Channel channel, const std::vector<double> &values) {
        Parameter result{};
        for (size_t i = 0; i < values.size() && i < result.size(); ++i) {
            result[i] = static_cast<float>(channel == Channel::Emission
                ? std::clamp(values[i], 0.0, double(maxFloat)) : std::clamp(values[i], 0.0, 1.0));
        }
        return result;
    }

    static UvTransform uvAnchor(const Material &material, const UvBaseline &baseline) {
        if (baseline.scope == UvScope::Main && !material.uvBaselines.count(UvSlot::BaseColor)) {
            const auto normal = material.uvBaselines.find(UvSlot::Normal);
            if (normal != material.uvBaselines.end() && normal->second.scope == UvScope::Main) return normal->second.transform;
        }
        return std::find_if(material.uvBaselines.begin(), material.uvBaselines.end(),
            [&](const auto &candidate) { return candidate.second.scope == baseline.scope; })->second.transform;
    }

public:
    Runtime(const Descriptor &descriptor, const Labels &labels, std::vector<std::unique_ptr<Writer>> writers,
            const std::map<NSUInteger, CustomMaterial> &customMaterials = {})
        : _writers(std::move(writers)) {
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
            customByIndex[entry.first].emplace_back(descriptor.materials.at(entry.first), custom->second, matches->second);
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
        for (auto &group : _customGroups) group.apply(weights, active);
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
    size_t _activeExpressionCount = 0;
};

} // namespace broadcast_vrm_mtoon
