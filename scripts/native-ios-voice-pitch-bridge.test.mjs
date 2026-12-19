// R3 acceptance tests for the iOS voice pitch C bridge (SPEC section 6.1, N1-N13).
// Written before the implementation; do not edit after the criteria are locked.
// A failing N7 / N8 must be sent back with the measured values and conditions, never relaxed.
//
// The bridge (ios/MobileLiveCasterBroadcastUpload/MlcVoicePitchBridge.{h,cpp}) is compiled on the host with the flag macro on,
// linked against a test runner, and inspected with `nm`. The runner uses the bridge C API and, for comparison, the shared core.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const bridgeDir = join(repoRoot, "ios/MobileLiveCasterBroadcastUpload");
const bridgeHeader = join(bridgeDir, "MlcVoicePitchBridge.h");
const bridgeSource = join(bridgeDir, "MlcVoicePitchBridge.cpp");
const wrapperDir = join(repoRoot, "shared/cpp/voice-pitch");
const vendorRoot = join(repoRoot, "third_party/signalsmith");

const FLAG_MACRO = "MLC_VOICE_PITCH_SIGNALSMITH_ENABLED";
const MARKER_SYMBOL = "MlcVoicePitchBridgeBuildMarker";
const MARKER_TEXT = "mlc-voice-pitch-signalsmith-bridge";
const API_FUNCTIONS = [
  "MlcVoicePitchEngineCreate",
  "MlcVoicePitchEngineDestroy",
  "MlcVoicePitchEngineBlockFrames",
  "MlcVoicePitchEngineIntervalFrames",
  "MlcVoicePitchEngineInputLatencyFrames",
  "MlcVoicePitchEngineOutputLatencyFrames",
  "MlcVoicePitchEngineLatencyFrames",
  "MlcVoicePitchEngineSetSemitones",
  "MlcVoicePitchEngineSemitones",
  "MlcVoicePitchEngineReset",
  "MlcVoicePitchEngineProcessInterleaved",
  "MlcVoicePitchEngineNonFiniteResetCount"
];

const includeFlags = [
  "-I", wrapperDir,
  "-isystem", join(vendorRoot, "signalsmith-stretch/include"),
  "-isystem", join(vendorRoot, "signalsmith-linear/include"),
  "-isystem", join(vendorRoot, "signalsmith-stretch"),
  "-isystem", join(vendorRoot, "signalsmith-linear"),
];

