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
};

struct Bind {
    NSUInteger index;
    Channel channel;
    Color target;
};

struct Descriptor {
    std::map<NSUInteger, Material> materials;
    std::map<std::string, std::vector<Bind>> expressions;
};

using Labels = std::map<NSUInteger, std::string>;

struct Writer {
    virtual ~Writer() = default;
    virtual std::string label() const = 0;
    virtual bool unlit() const = 0;
    virtual bool masked() const = 0;
    virtual bool hasParameter(const char *name) const = 0;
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
    return std::abs(result) <= maxFloat ? std::optional<double>(result) : std::nullopt;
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

// Use the loader's float multiplication for both the baseline and VRM 1.0 targets.
inline void scaleEmission(Color &value, float strength) {
    for (NSUInteger i = 0; i < 3; ++i) {
        value[i] = std::clamp(static_cast<float>(value[i]) * strength, 0.0f, maxFloat);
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
    if (strength >= 0.0) result.emissiveStrength = static_cast<float>(strength);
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
                appendBinds(result, normalizeExpressionName(rawName), array(dictionary(group[rawName])[@"materialColorBinds"]),
                            false, [&](NSDictionary *bind) -> std::optional<NSUInteger> {
                    auto index = number(bind[@"material"]);
                    if (!index || *index < 0 || *index >= materials.count || std::floor(*index) != *index ||
                            !result.materials.count(static_cast<NSUInteger>(*index))) return std::nullopt;
                    return static_cast<NSUInteger>(*index);
                });
            }
        }
    } else {
        for (id rawGroup in array(dictionary(vrm0[@"blendShapeMaster"])[@"blendShapeGroups"])) {
            NSDictionary *group = dictionary(rawGroup);
            auto name = normalizeExpressionName(string(group[@"presetName"]));
            if (name.empty() || name == "unknown") name = normalizeExpressionName(string(group[@"name"]));
            if (name == "unknown") continue;
            appendBinds(result, name, array(group[@"materialValues"]), true,
                        [&](NSDictionary *bind) -> std::optional<NSUInteger> {
                auto indices = names.find(utf8Bytes(string(bind[@"materialName"])));
                if (indices == names.end() || indices->second.size() != 1) return std::nullopt;
                return indices->second.front();
            });
        }
    }
    return result;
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
    Labels labels;
    for (NSUInteger index : affected) {
        const std::string stem = "__mlc_vrm_mat_" + std::to_string(index);
        std::string label = stem;
        size_t suffix = 0;
        while (!used.insert(label).second) label = stem + "_" + std::to_string(++suffix);
        ((NSMutableDictionary *)materials[index])[@"name"] = [NSString stringWithUTF8String:label.c_str()];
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

    struct Instance {
        Writer *writer;
        bool color;
        bool emission;
        Parameter lastColor{};
        Parameter lastEmission{};
    };

    struct Group {
        Material material;
        bool toon;
        std::vector<Instance> instances;
        std::vector<Delta> deltas;
        bool writesColor = false;
        bool writesEmission = false;

        const Color &color() const { return toon ? material.color : material.gltfColor; }
        const Color &emission() const { return toon ? material.emission : material.gltfEmission; }
        const Color *base(Channel channel) const {
            switch (channel) {
                case Channel::Color: return writesColor ? &color() : nullptr;
                case Channel::Shade: return toon && writesColor ? &material.shade : nullptr;
                case Channel::Emission: return writesEmission ? &emission() : nullptr;
                default: return nullptr;
            }
        }

        Parameter colorParameter(const Color &value, const Color &shade, bool clampColor) const {
            Parameter result;
            for (NSUInteger i = 0; i < 4; ++i) {
                const double tint = toon && i < 3 ? 0.8 + 0.2 * std::clamp(shade[i], 0.0, 1.0) : 1.0;
                result[i] = static_cast<float>((clampColor ? std::clamp(value[i], 0.0, 1.0) : value[i]) * tint);
            }
            return result;
        }

        void initialize() {
            const auto baseColor = colorParameter(color(), material.shade, toon);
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
                    groups.push_back({material, toon, {}, {}});
                    group = std::prev(groups.end());
                }
                const bool color = writer->hasParameter("baseColorFactor");
                const bool emission = !unlit && writer->hasParameter("emissiveFactor");
                group->instances.push_back({writer, color, emission});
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
        for (auto &entry : byIndex) {
            for (auto &group : entry.second) {
                if (!group.deltas.empty()) _groups.push_back(std::move(group));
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
            bool colorAnimated = false;
            for (const auto &delta : group.deltas) {
                const auto weight = weights.find(delta.expression);
                if (weight == weights.end() || !std::isfinite(weight->second) || weight->second <= 0.001f) continue;
                Color *sum;
                switch (delta.channel) {
                    case Channel::Color: sum = &color; colorAnimated = true; break;
                    case Channel::Shade: sum = &shade; break;
                    case Channel::Emission: sum = &emission; break;
                    default: continue;
                }
                for (NSUInteger i = 0; i < sum->size(); ++i) {
                    (*sum)[i] += static_cast<double>(weight->second) * delta.components[i];
                }
                active.insert(delta.expression);
            }
            const auto base = group.colorParameter(color, shade, group.toon || colorAnimated);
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
