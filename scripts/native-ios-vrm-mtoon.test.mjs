import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { it } from "vitest";

const harness = String.raw`
#import "BroadcastVrmMtoon.h"

#include <cstdlib>
#include <iostream>

using namespace broadcast_vrm_mtoon;

static void check(bool passed, const std::string &message) {
    if (passed) return;
    std::cerr << message << '\n';
    std::exit(1);
}

template<typename Vector>
static void checkVector(NSArray *expected, const Vector &actual, NSUInteger count,
                        NSUInteger offset, const std::string &context) {
    check(expected.count == count + offset, context + " vector length");
    for (NSUInteger i = 0; i < count; ++i) {
        const double target = [expected[i + offset] doubleValue];
        check(std::abs(target - actual[i]) <= std::max(1e-6, std::abs(target) * 1e-7), context + " component " +
              std::to_string(i) + ": expected " + std::to_string(target) +
              ", got " + std::to_string(actual[i]));
    }
}

class RecordingWriter : public Writer {
public:
    struct Write {
        std::string parameter;
        std::array<double, 9> values;
        NSUInteger count;
    };
    std::string id;
    std::vector<Write> writes;

    RecordingWriter(NSDictionary *row, NSString *label)
        : id([row[@"id"] UTF8String]), _label(label.UTF8String),
          _unlit([row[@"unlit"] boolValue]), _masked([row[@"masked"] boolValue]) {
        for (NSString *parameter in row[@"params"] ?:
             @[@"roughnessFactor", @"metallicFactor", @"baseColorFactor", @"emissiveFactor"]) {
            _parameters.emplace(parameter.UTF8String);
        }
    }
    std::string label() const override { return _label; }
    bool unlit() const override { return _unlit; }
    bool masked() const override { return _masked; }
    bool hasParameter(const char *name) const override { return _parameters.count(name) != 0; }
    void setMatrix(const char *name, const Matrix &values) override {
        Write write{name, {}, values.size()};
        for (size_t i = 0; i < values.size(); ++i) {
            check(values[i] != 0.0f || !std::signbit(values[i]), id + " negative matrix zero");
            write.values[i] = values[i];
        }
        writes.push_back(write);
    }
    void setScalar(const char *name, float value) override { writes.push_back({name, {value}, 1}); }
    void setColor(const Parameter &v) override {
        writes.push_back({"baseColorFactor", {v[0], v[1], v[2], v[3]}, 4});
    }
    void setEmission(const Parameter &v) override {
        writes.push_back({"emissiveFactor", {v[0], v[1], v[2]}, 3});
    }
    void setVector(const char *name, const Parameter &v, size_t count) override {
        writes.push_back({name, {v[0], v[1], v[2], v[3]}, count});
    }
    void setMaskThreshold(float value) override { setScalar("maskThreshold", value); }

private:
    std::string _label;
    bool _unlit;
    bool _masked;
    std::set<std::string> _parameters;
};

static void checkWrites(NSDictionary *expected, const std::vector<RecordingWriter *> &writers,
                        const std::string &context) {
    for (auto *writer : writers) {
        NSArray *calls = expected[@(writer->id.c_str())];
        const std::string path = context + " instance " + writer->id;
        check(calls.count == writer->writes.size(), path + " write count");
        for (NSUInteger i = 0; i < calls.count; ++i) {
            NSArray *call = calls[i];
            const auto &write = writer->writes[i];
            check(write.parameter == [call[0] UTF8String], path + " write parameter");
            checkVector(call, write.values, write.count, 1, path + " " + write.parameter);
        }
        writer->writes.clear();
    }
}

static void exercise(NSDictionary *fixture) {
    const std::string context = [fixture[@"name"] UTF8String];
    NSMutableDictionary *model = fixture[@"model"];
    const auto descriptor = parse(model);
    NSDictionary *materials = fixture[@"materials"];
    for (NSString *key in materials) {
        auto found = descriptor.materials.find(key.integerValue);
        check(found != descriptor.materials.end(), context + " missing material");
        const auto &material = found->second;
        NSDictionary *actual = @{
            @"mtoon": @(material.mtoon), @"unlit": @(material.unlit),
            @"roughness": @(material.roughness), @"metallic": @(material.metallic), @"cutoff": @(material.cutoff),
            @"alphaMode": @[@"OPAQUE", @"MASK", @"BLEND"][static_cast<size_t>(material.alphaMode)]
        };
        const std::map<std::string, Color> colors{
            {"color", material.color}, {"shade", material.shade}, {"emission", material.emission},
            {"matcap", material.matcap}, {"rim", material.rim}, {"outline", material.outline}
        };
        NSDictionary *expected = materials[key];
        for (NSString *field in expected) {
            const std::string path = context + " material " + key.UTF8String + " field " + field.UTF8String;
            auto color = colors.find(field.UTF8String);
            if (color != colors.end()) {
                checkVector(expected[field], color->second, [field isEqualToString:@"color"] ? 4 : 3, 0, path);
            } else if ([field isEqualToString:@"lighting"]) {
                const auto &light = material.lighting;
                const std::array values{light.shift, light.toony, light.gi, light.rimPower, light.rimLift, light.rimMix};
                checkVector(expected[field], values, values.size(), 0, path);
            } else if ([field isEqualToString:@"roughness"] || [field isEqualToString:@"metallic"] ||
                       [field isEqualToString:@"cutoff"]) {
                check(std::abs([actual[field] doubleValue] - [expected[field] doubleValue]) <= 1e-6, path);
            } else {
                check([actual[field] isEqual:expected[field]], path);
            }
        }
    }

    NSDictionary *binds = fixture[@"binds"];
    check(binds.count == descriptor.expressions.size(), context + " expression count");
    for (const auto &expression : descriptor.expressions) {
        const std::string path = context + " expression " + expression.first;
        NSArray *expected = binds[@(expression.first.c_str())];
        check(expected != nil && expected.count == expression.second.size(), path + " bind count");
        for (NSUInteger i = 0; i < expected.count; ++i) {
            NSArray *row = expected[i];
            const auto &bind = expression.second[i];
            const auto *channelNames = @[@"COLOR", @"SHADE", @"EMISSION", @"MATCAP", @"RIM", @"OUTLINE"];
            check(bind.index == [row[0] unsignedIntegerValue], path + " material index");
            check([row[1] isEqual:channelNames[static_cast<size_t>(bind.channel)]], path + " channel");
            checkVector(row, bind.target, bind.channel == Channel::Color ? 4 : 3, 2, path);
        }
    }

    NSDictionary *expectedBaselines = fixture[@"uvBaselines"];
    const auto *scopeNames = @[@"ALL", @"MAIN", @"EMISSION"];
    for (NSString *index in expectedBaselines) {
        const auto &baselines = descriptor.materials.at(index.integerValue).uvBaselines;
        NSDictionary *expected = expectedBaselines[index];
        check(expected.count == baselines.size(), context + " UV baseline count");
        for (const auto &entry : baselines) {
            const auto &baseline = entry.second;
            NSArray *row = expected[@(uvParameters[static_cast<size_t>(entry.first)])];
            check(row.count == 6 && [row[0] isEqual:scopeNames[static_cast<size_t>(baseline.scope)]],
                  context + " UV baseline scope");
            const auto &uv = baseline.transform;
            const std::array values{uv.scale[0], uv.scale[1], uv.offset[0], uv.offset[1], uv.rotation};
            checkVector(row, values, values.size(), 1, context + " UV baseline");
        }
    }

    NSDictionary *uvBinds = fixture[@"uvBinds"];
    check(uvBinds.count == descriptor.uvExpressions.size(), context + " UV expression count");
    for (const auto &expression : descriptor.uvExpressions) {
        const std::string path = context + " UV expression " + expression.first;
        NSArray *expected = uvBinds[@(expression.first.c_str())];
        check(expected != nil && expected.count == expression.second.size(), path + " bind count");
        for (NSUInteger i = 0; i < expected.count; ++i) {
            NSArray *row = expected[i];
            const auto &bind = expression.second[i];
            check(bind.materialIndex == [row[0] unsignedIntegerValue], path + " material index");
            check([row[1] isEqual:scopeNames[static_cast<size_t>(bind.scope)]], path + " scope");
            check([row[2] isEqual:@[@"BOTH", @"S", @"T"][static_cast<size_t>(bind.axes)]], path + " axes");
            const auto &target = bind.target;
            const Color values{target.scale[0], target.scale[1], target.offset[0], target.offset[1]};
            checkVector(row, values, 4, 3, path);
        }
    }

    const auto labels = assignLabels(model, descriptor);
    NSDictionary *expectedLabels = fixture[@"labels"];
    check(expectedLabels.count == labels.size(), context + " label count");
    NSArray *modelMaterials = model[@"materials"];
    for (const auto &entry : labels) {
        NSString *index = [NSString stringWithFormat:@"%lu", static_cast<unsigned long>(entry.first)];
        NSString *label = @(entry.second.c_str());
        check([label isEqual:expectedLabels[index]], context + " assigned label");
        check([label isEqual:dictionary(modelMaterials[entry.first])[@"name"]], context + " serialized label");
    }
    std::vector<std::unique_ptr<Writer>> writers;
    std::vector<RecordingWriter *> recordings;
    for (NSDictionary *row in fixture[@"instances"]) {
        NSString *label = dictionary(modelMaterials[[row[@"index"] unsignedIntegerValue]])[@"name"];
        auto writer = std::make_unique<RecordingWriter>(row, label);
        recordings.push_back(writer.get());
        writers.push_back(std::move(writer));
    }
    Runtime runtime(descriptor, labels, std::move(writers));
    for (NSArray *sample in fixture[@"uvSamples"]) {
        const std::string id = [sample[0] UTF8String], parameter = [sample[1] UTF8String];
        const auto writer = std::find_if(recordings.begin(), recordings.end(),
            [&](const auto *recording) { return recording->id == id; });
        check(writer != recordings.end(), context + " UV sample writer");
        const auto &writes = (*writer)->writes;
        const auto matrix = std::find_if(writes.begin(), writes.end(),
            [&](const auto &write) { return write.parameter == parameter && write.count == 9; });
        check(matrix != writes.end(), context + " UV sample matrix");
        const double u = [sample[2] doubleValue], v = [sample[3] doubleValue];
        const auto &m = matrix->values;
        check(std::abs(u * m[0] + v * m[1] + m[2] - [sample[4] doubleValue]) <= 1e-6, context + " sample U");
        check(std::abs(u * m[3] + v * m[4] + m[5] - [sample[5] doubleValue]) <= 1e-6, context + " sample V");
    }
    checkWrites(fixture[@"loadWrites"], recordings, context + " load");
    NSUInteger i = 0;
    for (NSDictionary *frame in fixture[@"frames"]) {
        std::unordered_map<std::string, float> weights;
        NSDictionary *rawWeights = frame[@"weights"];
        for (NSString *key in rawWeights) {
            id raw = rawWeights[key];
            const float infinity = std::numeric_limits<float>::infinity();
            float value;
            if ([raw isEqual:@"NaN"]) value = std::numeric_limits<float>::quiet_NaN();
            else if ([raw isEqual:@"+Inf"]) value = infinity;
            else if ([raw isEqual:@"-Inf"]) value = -infinity;
            else value = [raw floatValue];
            weights[normalizeExpressionName(key)] = value;
        }
        runtime.apply(weights);
        const std::string path = context + " frame " + std::to_string(i++);
        check(runtime.activeExpressionCount() == [frame[@"active"] unsignedIntegerValue], path + " active expression count");
        checkWrites(frame[@"writes"], recordings, path);
    }
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        check(argc == 2, "Expected fixture path");
        NSData *data = [NSData dataWithContentsOfFile:@(argv[1])];
        check(data != nil, "Could not read fixture");
        NSError *error = nil;
        NSArray *fixtures = [NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingMutableContainers error:&error];
        check([fixtures isKindOfClass:NSArray.class] && fixtures.count > 0, "Could not parse fixture");
        for (NSDictionary *fixture in fixtures) exercise(fixture);
    }
}
`;

