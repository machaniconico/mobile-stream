#pragma once

#import <Foundation/Foundation.h>
#import <CoreFoundation/CoreFoundation.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <iterator>
#include <limits>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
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
    return std::isfinite(value) && std::abs(value) <= static_cast<double>(std::numeric_limits<float>::max());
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
};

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

struct Writer {
    virtual ~Writer() = default;
    virtual std::string label() const = 0;
    virtual bool unlit() const = 0;
    virtual bool masked() const = 0;
    virtual bool hasParameter(const char *name) const = 0;
    virtual void setMatrix(const char *name, const Matrix &values) = 0;
    virtual void setScalar(const char *name, float value) = 0;
    virtual void setColor(const Parameter &value) = 0;
    virtual void setEmission(const Parameter &value) = 0;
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

inline void clearInvalidUvTransforms(NSDictionary *material) {
    NSDictionary *pbr = dictionary(material[@"pbrMetallicRoughness"]);
    NSDictionary *specular = dictionary(dictionary(material[@"extensions"])[@"KHR_materials_pbrSpecularGlossiness"]);
    const std::array infos{
        pbr[@"baseColorTexture"], pbr[@"metallicRoughnessTexture"],
        specular[@"diffuseTexture"], specular[@"specularGlossinessTexture"],
        material[@"normalTexture"], material[@"emissiveTexture"], material[@"occlusionTexture"]
    };
    for (id info : infos) {
        auto *extensions = (NSMutableDictionary *)dictionary(dictionary(info)[@"extensions"]);
        id transform = extensions[@"KHR_texture_transform"];
        if (!transform) continue;
        auto *authored = (NSMutableDictionary *)dictionary(transform);
        // The descriptor already holds the fallback. Keep malformed numeric fields away from gltfio.
        if (!authored) {
            [extensions removeObjectForKey:@"KHR_texture_transform"];
        } else if (!readTransform(authored)) {
            [authored removeObjectsForKeys:@[@"scale", @"offset", @"rotation"]];
        }
    }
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
        clearInvalidUvTransforms(material);
        labels.emplace(index, std::move(label));
    }
    return labels;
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

        void writeMatrix(UvSlot slot, const Matrix &matrix) {
            auto last = lastMatrices.find(slot);
            if (last != lastMatrices.end() && last->second == matrix) return;
            writer->setMatrix(uvParameters[static_cast<size_t>(slot)], matrix);
            lastMatrices[slot] = matrix;
        }
    };

    struct UvState {
        UvSlot slot;
        UvScope scope;
        UvTransform baseline, anchor;
        Matrix neutral;
        std::vector<size_t> matches;
        std::vector<UvDelta> deltas;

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
            if (animated) {
                auto transform = baseline;
                for (size_t axis = 0; axis < 2; ++axis) {
                    const double reference = anchor.scale[axis];
                    transform.scale[axis] = reference == 0.0 ? baseline.scale[axis] + scale[axis]
                        : baseline.scale[axis] * (1.0 + scale[axis] / reference);
                    transform.offset[axis] += offset[axis];
                }
                if (const auto composed = transform.matrix()) matrix = *composed;
            }
            for (size_t index : matches) instances[index].writeMatrix(slot, matrix);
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
                auto anchor = std::find_if(material.uvBaselines.begin(), material.uvBaselines.end(),
                    [&](const auto &candidate) { return candidate.second.scope == baseline.scope; });
                if (baseline.scope == UvScope::Main && !material.uvBaselines.count(UvSlot::BaseColor)) {
                    const auto normal = material.uvBaselines.find(UvSlot::Normal);
                    if (normal != material.uvBaselines.end() && normal->second.scope == UvScope::Main) anchor = normal;
                }
                const Matrix neutral{1.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 0.0f, 1.0f};
                UvState state{slot, baseline.scope, baseline.transform, anchor->second.transform,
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

public:
    Runtime(const Descriptor &descriptor, const Labels &labels, std::vector<std::unique_ptr<Writer>> writers)
        : _writers(std::move(writers)) {
        std::unordered_map<std::string, std::vector<Writer *>> byLabel;
        for (const auto &writer : _writers) byLabel[writer->label()].push_back(writer.get());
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
                group->instances.push_back({writer, color, emission, {}, {}, {}});
                group->writesColor |= color;
                group->writesEmission |= emission;
            }
            for (auto &group : groups) group.initialize();
        }
        for (const auto &expression : descriptor.expressions) {
            if (expression.first == "neutral") continue;
            for (const Bind &bind : expression.second) {
                const auto found = byIndex.find(bind.index);
                if (found == byIndex.end()) continue;
                for (auto &group : found->second) {
                    const auto *base = group.base(bind.channel);
                    if (!base) continue;
                    Color delta{};
                    for (NSUInteger i = 0; i < delta.size(); ++i) delta[i] = bind.target[i] - (*base)[i];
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
        for (auto &entry : byIndex) {
            for (auto &group : entry.second) {
                const bool animatesUv = std::any_of(group.uv.begin(), group.uv.end(),
                    [](const UvState &state) { return !state.deltas.empty(); });
                if (!group.deltas.empty() || animatesUv) _groups.push_back(std::move(group));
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
    size_t _activeExpressionCount = 0;
};

} // namespace broadcast_vrm_mtoon