const hostRunner = String.raw`
#include "MlcVoicePitchBridge.h"
#include "MlcVoicePitchShifter.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <iostream>
#include <limits>
#include <map>
#include <memory>
#include <new>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

using mlc::voice_pitch::Config;
using mlc::voice_pitch::SignalsmithPitchShifter;
using mlc::voice_pitch::Status;

// ---- global allocation counter (operator new / new[] and aligned variants) ----
static std::atomic<bool> g_countAllocations{false};
static std::atomic<std::uint64_t> g_allocationCount{0};

static inline void noteAllocation() {
    if (g_countAllocations.load(std::memory_order_relaxed)) {
        g_allocationCount.fetch_add(1, std::memory_order_relaxed);
    }
}

void* operator new(std::size_t size) {
    noteAllocation();
    void* pointer = std::malloc(size ? size : 1);
    if (pointer == nullptr) throw std::bad_alloc();
    return pointer;
}
void* operator new[](std::size_t size) {
    noteAllocation();
    void* pointer = std::malloc(size ? size : 1);
    if (pointer == nullptr) throw std::bad_alloc();
    return pointer;
}
void* operator new(std::size_t size, std::align_val_t alignment) {
    noteAllocation();
    void* pointer = nullptr;
    const std::size_t aligned = std::max<std::size_t>(static_cast<std::size_t>(alignment), sizeof(void*));
    if (posix_memalign(&pointer, aligned, size ? size : 1) != 0) throw std::bad_alloc();
    return pointer;
}
void* operator new[](std::size_t size, std::align_val_t alignment) {
    noteAllocation();
    void* pointer = nullptr;
    const std::size_t aligned = std::max<std::size_t>(static_cast<std::size_t>(alignment), sizeof(void*));
    if (posix_memalign(&pointer, aligned, size ? size : 1) != 0) throw std::bad_alloc();
    return pointer;
}
void operator delete(void* pointer) noexcept { std::free(pointer); }
void operator delete[](void* pointer) noexcept { std::free(pointer); }
void operator delete(void* pointer, std::size_t) noexcept { std::free(pointer); }
void operator delete[](void* pointer, std::size_t) noexcept { std::free(pointer); }
void operator delete(void* pointer, std::align_val_t) noexcept { std::free(pointer); }
void operator delete[](void* pointer, std::align_val_t) noexcept { std::free(pointer); }
void operator delete(void* pointer, std::size_t, std::align_val_t) noexcept { std::free(pointer); }
void operator delete[](void* pointer, std::size_t, std::align_val_t) noexcept { std::free(pointer); }

// ---- helpers ----
struct TestFailure : std::runtime_error {
    explicit TestFailure(const std::string& message) : std::runtime_error(message) {}
};

static void check(bool condition, const std::string& message) {
    if (!condition) throw TestFailure(message);
}

struct BridgeDestroyer {
    void operator()(MlcVoicePitchEngine* engine) const noexcept { MlcVoicePitchEngineDestroy(engine); }
};
using BridgePtr = std::unique_ptr<MlcVoicePitchEngine, BridgeDestroyer>;

struct CoreDestroyer {
    void operator()(SignalsmithPitchShifter* shifter) const noexcept { SignalsmithPitchShifter::destroy(shifter); }
};
using CorePtr = std::unique_ptr<SignalsmithPitchShifter, CoreDestroyer>;

static BridgePtr makeBridge(int sampleRate, int channelCount, int maximumBlockFrames) {
    BridgePtr engine(MlcVoicePitchEngineCreate(sampleRate, channelCount, maximumBlockFrames));
    std::ostringstream message;
    message << "bridge create failed for sampleRate=" << sampleRate << " channels=" << channelCount
            << " maximumBlockFrames=" << maximumBlockFrames;
    check(engine != nullptr, message.str());
    return engine;
}

static CorePtr makeCore(int sampleRate, int channelCount, int maximumBlockFrames) {
    CorePtr shifter(SignalsmithPitchShifter::create(Config{sampleRate, channelCount, maximumBlockFrames}));
    check(shifter != nullptr, "core create failed");
    return shifter;
}

static const double kPi = 3.14159265358979323846;

struct Lcg {
    std::uint32_t state;
    explicit Lcg(std::uint32_t seed) : state(seed) {}
    float next() {
        state = state * 1664525u + 1013904223u;
        return static_cast<float>((state >> 8) & 0xFFFFu) / 32768.0f - 1.0f;
    }
};

static std::vector<float> monoTone(double frequency, int sampleRate, int frames, double amplitude) {
    std::vector<float> samples(static_cast<std::size_t>(frames));
    for (int n = 0; n < frames; ++n) {
        samples[static_cast<std::size_t>(n)] =
            static_cast<float>(amplitude * std::sin(2.0 * kPi * frequency * n / sampleRate));
    }
    return samples;
}

static std::vector<float> interleave(const std::vector<float>& left, const std::vector<float>& right) {
    std::vector<float> out(left.size() * 2);
    for (std::size_t i = 0; i < left.size(); ++i) {
        out[i * 2] = left[i];
        out[i * 2 + 1] = right[i];
    }
    return out;
}

static std::vector<float> duplicateToStereo(const std::vector<float>& mono) {
    return interleave(mono, mono);
}

static std::vector<float> channelOf(const std::vector<float>& interleaved, int channels, int channel) {
    std::vector<float> out(interleaved.size() / static_cast<std::size_t>(channels));
    for (std::size_t i = 0; i < out.size(); ++i) out[i] = interleaved[i * static_cast<std::size_t>(channels) + static_cast<std::size_t>(channel)];
    return out;
}

static void bridgeChunked(MlcVoicePitchEngine* engine, std::vector<float>& interleaved, int channels, const std::vector<int>& pattern) {
    const int total = static_cast<int>(interleaved.size() / static_cast<std::size_t>(channels));
    int position = 0;
    std::size_t index = 0;
    while (position < total) {
        const int count = std::min(pattern[index % pattern.size()], total - position);
        ++index;
        const std::int32_t status = MlcVoicePitchEngineProcessInterleaved(
            engine, interleaved.data() + static_cast<std::size_t>(position) * static_cast<std::size_t>(channels), count);
        check(status == 0, "bridge process returned a failure status for a finite signal");
        position += count;
    }
}

static void coreChunked(SignalsmithPitchShifter& shifter, std::vector<float>& interleaved, int channels, const std::vector<int>& pattern) {
    const int total = static_cast<int>(interleaved.size() / static_cast<std::size_t>(channels));
    int position = 0;
    std::size_t index = 0;
    while (position < total) {
        const int count = std::min(pattern[index % pattern.size()], total - position);
        ++index;
        const Status status = shifter.processInterleaved(
            interleaved.data() + static_cast<std::size_t>(position) * static_cast<std::size_t>(channels), count);
        check(status == Status::ok, "core process returned a failure status for a finite signal");
        position += count;
    }
}

static double rms(const std::vector<float>& samples, std::size_t begin, std::size_t end) {
    double sum = 0.0;
    for (std::size_t i = begin; i < end; ++i) sum += static_cast<double>(samples[i]) * samples[i];
    return end > begin ? std::sqrt(sum / static_cast<double>(end - begin)) : 0.0;
}

// ---- N4 ----
static void testCreateAndNullHandles() {
    struct Case { std::int32_t sampleRate; std::int32_t channelCount; std::int32_t maximumBlockFrames; };
    const Case rejected[] = {
        {0, 1, 1024}, {7999, 1, 1024}, {96001, 1, 1024},
        {48000, 0, 1024}, {48000, 3, 1024},
        {48000, 1, 0}, {48000, 1, 16385},
    };
    for (const Case& c : rejected) {
        MlcVoicePitchEngine* engine = MlcVoicePitchEngineCreate(c.sampleRate, c.channelCount, c.maximumBlockFrames);
        const bool wasNull = engine == nullptr;
        MlcVoicePitchEngineDestroy(engine);
        std::ostringstream message;
        message << "create accepted sampleRate=" << c.sampleRate << " channels=" << c.channelCount
                << " maximumBlockFrames=" << c.maximumBlockFrames;
        check(wasNull, message.str());
    }
    const Case accepted[] = {{8000, 1, 1}, {96000, 2, 16384}, {44100, 2, 4410}};
    for (const Case& c : accepted) makeBridge(c.sampleRate, c.channelCount, c.maximumBlockFrames);

    // Every function tolerates a NULL handle exactly as the contract says.
    MlcVoicePitchEngine* none = nullptr;
    MlcVoicePitchEngineDestroy(none);
    MlcVoicePitchEngineReset(none);
    MlcVoicePitchEngineSetSemitones(none, 5.0f);
    check(MlcVoicePitchEngineBlockFrames(none) == 0, "BlockFrames(NULL) must be 0");
    check(MlcVoicePitchEngineIntervalFrames(none) == 0, "IntervalFrames(NULL) must be 0");
    check(MlcVoicePitchEngineInputLatencyFrames(none) == 0, "InputLatencyFrames(NULL) must be 0");
    check(MlcVoicePitchEngineOutputLatencyFrames(none) == 0, "OutputLatencyFrames(NULL) must be 0");
    check(MlcVoicePitchEngineLatencyFrames(none) == 0, "LatencyFrames(NULL) must be 0");
    check(MlcVoicePitchEngineSemitones(none) == 0.0f, "Semitones(NULL) must be 0.0f");
    check(MlcVoicePitchEngineNonFiniteResetCount(none) == 0, "NonFiniteResetCount(NULL) must be 0");
    float buffer[8] = {0.1f, 0.2f, 0.3f, 0.4f, 0.5f, 0.6f, 0.7f, 0.8f};
    float reference[8];
    std::memcpy(reference, buffer, sizeof(buffer));
    check(MlcVoicePitchEngineProcessInterleaved(none, buffer, 4) == -1, "Process(NULL engine) must return -1");
    check(MlcVoicePitchEngineProcessInterleaved(none, nullptr, 0) == -1, "Process(NULL engine, NULL buffer) must return -1");
    check(std::memcmp(buffer, reference, sizeof(buffer)) == 0, "Process(NULL engine) touched the buffer");
}

// ---- N5 ----
static void testReportedLatency() {
    for (int sampleRate : {44100, 48000}) {
        for (int channels : {1, 2}) {
            auto bridge = makeBridge(sampleRate, channels, sampleRate / 10);
            auto core = makeCore(sampleRate, channels, sampleRate / 10);
            std::ostringstream tag;
            tag << " (sampleRate=" << sampleRate << " channels=" << channels << ")";
            const int latency = MlcVoicePitchEngineLatencyFrames(bridge.get());
            check(latency == MlcVoicePitchEngineInputLatencyFrames(bridge.get()) + MlcVoicePitchEngineOutputLatencyFrames(bridge.get()),
                  "latencyFrames must equal input plus output latency" + tag.str());
            const int expectedBlock = sampleRate == 44100 ? 2052 : 2112;
            const int expectedInterval = sampleRate == 44100 ? 513 : 528;
            std::ostringstream geometry;
            geometry << "blockFrames " << MlcVoicePitchEngineBlockFrames(bridge.get()) << " intervalFrames "
                     << MlcVoicePitchEngineIntervalFrames(bridge.get()) << " expected " << expectedBlock << "/" << expectedInterval << tag.str();
            check(MlcVoicePitchEngineBlockFrames(bridge.get()) == expectedBlock &&
                      MlcVoicePitchEngineIntervalFrames(bridge.get()) == expectedInterval,
                  geometry.str());
            std::ostringstream window;
            window << "latency " << latency << " outside 35-50 ms" << tag.str();
            check(latency >= 0.035 * sampleRate && latency <= 0.050 * sampleRate, window.str());

            check(MlcVoicePitchEngineBlockFrames(bridge.get()) == core->blockFrames(), "BlockFrames differs from the core" + tag.str());
            check(MlcVoicePitchEngineIntervalFrames(bridge.get()) == core->intervalFrames(), "IntervalFrames differs from the core" + tag.str());
            check(MlcVoicePitchEngineInputLatencyFrames(bridge.get()) == core->inputLatencyFrames(), "InputLatencyFrames differs from the core" + tag.str());
            check(MlcVoicePitchEngineOutputLatencyFrames(bridge.get()) == core->outputLatencyFrames(), "OutputLatencyFrames differs from the core" + tag.str());
            check(latency == core->latencyFrames(), "LatencyFrames differs from the core" + tag.str());
        }
    }
}

// ---- N6 ----
static void testBitIdenticalToCore() {
    const int sampleRate = 44100, channels = 2, frames = 2 * sampleRate;
    std::vector<float> left(static_cast<std::size_t>(frames)), right(static_cast<std::size_t>(frames));
    Lcg noise(2024u);
    for (int n = 0; n < frames; ++n) {
        left[static_cast<std::size_t>(n)] = static_cast<float>(0.2 * std::sin(2.0 * kPi * 311.0 * n / sampleRate) +
                                                                  0.2 * std::sin(2.0 * kPi * 2300.0 * n / sampleRate));
        right[static_cast<std::size_t>(n)] = static_cast<float>(0.25 * std::sin(2.0 * kPi * 523.0 * n / sampleRate)) + 0.02f * noise.next();
    }
    std::vector<float> viaBridge = interleave(left, right);
    std::vector<float> viaCore = viaBridge;
    auto bridge = makeBridge(sampleRate, channels, sampleRate / 10);
    auto core = makeCore(sampleRate, channels, sampleRate / 10);
    MlcVoicePitchEngineSetSemitones(bridge.get(), 5.0f);
    core->setSemitones(5.0f);
    check(MlcVoicePitchEngineSemitones(bridge.get()) == core->semitones(), "semitones differ between bridge and core");
    const std::vector<int> pattern = {1, 3, 7, 511, 2, 1003, 5, 2047, 9};
    bridgeChunked(bridge.get(), viaBridge, channels, pattern);
    coreChunked(*core, viaCore, channels, pattern);
    check(viaBridge.size() == viaCore.size(), "output length differs");
    check(std::memcmp(viaBridge.data(), viaCore.data(), viaBridge.size() * sizeof(float)) == 0,
          "bridge output differs from the shared core output");
}

// ---- N7 ----
static double estimateFrequency(const float* x, int n, int sampleRate) {
    const int minLag = std::max(2, sampleRate / 2000);
    const int maxLag = std::min(n / 2, sampleRate / 40);
    std::vector<double> prefix(static_cast<std::size_t>(n) + 1, 0.0);
    for (int i = 0; i < n; ++i) prefix[static_cast<std::size_t>(i) + 1] = prefix[static_cast<std::size_t>(i)] + static_cast<double>(x[i]) * x[i];
    std::vector<double> r(static_cast<std::size_t>(maxLag) + 2, 0.0);
    for (int lag = 1; lag <= maxLag + 1; ++lag) {
        double cross = 0.0;
        const int count = n - lag;
        for (int i = 0; i < count; ++i) cross += static_cast<double>(x[i]) * x[i + lag];
        const double headEnergy = prefix[static_cast<std::size_t>(count)];
        const double tailEnergy = prefix[static_cast<std::size_t>(n)] - prefix[static_cast<std::size_t>(lag)];
        const double denominator = std::sqrt(headEnergy * tailEnergy);
        r[static_cast<std::size_t>(lag)] = denominator > 0.0 ? cross / denominator : 0.0;
    }
    int firstNegative = -1;
    for (int lag = minLag; lag <= maxLag; ++lag) {
        if (r[static_cast<std::size_t>(lag)] < 0.0) { firstNegative = lag; break; }
    }
    if (firstNegative < 0) throw TestFailure("no periodicity found (autocorrelation never turns negative)");
    double best = -2.0;
    for (int lag = firstNegative; lag <= maxLag; ++lag) best = std::max(best, r[static_cast<std::size_t>(lag)]);
    for (int lag = firstNegative + 1; lag < maxLag; ++lag) {
        const double v = r[static_cast<std::size_t>(lag)];
        if (v >= 0.9 * best && v >= r[static_cast<std::size_t>(lag) - 1] && v >= r[static_cast<std::size_t>(lag) + 1]) {
            const double a = r[static_cast<std::size_t>(lag) - 1];
            const double c = r[static_cast<std::size_t>(lag) + 1];
            const double curvature = a - 2.0 * v + c;
            const double delta = curvature != 0.0 ? 0.5 * (a - c) / curvature : 0.0;
            return sampleRate / (lag + delta);
        }
    }
    throw TestFailure("no autocorrelation peak found");
}

static void testPitchAccuracy() {
    const int semitoneSet[] = {-12, -7, -4, -2, 2, 4, 7, 12};
    const double inputSet[] = {110.0, 220.0, 440.0};
    for (int sampleRate : {44100, 48000}) {
        double worst = 0.0;
        std::ostringstream report;
        for (int semitones : semitoneSet) {
            for (double inputHz : inputSet) {
                auto bridge = makeBridge(sampleRate, 1, sampleRate / 10);
                MlcVoicePitchEngineSetSemitones(bridge.get(), static_cast<float>(semitones));
                const int latency = MlcVoicePitchEngineLatencyFrames(bridge.get());
                const int total = latency + 2 * sampleRate;
                std::vector<float> signal = monoTone(inputHz, sampleRate, total, 0.1);
                bridgeChunked(bridge.get(), signal, 1, {sampleRate / 100});
                const int start = latency + sampleRate / 2;
                check(start + sampleRate <= total, "analysis window exceeds the buffer");
                const double level = rms(signal, static_cast<std::size_t>(start), static_cast<std::size_t>(start + sampleRate));
                check(level >= 0.1 * 0.7071 * 0.25, "output is (nearly) silent");
                const double measured = estimateFrequency(signal.data() + start, sampleRate, sampleRate);
                const double expected = inputHz * std::pow(2.0, semitones / 12.0);
                const double cents = 1200.0 * std::log2(measured / expected);
                report << "[" << semitones << " st, " << inputHz << " Hz -> " << measured << " Hz, " << cents << " cents] ";
                worst = std::max(worst, std::fabs(cents));
            }
        }
        std::ostringstream message;
        message << "sampleRate " << sampleRate << " worst pitch error " << worst << " cents exceeds 50 cents. " << report.str();
        check(worst <= 50.0, message.str());
        std::cerr << "sampleRate " << sampleRate << " worst pitch error " << worst << " cents\n";
    }
}

// ---- N8 ----
static void testOnsetLatency() {
    const int sampleRate = 48000, channels = 1;
    auto bridge = makeBridge(sampleRate, channels, sampleRate / 10);
    MlcVoicePitchEngineSetSemitones(bridge.get(), 2.0f);
    const int latency = MlcVoicePitchEngineLatencyFrames(bridge.get());
    const int t0 = sampleRate / 2;
    const int burst = sampleRate / 10;
    const int total = t0 + burst + sampleRate;
    std::vector<float> mono(static_cast<std::size_t>(total), 0.0f);
    for (int n = 0; n < burst; ++n) {
        const double hann = 0.5 * (1.0 - std::cos(2.0 * kPi * n / (burst - 1)));
        mono[static_cast<std::size_t>(t0 + n)] = static_cast<float>(0.5 * hann * std::sin(2.0 * kPi * 440.0 * n / sampleRate));
    }
    std::vector<float> output = mono;
    bridgeChunked(bridge.get(), output, channels, {441});
    double inEnergy = 0.0, inMoment = 0.0, outEnergy = 0.0, outMoment = 0.0;
    for (int n = 0; n < total; ++n) {
        const double a = mono[static_cast<std::size_t>(n)];
        const double b = output[static_cast<std::size_t>(n)];
        inEnergy += a * a; inMoment += n * a * a;
        outEnergy += b * b; outMoment += n * b * b;
    }
    check(inEnergy > 0.0 && outEnergy > 0.1 * inEnergy, "output burst energy is missing");
    const double delay = outMoment / outEnergy - inMoment / inEnergy;
    std::ostringstream message;
    message << "onset delay " << delay << " frames differs from reported latency " << latency
            << " by more than " << 0.005 * sampleRate << " frames (sampleRate=" << sampleRate << ")";
    check(std::fabs(delay - latency) <= 0.005 * sampleRate, message.str());
    std::cerr << "onset delay " << delay << " vs latency " << latency << " (sr " << sampleRate << ")\n";
}

// ---- N9 ----
static void testNoAllocationInSteadyState() {
    const int sampleRate = 44100, channels = 2, maximumBlockFrames = 4410;
    auto bridge = makeBridge(sampleRate, channels, maximumBlockFrames);
    std::vector<float> buffer(static_cast<std::size_t>(3 * maximumBlockFrames) * channels);
    Lcg noise(12345u);
    for (std::size_t i = 0; i < buffer.size(); ++i) {
        buffer[i] = 0.2f * std::sin(static_cast<float>(i) * 0.05f) + 0.02f * noise.next();
    }
    MlcVoicePitchEngineSetSemitones(bridge.get(), 3.0f);
    check(MlcVoicePitchEngineProcessInterleaved(bridge.get(), buffer.data(), 441) == 0, "first process failed");

    const int chunkSizes[] = {1, 7, 480, 1024, maximumBlockFrames, 3 * maximumBlockFrames};
    const float semitoneValues[] = {0.0f, 5.0f, -7.0f, 12.0f, 30.0f, -30.0f,
                                    std::numeric_limits<float>::quiet_NaN(),
                                    std::numeric_limits<float>::infinity()};
    int calls = 0;
    g_allocationCount.store(0);
    g_countAllocations.store(true);
    for (int round = 0; round < 90; ++round) {
        for (int count : chunkSizes) {
            MlcVoicePitchEngineProcessInterleaved(bridge.get(), buffer.data(), count);
            ++calls;
        }
        MlcVoicePitchEngineReset(bridge.get());
        ++calls;
        MlcVoicePitchEngineSetSemitones(bridge.get(), semitoneValues[round % 8]);
        ++calls;
    }
    g_countAllocations.store(false);
    const std::uint64_t allocations = g_allocationCount.load();
    check(calls >= 500, "the allocation probe must exercise at least 500 calls");
    std::ostringstream message;
    message << "steady-state bridge process/reset/setSemitones performed " << allocations << " heap allocations";
    check(allocations == 0, message.str());
}

// ---- N10 ----
static void checkFiniteOrZeroed(MlcVoicePitchEngine* engine, std::vector<float>& interleaved, int channels, const char* label) {
    const int total = static_cast<int>(interleaved.size() / static_cast<std::size_t>(channels));
    const int chunk = 480;
    std::uint64_t expectedResets = MlcVoicePitchEngineNonFiniteResetCount(engine);
    for (int position = 0; position < total; position += chunk) {
        const int count = std::min(chunk, total - position);
        float* data = interleaved.data() + static_cast<std::size_t>(position) * static_cast<std::size_t>(channels);
        const std::int32_t status = MlcVoicePitchEngineProcessInterleaved(engine, data, count);
        check(status == 0 || status == -2, std::string(label) + ": unexpected status for finite-or-sanitizable input");
        const std::size_t samples = static_cast<std::size_t>(count) * static_cast<std::size_t>(channels);
        for (std::size_t i = 0; i < samples; ++i) {
            check(std::isfinite(data[i]), std::string(label) + ": non-finite output sample");
            if (status == -2) check(data[i] == 0.0f, std::string(label) + ": status -2 must zero the whole chunk");
        }
        if (status == -2) ++expectedResets;
        check(MlcVoicePitchEngineNonFiniteResetCount(engine) == expectedResets,
              std::string(label) + ": NonFiniteResetCount must grow by exactly one per status -2");
    }
}

static void testNonFiniteInput() {
    const int sampleRate = 48000, channels = 1, frames = sampleRate * 2;
    {
        auto bridge = makeBridge(sampleRate, channels, 4800);
        MlcVoicePitchEngineSetSemitones(bridge.get(), 7.0f);
        std::vector<float> signal = monoTone(220.0, sampleRate, frames, 0.5);
        for (int n = 0; n < frames; ++n) {
            if (n % 97 == 0) signal[static_cast<std::size_t>(n)] = std::numeric_limits<float>::quiet_NaN();
            else if (n % 211 == 0) signal[static_cast<std::size_t>(n)] = std::numeric_limits<float>::infinity();
            else if (n % 331 == 0) signal[static_cast<std::size_t>(n)] = -std::numeric_limits<float>::infinity();
        }
        checkFiniteOrZeroed(bridge.get(), signal, channels, "nan-inf input");
    }
    for (float semitones : {7.0f, -5.0f, 12.0f}) {
        auto bridge = makeBridge(sampleRate, channels, 4800);
        MlcVoicePitchEngineSetSemitones(bridge.get(), semitones);
        std::vector<float> signal(static_cast<std::size_t>(frames));
        for (int n = 0; n < frames; ++n) {
            const float square = (n / 100) % 2 == 0 ? 1.0f : -1.0f;
            const float sine = static_cast<float>(std::sin(2.0 * kPi * 440.0 * n / sampleRate));
            signal[static_cast<std::size_t>(n)] = (n / sampleRate) % 2 == 0 ? square : sine;
        }
        checkFiniteOrZeroed(bridge.get(), signal, channels, "full-scale input");
    }
}

// ---- N11 ----
static void testInvalidProcessArguments() {
    auto bridge = makeBridge(48000, 2, 4800);
    check(MlcVoicePitchEngineProcessInterleaved(bridge.get(), nullptr, 100) == -1, "NULL buffer must return -1");
    float guard[16];
    for (int i = 0; i < 16; ++i) guard[i] = 0.25f + static_cast<float>(i);
    float reference[16];
    std::memcpy(reference, guard, sizeof(guard));
    check(MlcVoicePitchEngineProcessInterleaved(bridge.get(), guard, -1) == -1, "negative frameCount must return -1");
    check(std::memcmp(guard, reference, sizeof(guard)) == 0, "an invalid call touched the buffer");
    check(MlcVoicePitchEngineProcessInterleaved(bridge.get(), guard, 0) == 0, "frameCount 0 must return 0");
    check(std::memcmp(guard, reference, sizeof(guard)) == 0, "frameCount 0 touched the buffer");
}

// ---- N12 ----
static void testSemitoneClamp() {
    auto bridge = makeBridge(48000, 1, 4800);
    MlcVoicePitchEngineSetSemitones(bridge.get(), 30.0f);
    check(MlcVoicePitchEngineSemitones(bridge.get()) == 12.0f, "SetSemitones(30) must clamp to 12");
    MlcVoicePitchEngineSetSemitones(bridge.get(), -30.0f);
    check(MlcVoicePitchEngineSemitones(bridge.get()) == -12.0f, "SetSemitones(-30) must clamp to -12");
    MlcVoicePitchEngineSetSemitones(bridge.get(), 5.5f);
    check(MlcVoicePitchEngineSemitones(bridge.get()) == 5.5f, "in-range semitones must be kept");
    MlcVoicePitchEngineSetSemitones(bridge.get(), std::numeric_limits<float>::quiet_NaN());
    check(MlcVoicePitchEngineSemitones(bridge.get()) == 0.0f, "NaN must resolve to 0");
    MlcVoicePitchEngineSetSemitones(bridge.get(), 7.0f);
    MlcVoicePitchEngineSetSemitones(bridge.get(), std::numeric_limits<float>::infinity());
    check(MlcVoicePitchEngineSemitones(bridge.get()) == 0.0f, "+Inf must resolve to 0");
    MlcVoicePitchEngineSetSemitones(bridge.get(), 7.0f);
    MlcVoicePitchEngineSetSemitones(bridge.get(), -std::numeric_limits<float>::infinity());
    check(MlcVoicePitchEngineSemitones(bridge.get()) == 0.0f, "-Inf must resolve to 0");
}

int main(int argc, char** argv) {
    const std::map<std::string, std::function<void()>> tests = {
        {"create-and-null-handles", testCreateAndNullHandles},
        {"reported-latency", testReportedLatency},
        {"bit-identical-to-core", testBitIdenticalToCore},
        {"pitch-accuracy", testPitchAccuracy},
        {"onset-latency", testOnsetLatency},
        {"no-allocation", testNoAllocationInSteadyState},
        {"non-finite-input", testNonFiniteInput},
        {"invalid-process-arguments", testInvalidProcessArguments},
        {"semitone-clamp", testSemitoneClamp},
    };
    if (argc != 2) {
        std::cerr << "usage: runner <test-name>\n";
        return 2;
    }
    const auto found = tests.find(argv[1]);
    if (found == tests.end()) {
        std::cerr << "unknown test: " << argv[1] << "\n";
        return 2;
    }
    try {
        found->second();
        std::cout << "PASS " << argv[1] << "\n";
        return 0;
    } catch (const std::exception& error) {
        g_countAllocations.store(false);
        std::cerr << "FAIL " << argv[1] << ": " << error.what() << "\n";
        return 1;
    }
}
`;