it.skipIf(process.platform !== "darwin")("matches shared iOS VRM material descriptor and render vectors", () => {
  const directory = mkdtempSync(join(tmpdir(), "native-ios-vrm-mtoon-"));
  try {
    const source = join(directory, "main.mm");
    const executable = join(directory, "mtoon-parity");
    writeFileSync(source, harness);
    execFileSync("xcrun", [
      "clang++", "-std=c++17", "-ObjC++", "-fobjc-arc", "-framework", "Foundation",
      "-I", resolve("ios/MobileLiveCasterBroadcastUpload"), source, "-o", executable,
    ], { timeout: 45_000 });
    execFileSync(executable, [
      resolve("android/app/src/test/resources/vrm/mtoon-parity.json"),
    ], { timeout: 10_000 });
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}, 60_000);

const swapHarness = String.raw`
#import "BroadcastVrmMtoon.h"

#include <cstdlib>
#include <iostream>
#include <stdexcept>

using namespace broadcast_vrm_mtoon;

static void check(bool passed, const std::string &message) {
    if (passed) return;
    std::cerr << message << '\n';
    std::exit(1);
}

template<typename Vector>
static void checkVector(NSArray *expected, const Vector &actual, NSUInteger count,
                        NSUInteger offset, const std::string &context) {
    check(expected.count == count + offset, context + " vector length");
    for (NSUInteger i = 0; i < count; ++i) {
        const double target = [expected[i + offset] doubleValue];
        check(std::abs(target - actual[i]) <= std::max(1e-6, std::abs(target) * 1e-7), context + " component " +
              std::to_string(i) + ": expected " + std::to_string(target) +
              ", got " + std::to_string(actual[i]));
    }
}

static std::string text(id value) { return [value UTF8String] ?: ""; }

static std::set<std::string> keys(NSDictionary *dictionary) {
    std::set<std::string> result;
    for (NSString *key in dictionary) result.insert(key.UTF8String);
    return result;
}

template<typename Map>
static std::set<std::string> indexKeys(const Map &map) {
    std::set<std::string> result;
    for (const auto &entry : map) result.insert(std::to_string(entry.first));
    return result;
}

class RecordingWriter : public Writer {
public:
    struct Write {
        std::string parameter;
        std::array<double, 9> values;
        NSUInteger count;
    };
    std::string id;
    std::vector<Write> writes;

    RecordingWriter(NSDictionary *row, NSString *label)
        : id(text(row[@"id"])), _label(label.UTF8String), _unlit([row[@"unlit"] boolValue]),
          _masked([row[@"masked"] boolValue]),
          _mode([row[@"mode"] isEqual:@"custom"] ? WriterMode::CustomMtoon : WriterMode::Ubershader) {
        for (NSString *parameter in row[@"params"] ?:
             @[@"roughnessFactor", @"metallicFactor", @"baseColorFactor", @"emissiveFactor"]) {
            _parameters.emplace(parameter.UTF8String);
        }
    }
    WriterMode mode() const override { return _mode; }
    std::string label() const override { return _label; }
    bool unlit() const override { return _unlit; }
    bool masked() const override { return _masked; }
    bool hasParameter(const char *name) const override { return _parameters.count(name) != 0; }
    void setMatrix(const char *name, const Matrix &values) override {
        Write write{name, {}, values.size()};
        for (size_t i = 0; i < values.size(); ++i) {
            check(values[i] != 0.0f || !std::signbit(values[i]), id + " negative matrix zero");
            write.values[i] = values[i];
        }
        writes.push_back(write);
    }
    void setScalar(const char *name, float value) override { writes.push_back({name, {value}, 1}); }
    void setColor(const Parameter &v) override {
        writes.push_back({"baseColorFactor", {v[0], v[1], v[2], v[3]}, 4});
    }
    void setEmission(const Parameter &v) override {
        writes.push_back({"emissiveFactor", {v[0], v[1], v[2]}, 3});
    }
    void setVector(const char *name, const Parameter &v, size_t count) override {
        writes.push_back({name, {v[0], v[1], v[2], v[3]}, count});
    }
    void setMaskThreshold(float value) override { setScalar("maskThreshold", value); }

private:
    std::string _label;
    bool _unlit;
    bool _masked;
    WriterMode _mode;
    std::set<std::string> _parameters;
};

static void checkWrites(NSDictionary *expected, const std::vector<RecordingWriter *> &writers,
                        const std::string &context) {
    for (auto *writer : writers) {
        NSArray *calls = expected[@(writer->id.c_str())];
        const std::string path = context + " instance " + writer->id;
        check(calls.count == writer->writes.size(), path + " write count");
        for (NSUInteger i = 0; i < calls.count; ++i) {
            NSArray *call = calls[i];
            const auto &write = writer->writes[i];
            check(write.parameter == text(call[0]), path + " write parameter " + write.parameter);
            checkVector(call, write.values, write.count, 1, path + " " + write.parameter);
        }
        writer->writes.clear();
    }
}

static std::optional<GlbBin> binFor(NSDictionary *vector) {
    NSString *encoded = vector[@"binBase64"];
    if (encoded.length == 0) return std::nullopt;
    NSData *data = decodeBase64(encoded.UTF8String);
    check(data != nil, "fixture BIN is not canonical base64");
    return GlbBin{data, 0, data.length};
}

struct Planned {
    Descriptor descriptor;
    Labels labels;
    SwapPlan plan;
};

static Planned planFor(NSDictionary *vector) {
    NSMutableDictionary *model = vector[@"gltf"];
    Planned result;
    result.descriptor = parse(model);
    if (NSDictionary *expectedRawOnly = vector[@"rawOnlyLegacyUv"]) {
        const std::string context = text(vector[@"name"]) + " raw legacy UV binds";
        check(result.descriptor.legacyUvExpressions.has_value(), context + " missing");
        std::map<std::string, std::vector<UvBind>> rawOnly;
        for (const auto &[name, raw] : *result.descriptor.legacyUvExpressions) {
            const auto filtered = result.descriptor.uvExpressions.find(name);
            for (const auto &bind : raw) {
                if (filtered != result.descriptor.uvExpressions.end() &&
                    std::any_of(filtered->second.begin(), filtered->second.end(), [&](const UvBind &kept) {
                        return kept.materialIndex == bind.materialIndex && kept.scope == bind.scope && kept.axes == bind.axes &&
                            kept.target.scale == bind.target.scale && kept.target.offset == bind.target.offset &&
                            kept.target.rotation == bind.target.rotation;
                    })) continue;
                rawOnly[name].push_back(bind);
            }
        }
        check(rawOnly.size() == expectedRawOnly.count, context + " expression names");
        constexpr std::array scopes{"ALL", "MAIN", "EMISSION"};
        constexpr std::array axes{"BOTH", "S", "T"};
        for (NSString *key in expectedRawOnly) {
            NSArray *expectedBinds = expectedRawOnly[key];
            const auto found = rawOnly.find(text(key));
            const std::string path = context + " " + text(key);
            check(found != rawOnly.end() && found->second.size() == expectedBinds.count, path + " bind count");
            for (size_t index = 0; index < found->second.size(); ++index) {
                const auto &bind = found->second[index];
                NSDictionary *expected = expectedBinds[index];
                NSDictionary *target = expected[@"target"];
                NSArray *scale = target[@"scale"], *offset = target[@"offset"];
                check(bind.materialIndex == [expected[@"materialIndex"] unsignedIntegerValue], path + " material index");
                check(scopes[static_cast<size_t>(bind.scope)] == text(expected[@"scope"]), path + " scope");
                check(axes[static_cast<size_t>(bind.axes)] == text(expected[@"axes"]), path + " axes");
                check(bind.target.scale == (Vec2{[scale[0] doubleValue], [scale[1] doubleValue]}) &&
                      bind.target.offset == (Vec2{[offset[0] doubleValue], [offset[1] doubleValue]}) &&
                      bind.target.rotation == [target[@"rotation"] doubleValue], path + " target");
            }
        }
    }
    result.labels = assignLabels(model, result.descriptor);
    NSDictionary *source = sourceForCustomSwap(model, result.labels);
    NSDictionary *expected = vector[@"sanitizedBaseColorTransforms"];
    for (NSString *index in expected) {
        NSDictionary *material = model[@"materials"][[index integerValue]];
        NSDictionary *texture = material[@"pbrMetallicRoughness"][@"baseColorTexture"];
        id transform = texture[@"extensions"][@"KHR_texture_transform"];
        const bool matches = expected[index] == NSNull.null ? transform == nil : [transform isEqual:expected[index]];
        check(matches, text(vector[@"name"]) + " sanitized base color transform " + text(index));
    }
    result.plan = planCustomSwap(source, result.descriptor, result.labels, binFor(vector));
    return result;
}

static void exerciseCase(NSDictionary *vector) {
    const std::string context = text(vector[@"name"]);
    const auto planned = planFor(vector);
    const auto &plan = planned.plan;
    NSDictionary *expected = vector[@"expected"];
    NSDictionary *expectedLabels = expected[@"labels"];
    check(expectedLabels.count == planned.labels.size(), context + " label count");
    for (const auto &entry : planned.labels) {
        check(text(expectedLabels[@(std::to_string(entry.first).c_str())]) == entry.second, context + " label");
    }
    NSDictionary *materials = expected[@"materials"];
    auto planned_keys = indexKeys(plan.eligible);
    const auto rejectedKeys = indexKeys(plan.rejected);
    planned_keys.insert(rejectedKeys.begin(), rejectedKeys.end());
    check(keys(materials) == planned_keys, context + " material keys");
    for (NSString *key in materials) {
        const NSUInteger index = key.integerValue;
        NSDictionary *row = materials[key];
        const std::string path = context + " material " + key.UTF8String;
        if (![row[@"eligible"] boolValue]) {
            check(!plan.eligible.count(index), path + " unexpectedly eligible");
            const auto rejected = plan.rejected.find(index);
            check(rejected != plan.rejected.end() && rejected->second == text(row[@"reason"]),
                  path + " reason: expected " + text(row[@"reason"]) + ", got " +
                  (rejected == plan.rejected.end() ? std::string("eligible") : rejected->second));
            continue;
        }
        const auto found = plan.eligible.find(index);
        check(found != plan.eligible.end(), path + " rejected " +
              (plan.rejected.count(index) ? plan.rejected.at(index) : std::string("?")));
        const auto &material = found->second;
        check(material.label == text(row[@"label"]), path + " label");
        check(variantNames[static_cast<size_t>(material.variant)] == text(row[@"variant"]), path + " variant");
        if ([row[@"maskThreshold"] isKindOfClass:NSNull.class]) {
            check(!material.maskThreshold, path + " mask threshold");
        } else {
            check(material.maskThreshold && std::abs(*material.maskThreshold - [row[@"maskThreshold"] doubleValue]) <= 1e-7,
                  path + " mask threshold value");
        }
        check(material.doubleSided == [row[@"doubleSided"] boolValue], path + " doubleSided");
        check(text(row[@"culling"]) == (material.doubleSided ? "NONE" : "BACK"), path + " culling");
        NSDictionary *uniforms = row[@"uniforms"];
        std::set<std::string> uniformNames;
        for (const auto &entry : material.uniforms) uniformNames.insert(entry.first);
        check(keys(uniforms) == uniformNames, path + " uniform names");
        for (const auto &entry : material.uniforms) {
            checkVector(uniforms[@(entry.first.c_str())], entry.second, entry.second.size(), 0,
                        path + " uniform " + entry.first);
        }
        if (NSArray *uber = row[@"uberBaseColorUvMatrix"]) {
            const auto matrix = planned.descriptor.materials.at(index).uvBaselines.at(UvSlot::BaseColor).transform.matrix();
            check(matrix.has_value(), path + " uber matrix");
            checkVector(uber, *matrix, 9, 0, path + " uber matrix");
        }
        NSDictionary *textures = row[@"textures"];
        std::set<std::string> slots;
        for (const auto &binding : material.textures) slots.insert(textureSlotParameters[static_cast<size_t>(binding.slot)]);
        check(keys(textures) == slots, path + " texture slots");
        for (const auto &binding : material.textures) {
            const char *slot = textureSlotParameters[static_cast<size_t>(binding.slot)];
            NSDictionary *texture = textures[@(slot)];
            const std::string texturePath = path + " texture " + slot;
            check([texture[@"image"] unsignedIntegerValue] == binding.image, texturePath + " image");
            check([texture[@"srgb"] boolValue] == textureSlotSrgb(binding.slot), texturePath + " srgb");
            check(text(texture[@"wrapS"]) == wrapNames[static_cast<size_t>(binding.sampler.wrapS)], texturePath + " wrapS");
            check(text(texture[@"wrapT"]) == wrapNames[static_cast<size_t>(binding.sampler.wrapT)], texturePath + " wrapT");
            check(text(texture[@"magFilter"]) == magFilterNames[static_cast<size_t>(binding.sampler.magFilter)],
                  texturePath + " magFilter");
            check(text(texture[@"minFilter"]) == minFilterNames[static_cast<size_t>(binding.sampler.minFilter)],
                  texturePath + " minFilter");
        }
    }
    NSDictionary *images = expected[@"images"] ?: @{};
    check(keys(images) == indexKeys(plan.images), context + " image keys");
    for (const auto &entry : plan.images) {
        NSDictionary *row = images[@(std::to_string(entry.first).c_str())];
        check(text(row[@"source"]) == entry.second.source, context + " image source");
        check(text(row[@"mimeType"]) == entry.second.mimeType, context + " image mimeType");
        check([row[@"byteLength"] unsignedIntegerValue] == entry.second.length, context + " image byteLength");
        check(entry.second.offset + entry.second.length <= entry.second.data.length, context + " image range");
    }
    NSArray *requests = expected[@"textureRequests"] ?: @[];
    const auto actualRequests = plan.textureRequests();
    check(requests.count == actualRequests.size(), context + " texture request count");
    NSUInteger requestIndex = 0;
    for (const auto &entry : actualRequests) {
        NSArray *row = requests[requestIndex++];
        check([row[0] unsignedIntegerValue] == entry.first.image && [row[1] boolValue] == entry.first.srgb &&
              [row[2] boolValue] == entry.second, context + " texture request");
    }
    NSArray *live = vector[@"live"];
    if (!live) return;
    std::vector<LivePrimitive<std::string>> primitives;
    for (NSArray *row in live) primitives.push_back({text(row[0]), [row[1] unsignedIntegerValue], text(row[2])});
    const auto matches = matchLivePrimitives(primitives, plan);
    NSDictionary *commit = expected[@"commit"];
    check(keys(commit) == indexKeys(matches), context + " commit keys");
    for (const auto &entry : matches) {
        NSArray *rows = commit[@(std::to_string(entry.first).c_str())];
        check(rows.count == entry.second.size(), context + " commit count");
        for (NSUInteger i = 0; i < rows.count; ++i) {
            check(text(rows[i][0]) == entry.second[i].renderable &&
                  [rows[i][1] unsignedIntegerValue] == entry.second[i].primitive, context + " commit row");
        }
    }
}

static void exerciseUvParity(NSDictionary *parity) {
    UvTransform transform{{[parity[@"scale"][0] doubleValue], [parity[@"scale"][1] doubleValue]},
        {[parity[@"offset"][0] doubleValue], [parity[@"offset"][1] doubleValue]}, [parity[@"rotation"] doubleValue]};
    const double u = [parity[@"input"][0] doubleValue], v = [parity[@"input"][1] doubleValue];
    check([parity[@"expected"][0] doubleValue] == -0.95 && [parity[@"expected"][1] doubleValue] == 0.275,
          "parity expectation");
    const auto uber = transform.matrix();
    check(uber.has_value(), "uber parity matrix");
    const auto custom = transform.customMatrix();
    checkVector(parity[@"uberMatrix"], *uber, 9, 0, "uber parity matrix");
    checkVector(parity[@"customMatrix"], custom, 9, 0, "custom parity matrix");
    const auto &m = *uber;
    check(std::abs(u * m[0] + v * m[1] + m[2] + 0.95) <= 1e-6, "uber parity U");
    check(std::abs(u * m[3] + v * m[4] + m[5] - 0.275) <= 1e-6, "uber parity V");
    check(std::abs(u * custom[0] + v * custom[3] + custom[6] + 0.95) <= 1e-6, "custom parity U");
    check(std::abs(u * custom[1] + v * custom[4] + custom[7] - 0.275) <= 1e-6, "custom parity V");
    for (float value : custom) check(value != 0.0f || !std::signbit(value), "custom parity negative zero");
}

static void writeUInt32(NSMutableData *data, uint64_t offset, uint32_t value) {
    const uint32_t little = CFSwapInt32HostToLittle(value);
    [data replaceBytesInRange:NSMakeRange(offset, 4) withBytes:&little];
}

static void exerciseGlb(NSDictionary *row) {
    const std::string context = text(row[@"name"]);
    const uint64_t size = [row[@"fileBytes"] unsignedLongLongValue];
    const uint64_t jsonLength = [row[@"jsonChunkLength"] unsignedLongLongValue];
    NSMutableData *data = [NSMutableData dataWithLength:size];
    writeUInt32(data, 0, 0x46546C67u);
    writeUInt32(data, 4, 2);
    writeUInt32(data, 8, [row[@"declaredLength"] unsignedIntValue]);
    writeUInt32(data, 12, static_cast<uint32_t>(jsonLength));
    writeUInt32(data, 16, 0x4E4F534Au);
    if (20 + jsonLength + 8 <= size) {
        writeUInt32(data, 20 + jsonLength, [row[@"binChunkLength"] unsignedIntValue]);
        writeUInt32(data, 24 + jsonLength, row[@"binChunkType"] ? [row[@"binChunkType"] unsignedIntValue] : 0x004E4942u);
    }
    const auto bin = locateGlbBin(data);
    if ([row[@"bin"] isKindOfClass:NSNull.class]) {
        check(!bin.has_value(), context + " expected no BIN");
    } else {
        check(bin.has_value(), context + " expected BIN");
        check(bin->offset == [row[@"bin"][0] unsignedIntegerValue] && bin->length == [row[@"bin"][1] unsignedIntegerValue],
              context + " BIN range");
    }
}

static void exerciseRuntime(NSDictionary *vector) {
    const std::string context = text(vector[@"name"]);
    const auto planned = planFor(vector);
    NSDictionary *eligibility = vector[@"eligibility"];
    for (NSString *key in eligibility) {
        id expected = eligibility[key];
        const NSUInteger index = key.integerValue;
        if ([expected isEqual:@YES]) {
            check(planned.plan.eligible.count(index) != 0, context + " eligibility " + key.UTF8String);
        } else {
            check(planned.plan.rejected.count(index) && planned.plan.rejected.at(index) == text(expected),
                  context + " rejection " + key.UTF8String);
        }
    }
    NSArray *materials = vector[@"gltf"][@"materials"];
    std::vector<std::unique_ptr<Writer>> writers;
    std::vector<RecordingWriter *> recordings;
    for (NSDictionary *row in vector[@"instances"]) {
        auto writer = std::make_unique<RecordingWriter>(row, materials[[row[@"index"] unsignedIntegerValue]][@"name"]);
        recordings.push_back(writer.get());
        writers.push_back(std::move(writer));
    }
    Runtime runtime(planned.descriptor, planned.labels, std::move(writers), planned.plan.eligible);
    checkWrites(vector[@"loadWrites"], recordings, context + " load");
    NSUInteger frameIndex = 0;
    for (NSDictionary *frame in vector[@"frames"]) {
        std::unordered_map<std::string, float> weights;
        NSDictionary *rawWeights = frame[@"weights"];
        for (NSString *key in rawWeights) weights[normalizeExpressionName(key)] = [rawWeights[key] floatValue];
        runtime.apply(weights);
        const std::string path = context + " frame " + std::to_string(frameIndex++);
        check(runtime.activeExpressionCount() == [frame[@"active"] unsignedIntegerValue], path + " active expression count");
        NSDictionary *resets = frame[@"resetToStagedMain"];
        for (NSString *id in resets) {
            const auto writer = std::find_if(recordings.begin(), recordings.end(),
                [&](const RecordingWriter *candidate) { return candidate->id == text(id); });
            check(writer != recordings.end(), path + " missing reset writer");
            const auto &writes = (*writer)->writes;
            const auto reset = std::find_if(writes.begin(), writes.end(),
                [](const RecordingWriter::Write &write) { return write.parameter == "baseColorUvMatrix"; });
            const auto &staged = planned.plan.eligible.at([resets[id] unsignedIntegerValue]).uniforms.at("baseColorUvMatrix");
            check(reset != writes.end() && reset->count == staged.size() &&
                  std::equal(staged.begin(), staged.end(), reset->values.begin()), path + " exact staged Main UV reset");
        }
        checkWrites(frame[@"writes"], recordings, path);
    }
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        check(argc == 2, "Expected fixture path");
        NSData *data = [NSData dataWithContentsOfFile:@(argv[1])];
        check(data != nil, "Could not read fixture");
        NSDictionary *fixture = [NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingMutableContainers error:nil];
        check([fixture isKindOfClass:NSDictionary.class], "Could not parse fixture");

        NSDictionary *constants = fixture[@"constants"];
        check([constants[@"textureBudgetBytes"] unsignedLongLongValue] == textureBudgetBytes, "texture budget");
        checkVector(constants[@"lightDirection"], lightDirection(), 3, 0, "light direction");
        checkVector(constants[@"lightColor"], lightColor, 3, 0, "light color");
        checkVector(constants[@"ambientSkyColor"], ambientSkyColor, 3, 0, "ambient sky");
        checkVector(constants[@"ambientGroundColor"], ambientGroundColor, 3, 0, "ambient ground");
        for (NSArray *row in fixture[@"textureSizes"]) {
            const uint32_t width = [row[0] unsignedIntValue], height = [row[1] unsignedIntValue];
            const uint32_t levels = [row[2] boolValue] ? mipLevels(width, height) : 1;
            check(levels == [row[3] unsignedIntValue], "texture levels");
            check(textureBytes(width, height, levels) == [row[4] unsignedLongLongValue], "texture bytes");
        }

        exerciseUvParity(fixture[@"uvParity"]);
        NSArray *glbCases = fixture[@"glbCases"];
        check(glbCases.count > 0, "GLB cases");
        for (NSDictionary *row in glbCases) exerciseGlb(row);
        check(!locateGlbBin([NSMutableData dataWithLength:8]).has_value(), "short GLB");

        check([[[NSString alloc] initWithData:decodeBase64("TWFu") encoding:NSUTF8StringEncoding] isEqual:@"Man"], "base64 Man");
        check([[[NSString alloc] initWithData:decodeBase64("TWE=") encoding:NSUTF8StringEncoding] isEqual:@"Ma"], "base64 Ma");
        check([[[NSString alloc] initWithData:decodeBase64("TQ==") encoding:NSUTF8StringEncoding] isEqual:@"M"], "base64 M");
        for (const char *invalid : {"", "TWF", "TW=u", "====", "TR==", "TWE\n", "T WE="}) {
            check(decodeBase64(invalid) == nil, std::string("base64 accepted ") + invalid);
        }

        NSArray *cases = fixture[@"cases"];
        check(cases.count > 0, "swap cases");
        for (NSDictionary *vector in cases) exerciseCase(vector);
        NSArray *runtimeCases = fixture[@"runtimeCases"];
        check(runtimeCases.count > 0, "runtime cases");
        for (NSDictionary *vector in runtimeCases) exerciseRuntime(vector);

        // A failed restore (false or throw) must keep replacements alive until the asset is destroyed.
        for (int failing : {2, -2}) {
            std::vector<std::string> events;
            const bool freed = rollbackCustomBindings(std::vector<int>{1, 2, 3}, [&events, failing](int binding) {
                events.push_back("restore " + std::to_string(binding));
                if (binding == -failing) throw std::runtime_error("restore failed");
                return binding != failing;
            }, [&events] { events.push_back("free"); });
            check(!freed, "rollback reported a failed restore as freed");
            check(events == std::vector<std::string>{"restore 3", "restore 2", "restore 1"},
                  "rollback must attempt every restore and free nothing after a failure");
        }
        std::vector<std::string> events;
        check(rollbackCustomBindings(std::vector<int>{1, 2}, [&events](int binding) {
            events.push_back("restore " + std::to_string(binding));
            return true;
        }, [&events] { events.push_back("free"); }), "rollback success");
        check(events == std::vector<std::string>{"restore 2", "restore 1", "free"}, "rollback frees after restoring");
    }
}
`;

it.skipIf(process.platform !== "darwin")("matches the shared custom MToon swap plan, GLB bounds, and mixed writer vectors", () => {
  const directory = mkdtempSync(join(tmpdir(), "native-ios-vrm-mtoon-swap-"));
  try {
    const source = join(directory, "main.mm");
    const executable = join(directory, "mtoon-swap");
    writeFileSync(source, swapHarness);
    execFileSync("xcrun", [
      "clang++", "-std=c++17", "-ObjC++", "-fobjc-arc", "-framework", "Foundation",
      "-I", resolve("ios/MobileLiveCasterBroadcastUpload"), source, "-o", executable,
    ], { timeout: 45_000 });
    execFileSync(executable, [
      resolve("android/app/src/test/resources/vrm/mtoon-custom-swap.json"),
    ], { timeout: 10_000 });
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}, 60_000);
