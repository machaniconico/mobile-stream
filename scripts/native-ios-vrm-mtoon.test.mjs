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