let fixtureDirectory;
let flagOnObject;
let flagOffObject;
let runnerBinary;

function fixture() {
  if (fixtureDirectory === undefined) fixtureDirectory = mkdtempSync(join(tmpdir(), "ios-voice-pitch-bridge-test-"));
  return fixtureDirectory;
}

afterAll(() => {
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true });
});

function compile(compiler, args, label) {
  try {
    execFileSync(compiler, args, { cwd: fixture(), stdio: "pipe", timeout: 280_000 });
  } catch (error) {
    const stderr = error.stderr ? error.stderr.toString() : String(error.message);
    throw new Error(`${label} failed to build with ${compiler}:\n${stderr.slice(-4_000)}`);
  }
}

function requireBridgeFiles() {
  expect(existsSync(bridgeHeader), "ios/MobileLiveCasterBroadcastUpload/MlcVoicePitchBridge.h must exist").toBe(true);
  expect(existsSync(bridgeSource), "ios/MobileLiveCasterBroadcastUpload/MlcVoicePitchBridge.cpp must exist").toBe(true);
}

// Flag-on object: macro on, the same include paths the Xcode extension target uses (shared core + vendored headers).
function buildFlagOnObject() {
  if (flagOnObject === undefined) {
    requireBridgeFiles();
    const object = join(fixture(), "bridge-on.o");
    compile(
      process.env.CXX || "c++",
      ["-std=c++17", "-O2", `-D${FLAG_MACRO}=1`, ...includeFlags, "-c", bridgeSource, "-o", object],
      "flag-on bridge object"
    );
    flagOnObject = object;
  }
  return flagOnObject;
}

