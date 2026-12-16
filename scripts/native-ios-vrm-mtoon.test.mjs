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

static void checkVector(NSArray *expected, const Color &actual, NSUInteger count,
                        NSUInteger offset, const std::string &context) {
    check(expected.count == count + offset, context + " vector length");
    for (NSUInteger i = 0; i < count; ++i) {
        const double target = [expected[i + offset] doubleValue];
        check(std::abs(target - actual[i]) <= 1e-6, context + " component " +
              std::to_string(i) + ": expected " + std::to_string(target) +
              ", got " + std::to_string(actual[i]));
    }
}

class RecordingWriter : public Writer {
public:
    struct Write {
        std::string parameter;
        Color values;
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
    checkWrites(fixture[@"loadWrites"], recordings, context + " load");
    NSUInteger i = 0;
    for (NSDictionary *frame in fixture[@"frames"]) {
        std::unordered_map<std::string, float> weights;
        NSDictionary *rawWeights = frame[@"weights"];
        for (NSString *key in rawWeights) weights[normalizeExpressionName(key)] = [rawWeights[key] floatValue];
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