// Flag-off object: no macro and no include paths at all.
function buildFlagOffObject() {
  if (flagOffObject === undefined) {
    requireBridgeFiles();
    const object = join(fixture(), "bridge-off.o");
    compile(process.env.CXX || "c++", ["-std=c++17", "-O2", "-c", bridgeSource, "-o", object], "flag-off bridge object");
    flagOffObject = object;
  }
  return flagOffObject;
}

function buildRunner() {
  if (runnerBinary === undefined) {
    const object = buildFlagOnObject();
    const runner = join(fixture(), "bridge-runner.cpp");
    const binary = join(fixture(), "bridge-runner");
    writeFileSync(runner, hostRunner);
    compile(
      process.env.CXX || "c++",
      ["-std=c++17", "-O2", `-D${FLAG_MACRO}=1`, ...includeFlags, "-I", bridgeDir, runner, object, "-o", binary],
      "bridge runner"
    );
    runnerBinary = binary;
  }
  return runnerBinary;
}

function runCase(testName) {
  const binary = buildRunner();
  try {
    execFileSync(binary, [testName], { cwd: repoRoot, stdio: "pipe", timeout: 120_000 });
  } catch (error) {
    const stderr = error.stderr ? error.stderr.toString() : "";
    const stdout = error.stdout ? error.stdout.toString() : "";
    throw new Error(`bridge case ${testName} failed (status ${error.status}):\n${stderr}${stdout}`);
  }
}

const normalizeSymbol = (name) => (process.platform === "darwin" ? name.replace(/^_/, "") : name);

function symbolNames(object, mode) {
  const args = mode === "defined" ? (process.platform === "darwin" ? ["-g", "-U"] : ["-g", "--defined-only"]) : ["-u"];
  const output = execFileSync(process.env.NM || "nm", [...args, object], { encoding: "utf8", timeout: 60_000 });
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.endsWith(":"))
    .map((line) => normalizeSymbol(line.split(/\s+/).pop()));
}

const stripCppComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

describe("ios voice pitch bridge", () => {
  it("bridge header is plain C and self-contained", () => {
    requireBridgeFiles();
    const header = readFileSync(bridgeHeader, "utf8");

    const includes = header.split("\n").map((line) => line.trim()).filter((line) => /^#\s*include\b/.test(line));
    expect(includes, "the header may include only <stdint.h>").toEqual(["#include <stdint.h>"]);
    expect(header.includes("#import"), "no Objective-C #import").toBe(false);
    expect(header.includes("@"), "no Objective-C syntax").toBe(false);
    expect(header.includes(FLAG_MACRO), "declarations must not be guarded by the flag").toBe(false);
    expect(/shared\/|third_party/.test(header), "no reference to shared or vendored code").toBe(false);
    for (const name of API_FUNCTIONS) {
      expect(header, `${name} must be declared`).toContain(name);
    }
    expect(header).toContain("MlcVoicePitchEngine");

    const probe = join(fixture(), "header-probe.c");
    writeFileSync(probe, `#include "${bridgeHeader}"\n#include "${bridgeHeader}"\nint main(void) { return 0; }\n`);
    compile(process.env.CC || "cc", ["-std=c11", "-Wall", "-Werror", "-fsyntax-only", probe], "plain C header probe");
  });

  it("flag-off translation unit defines no symbols and needs no include paths", () => {
    const object = buildFlagOffObject();
    expect(symbolNames(object, "defined"), "a flag-off object must define no external symbols").toEqual([]);
    const bytes = readFileSync(object);
    expect(bytes.includes(Buffer.from(MARKER_TEXT)), "flag-off object must not carry the marker").toBe(false);
    expect(bytes.includes(Buffer.from("MlcVoicePitchEngine")), "flag-off object must not carry bridge symbol names").toBe(false);
  }, 60_000);

  it("flag-on object exports exactly the bridge api without objective-c or accelerate imports", () => {
    const object = buildFlagOnObject();
    const defined = symbolNames(object, "defined").filter((name) => name.startsWith("MlcVoicePitch"));
    expect([...defined].sort()).toEqual([...API_FUNCTIONS, MARKER_SYMBOL].sort());

    const undefinedSymbols = symbolNames(object, "undefined");
    for (const forbidden of ["objc_", "vDSP_", "cblas_", "os_log", "NSLog", "pthread_mutex", "os_unfair_lock"]) {
      expect(
        undefinedSymbols.filter((name) => name.includes(forbidden)),
        `the object must not import ${forbidden}*`
      ).toEqual([]);
    }
    expect(readFileSync(object).includes(Buffer.from(MARKER_TEXT)), "the build marker text must be present").toBe(true);
  }, 60_000);

  it("create rejects out-of-range configuration and null handles are harmless", () => {
    runCase("create-and-null-handles");
  }, 300_000);

  it("reported latency matches the shared core inside the 35 to 50 ms window", () => {
    runCase("reported-latency");
  }, 300_000);

  it("bridge output is bit-identical to the shared core", () => {
    runCase("bit-identical-to-core");
  }, 300_000);

  it("pitch error stays within 50 cents across 24 tone conditions at 44.1 and 48 kHz", () => {
    runCase("pitch-accuracy");
  }, 300_000);

  it("output onset trails input by the reported latency within 5 ms", () => {
    runCase("onset-latency");
  }, 300_000);

  it("steady-state process, reset, and semitone updates allocate nothing through the bridge", () => {
    runCase("no-allocation");
  }, 300_000);

  it("non-finite input yields finite output or a zeroed block with status minus two", () => {
    runCase("non-finite-input");
  }, 300_000);

  it("invalid process arguments return minus one", () => {
    runCase("invalid-process-arguments");
  }, 300_000);

  it("semitones clamp to twelve and non-finite values resolve to zero", () => {
    runCase("semitone-clamp");
  }, 300_000);

  it("bridge sources contain no locks, logging, allocation, objective-c, or optional fft backends", () => {
    requireBridgeFiles();
    const forbidden = [
      /mutex/,
      /lock_guard/,
      /dispatch_/,
      /NSLog/,
      /os_log/,
      /printf/,
      /\bnew\s/,
      /\bdelete\s/,
      /malloc/,
      /SIGNALSMITH_USE_/,
      /Accelerate/,
      /vDSP/
    ];
    for (const path of [bridgeHeader, bridgeSource]) {
      const source = stripCppComments(readFileSync(path, "utf8"));
      for (const pattern of forbidden) {
        expect(pattern.test(source), `${path} must not contain ${pattern}`).toBe(false);
      }
    }

    // The shared core is pulled in exactly once, and only inside the flag guard.
    const source = stripCppComments(readFileSync(bridgeSource, "utf8"));
    const includeLines = source.split("\n").filter((line) => line.trim() === '#include "MlcVoicePitchShifter.cpp"');
    expect(includeLines.length, 'exactly one #include "MlcVoicePitchShifter.cpp"').toBe(1);
    const conditions = [];
    let guarded = false;
    for (const line of source.split("\n")) {
      const trimmed = line.trim();
      if (/^#\s*if(?:def|ndef)?\b/.test(trimmed)) conditions.push(trimmed);
      else if (/^#\s*endif\b/.test(trimmed)) conditions.pop();
      else if (trimmed === '#include "MlcVoicePitchShifter.cpp"') {
        guarded = conditions.some((condition) => /^#\s*if\s+MLC_VOICE_PITCH_SIGNALSMITH_ENABLED\s*$/.test(condition));
      }
    }
    expect(guarded, "the core include must sit inside #if MLC_VOICE_PITCH_SIGNALSMITH_ENABLED").toBe(true);
  });
});
