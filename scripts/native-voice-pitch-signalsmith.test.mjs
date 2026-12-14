// R3 acceptance tests for the Signalsmith voice pitch core (SPEC section 6.1, C1-C15).
// Written before the implementation; do not edit after the criteria are locked.
// A failing C4 / C5 / C7 must be sent back with the measured values, never relaxed.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const wrapperDir = join(repoRoot, "shared/cpp/voice-pitch");
const wrapperSource = join(wrapperDir, "MlcVoicePitchShifter.cpp");
const wrapperHeader = join(wrapperDir, "MlcVoicePitchShifter.hpp");
const jniSource = join(repoRoot, "android/app/src/main/cpp/VoicePitchJni.cpp");
const vendorRoot = join(repoRoot, "third_party/signalsmith");
const manifestPath = join(vendorRoot, "VENDORED.json");
const cmakePath = join(repoRoot, "android/app/src/main/cpp/CMakeLists.txt");
const gradlePath = join(repoRoot, "android/app/build.gradle");
const proguardPath = join(repoRoot, "android/app/proguard-rules.pro");

const includeFlags = [
  "-I", wrapperDir,
  "-isystem", join(vendorRoot, "signalsmith-stretch/include"),
  "-isystem", join(vendorRoot, "signalsmith-linear/include"),
  "-isystem", join(vendorRoot, "signalsmith-stretch"),
  "-isystem", join(vendorRoot, "signalsmith-linear"),
];

const hostRunner = String.raw`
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

struct Destroyer {
    void operator()(SignalsmithPitchShifter* shifter) const noexcept {
        SignalsmithPitchShifter::destroy(shifter);
    }
};
using ShifterPtr = std::unique_ptr<SignalsmithPitchShifter, Destroyer>;

static ShifterPtr makeShifter(int sampleRate, int channelCount, int maximumBlockFrames) {
    ShifterPtr shifter(SignalsmithPitchShifter::create(Config{sampleRate, channelCount, maximumBlockFrames}));
    std::ostringstream message;
    message << "create failed for sampleRate=" << sampleRate << " channels=" << channelCount
            << " maximumBlockFrames=" << maximumBlockFrames;
    check(shifter != nullptr, message.str());
    return shifter;
}

static const double kPi = 3.14159265358979323846;

// Deterministic noise in [-1, 1).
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

static void processChunked(SignalsmithPitchShifter& shifter, std::vector<float>& interleaved,
                           int channels, const std::vector<int>& pattern) {
    const int total = static_cast<int>(interleaved.size() / static_cast<std::size_t>(channels));
    int position = 0;
    std::size_t index = 0;
    while (position < total) {
        const int count = std::min(pattern[index % pattern.size()], total - position);
        ++index;
        const Status status = shifter.processInterleaved(
            interleaved.data() + static_cast<std::size_t>(position) * static_cast<std::size_t>(channels), count);
        check(status == Status::ok, "processInterleaved returned a failure status for a finite signal");
        position += count;
    }
}

static void processWhole(SignalsmithPitchShifter& shifter, std::vector<float>& interleaved, int channels) {
    const int total = static_cast<int>(interleaved.size() / static_cast<std::size_t>(channels));
    check(shifter.processInterleaved(interleaved.data(), total) == Status::ok,
          "whole-buffer processInterleaved failed");
}

static double rms(const std::vector<float>& samples, std::size_t begin, std::size_t end) {
    double sum = 0.0;
    for (std::size_t i = begin; i < end; ++i) sum += static_cast<double>(samples[i]) * samples[i];
    return end > begin ? std::sqrt(sum / static_cast<double>(end - begin)) : 0.0;
}

// ---- C2 ----
static void testCreateRejectsOutOfRange() {
    struct Case { int sampleRate; int channelCount; int maximumBlockFrames; };
    const Case rejected[] = {
        {0, 1, 1024}, {7999, 1, 1024}, {96001, 1, 1024}, {-1, 1, 1024},
        {48000, 0, 1024}, {48000, 3, 1024}, {48000, -1, 1024},
        {48000, 1, 0}, {48000, 1, 16385}, {48000, 1, -1},
    };
    for (const Case& c : rejected) {
        SignalsmithPitchShifter* shifter = nullptr;
        try {
            shifter = SignalsmithPitchShifter::create(Config{c.sampleRate, c.channelCount, c.maximumBlockFrames});
        } catch (...) {
            throw TestFailure("create threw for an out-of-range configuration");
        }
        std::ostringstream message;
        message << "create accepted sampleRate=" << c.sampleRate << " channels=" << c.channelCount
                << " maximumBlockFrames=" << c.maximumBlockFrames;
        const bool wasNull = shifter == nullptr;
        SignalsmithPitchShifter::destroy(shifter);
        check(wasNull, message.str());
    }
    // Inclusive boundaries are valid.
    const Case accepted[] = {
        {8000, 1, 1}, {96000, 2, 16384}, {44100, 2, 4410}, {48000, 1, 1},
    };
    for (const Case& c : accepted) {
        makeShifter(c.sampleRate, c.channelCount, c.maximumBlockFrames);
    }
    SignalsmithPitchShifter::destroy(nullptr);
}

// ---- C3 ----
static void testReportedLatency() {
    for (int sampleRate : {44100, 48000}) {
        for (int channels : {1, 2}) {
            auto shifter = makeShifter(sampleRate, channels, sampleRate / 10);
            std::ostringstream tag;
            tag << " (sampleRate=" << sampleRate << " channels=" << channels << ")";
            check(shifter->sampleRate() == sampleRate, "sampleRate() mismatch" + tag.str());
            check(shifter->channelCount() == channels, "channelCount() mismatch" + tag.str());
            check(shifter->blockFrames() > 0 && shifter->intervalFrames() > 0, "block/interval must be positive" + tag.str());
            const int latency = shifter->latencyFrames();
            check(latency == shifter->inputLatencyFrames() + shifter->outputLatencyFrames(),
                  "latencyFrames must equal input plus output latency" + tag.str());
            const int expectedBlock = sampleRate == 44100 ? 2052 : 2112;
            const int expectedInterval = sampleRate == 44100 ? 513 : 528;
            std::ostringstream geometry;
            geometry << "blockFrames " << shifter->blockFrames() << " intervalFrames " << shifter->intervalFrames()
                     << " expected " << expectedBlock << "/" << expectedInterval << tag.str();
            check(shifter->blockFrames() == expectedBlock && shifter->intervalFrames() == expectedInterval,
                  geometry.str());
            std::ostringstream window;
            window << "latency " << latency << " outside 35-50 ms" << tag.str();
            check(latency >= 0.035 * sampleRate && latency <= 0.050 * sampleRate, window.str());
        }
    }
    for (int sampleRate : {8000, 96000}) {
        auto shifter = makeShifter(sampleRate, 1, sampleRate / 10);
        const int latency = shifter->latencyFrames();
        std::ostringstream window;
        window << "latency " << latency << " outside 35-50 ms (sampleRate=" << sampleRate << " channels=1)";
        check(latency >= 0.035 * sampleRate && latency <= 0.050 * sampleRate, window.str());
    }
}

// ---- C4 ----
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
                auto shifter = makeShifter(sampleRate, 1, sampleRate / 10);
                shifter->setSemitones(static_cast<float>(semitones));
                const int latency = shifter->latencyFrames();
                const int total = latency + 2 * sampleRate;
                std::vector<float> signal = monoTone(inputHz, sampleRate, total, 0.1);
                processChunked(*shifter, signal, 1, {sampleRate / 100});
                const int start = latency + sampleRate / 2;
                check(start + sampleRate <= total, "analysis window exceeds the buffer");
                const double level = rms(signal, static_cast<std::size_t>(start), static_cast<std::size_t>(start + sampleRate));
                check(level >= 0.1 * 0.7071 * 0.25, "output is (nearly) silent");
                const double measured = estimateFrequency(signal.data() + start, sampleRate, sampleRate);
                const double expected = inputHz * std::pow(2.0, semitones / 12.0);
                const double cents = 1200.0 * std::log2(measured / expected);
                report << "[" << semitones << " st, " << inputHz << " Hz -> " << measured << " Hz, "
                       << cents << " cents] ";
                worst = std::max(worst, std::fabs(cents));
            }
        }
        std::ostringstream message;
        message << "sampleRate " << sampleRate << " worst pitch error " << worst
                << " cents exceeds 50 cents. " << report.str();
        check(worst <= 50.0, message.str());
        std::cerr << "sampleRate " << sampleRate << " worst pitch error " << worst << " cents\n";
    }
}

// ---- C5 ----
static void checkOnset(int sampleRate, int channels) {
    auto shifter = makeShifter(sampleRate, channels, sampleRate / 10);
    shifter->setSemitones(2.0f);
    const int latency = shifter->latencyFrames();
    const int t0 = sampleRate / 2;
    const int burst = sampleRate / 10;
    const int total = t0 + burst + sampleRate;
    std::vector<float> mono(static_cast<std::size_t>(total), 0.0f);
    for (int n = 0; n < burst; ++n) {
        const double hann = 0.5 * (1.0 - std::cos(2.0 * kPi * n / (burst - 1)));
        mono[static_cast<std::size_t>(t0 + n)] =
            static_cast<float>(0.5 * hann * std::sin(2.0 * kPi * 440.0 * n / sampleRate));
    }
    std::vector<float> interleaved = channels == 2 ? duplicateToStereo(mono) : mono;
    processChunked(*shifter, interleaved, channels, {441});
    const std::vector<float> output = channelOf(interleaved, channels, 0);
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

static void testOnsetLatency() {
    checkOnset(48000, 1);
    checkOnset(44100, 2);
}

// ---- C6 ----
static void testNoAllocationInSteadyState() {
    const int sampleRate = 44100, channels = 2, maximumBlockFrames = 4410;
    auto shifter = makeShifter(sampleRate, channels, maximumBlockFrames);
    std::vector<float> buffer(static_cast<std::size_t>(3 * maximumBlockFrames) * channels);
    Lcg noise(12345u);
    for (std::size_t i = 0; i < buffer.size(); ++i) {
        buffer[i] = 0.2f * std::sin(static_cast<float>(i) * 0.05f) + 0.02f * noise.next();
    }
    shifter->setSemitones(3.0f);
    check(shifter->processInterleaved(buffer.data(), 441) == Status::ok, "first process failed");

    const int chunkSizes[] = {1, 7, 441, 882, maximumBlockFrames, 3 * maximumBlockFrames};
    const float semitoneValues[] = {0.0f, 5.0f, -7.0f, 12.0f, 30.0f, -30.0f,
                                    std::numeric_limits<float>::quiet_NaN(),
                                    std::numeric_limits<float>::infinity()};
    int calls = 0;
    g_allocationCount.store(0);
    g_countAllocations.store(true);
    for (int round = 0; round < 90; ++round) {
        for (int count : chunkSizes) {
            shifter->processInterleaved(buffer.data(), count);
            ++calls;
        }
        shifter->reset();
        ++calls;
        shifter->setSemitones(semitoneValues[round % 8]);
        ++calls;
    }
    g_countAllocations.store(false);
    const std::uint64_t allocations = g_allocationCount.load();
    check(calls >= 500, "the allocation probe must exercise at least 500 calls");
    std::ostringstream message;
    message << "steady-state process/reset/setSemitones performed " << allocations << " heap allocations";
    check(allocations == 0, message.str());
}

// ---- C7 ----
static std::vector<float> twoToneSignal(int sampleRate, int frames) {
    std::vector<float> mono(static_cast<std::size_t>(frames));
    for (int n = 0; n < frames; ++n) {
        mono[static_cast<std::size_t>(n)] = static_cast<float>(
            0.2 * std::sin(2.0 * kPi * 311.0 * n / sampleRate) +
            0.2 * std::sin(2.0 * kPi * 2300.0 * n / sampleRate));
    }
    return mono;
}

static void checkChunkInvariance(int sampleRate, int channels) {
    const int frames = 2 * sampleRate;
    const std::vector<float> mono = twoToneSignal(sampleRate, frames);
    std::vector<float> whole = channels == 2 ? duplicateToStereo(mono) : mono;
    std::vector<float> chunked = whole;
    auto wholeShifter = makeShifter(sampleRate, channels, sampleRate / 10);
    auto chunkedShifter = makeShifter(sampleRate, channels, sampleRate / 10);
    wholeShifter->setSemitones(5.0f);
    chunkedShifter->setSemitones(5.0f);
    const int latency = wholeShifter->latencyFrames();
    check(latency == chunkedShifter->latencyFrames(), "latency differs between instances");
    processWhole(*wholeShifter, whole, channels);
    processChunked(*chunkedShifter, chunked, channels, {1, 3, 7, 511, 2, 1003, 5, 2047, 9});
    check(whole.size() == chunked.size(), "output length differs");
    double maxDifference = 0.0;
    for (std::size_t i = static_cast<std::size_t>(latency) * static_cast<std::size_t>(channels); i < whole.size(); ++i) {
        maxDifference = std::max(maxDifference, static_cast<double>(std::fabs(whole[i] - chunked[i])));
    }
    std::ostringstream message;
    message << "chunked vs whole max difference " << maxDifference << " exceeds 1e-3 (sampleRate="
            << sampleRate << " channels=" << channels << ")";
    check(maxDifference <= 1e-3, message.str());
    std::cerr << "chunk invariance max difference " << maxDifference << " (sr " << sampleRate << ")\n";
}

static void testChunkInvariance() {
    checkChunkInvariance(48000, 1);
    checkChunkInvariance(44100, 2);
}

// ---- C8 ----
static void testDeterminism() {
    const int sampleRate = 44100, channels = 2;
    const int frames = sampleRate * 2;
    Lcg noise(777u);
    std::vector<float> left(static_cast<std::size_t>(frames)), right(static_cast<std::size_t>(frames));
    for (int n = 0; n < frames; ++n) {
        left[static_cast<std::size_t>(n)] = static_cast<float>(0.25 * std::sin(2.0 * kPi * 187.0 * n / sampleRate)) + 0.02f * noise.next();
        right[static_cast<std::size_t>(n)] = static_cast<float>(0.2 * std::sin(2.0 * kPi * 523.0 * n / sampleRate)) + 0.02f * noise.next();
    }
    std::vector<float> first = interleave(left, right);
    std::vector<float> second = first;
    auto a = makeShifter(sampleRate, channels, sampleRate / 10);
    auto b = makeShifter(sampleRate, channels, sampleRate / 10);
    a->setSemitones(3.0f);
    b->setSemitones(3.0f);
    processChunked(*a, first, channels, {441, 882, 7, 1003});
    processChunked(*b, second, channels, {441, 882, 7, 1003});
    check(first.size() == second.size() &&
              std::memcmp(first.data(), second.data(), first.size() * sizeof(float)) == 0,
          "two fresh instances produced different output");
}

// ---- C9 ----
static void checkResetClearsHistory(int sampleRate, int channels) {
    auto shifter = makeShifter(sampleRate, channels, sampleRate / 10);
    shifter->setSemitones(4.0f);
    const int latency = shifter->latencyFrames();
    std::vector<float> loud = channels == 2 ? duplicateToStereo(monoTone(330.0, sampleRate, sampleRate, 0.5))
                                            : monoTone(330.0, sampleRate, sampleRate, 0.5);
    processChunked(*shifter, loud, channels, {480});
    shifter->reset();
    std::vector<float> silence(static_cast<std::size_t>(2 * latency) * static_cast<std::size_t>(channels), 0.0f);
    processChunked(*shifter, silence, channels, {480});
    float peak = 0.0f;
    for (float value : silence) peak = std::max(peak, std::fabs(value));
    std::ostringstream message;
    message << "audio leaked across reset(): peak " << peak << " (sampleRate=" << sampleRate << ")";
    check(peak <= 1e-6f, message.str());
}

static void testResetClearsHistory() {
    checkResetClearsHistory(48000, 1);
    checkResetClearsHistory(44100, 2);
}

// ---- C10 ----
static void checkFiniteAndBounded(SignalsmithPitchShifter& shifter, std::vector<float>& interleaved, int channels, const char* label) {
    const int total = static_cast<int>(interleaved.size() / static_cast<std::size_t>(channels));
    const int chunk = 480;
    std::uint64_t expectedResets = shifter.nonFiniteResetCount();
    for (int position = 0; position < total; position += chunk) {
        const int count = std::min(chunk, total - position);
        float* data = interleaved.data() + static_cast<std::size_t>(position) * static_cast<std::size_t>(channels);
        const Status status = shifter.processInterleaved(data, count);
        check(status == Status::ok || status == Status::nonFiniteOutput,
              std::string(label) + ": unexpected status for finite-or-sanitizable input");
        const std::size_t samples = static_cast<std::size_t>(count) * static_cast<std::size_t>(channels);
        for (std::size_t i = 0; i < samples; ++i) {
            check(std::isfinite(data[i]), std::string(label) + ": non-finite output sample");
            check(std::fabs(data[i]) <= 4.0f, std::string(label) + ": output magnitude above 4.0");
            if (status == Status::nonFiniteOutput) {
                check(data[i] == 0.0f, std::string(label) + ": nonFiniteOutput must zero the whole chunk");
            }
        }
        if (status == Status::nonFiniteOutput) ++expectedResets;
        check(shifter.nonFiniteResetCount() == expectedResets,
              std::string(label) + ": nonFiniteResetCount must grow by exactly one per nonFiniteOutput");
    }
}

static void testNonFiniteInput() {
    const int sampleRate = 48000, channels = 1, frames = sampleRate * 2;
    {
        auto shifter = makeShifter(sampleRate, channels, 4800);
        shifter->setSemitones(7.0f);
        std::vector<float> signal = monoTone(220.0, sampleRate, frames, 0.5);
        for (int n = 0; n < frames; ++n) {
            if (n % 97 == 0) signal[static_cast<std::size_t>(n)] = std::numeric_limits<float>::quiet_NaN();
            else if (n % 211 == 0) signal[static_cast<std::size_t>(n)] = std::numeric_limits<float>::infinity();
            else if (n % 331 == 0) signal[static_cast<std::size_t>(n)] = -std::numeric_limits<float>::infinity();
        }
        checkFiniteAndBounded(*shifter, signal, channels, "nan-inf input");
    }
    for (float semitones : {7.0f, -5.0f, 12.0f}) {
        auto shifter = makeShifter(sampleRate, channels, 4800);
        shifter->setSemitones(semitones);
        std::vector<float> signal(static_cast<std::size_t>(frames));
        for (int n = 0; n < frames; ++n) {
            // Full-scale square plus full-scale sine: amplitude 1.0 and hard edges.
            const float square = (n / 100) % 2 == 0 ? 1.0f : -1.0f;
            const float sine = static_cast<float>(std::sin(2.0 * kPi * 440.0 * n / sampleRate));
            signal[static_cast<std::size_t>(n)] = (n / sampleRate) % 2 == 0 ? square : sine;
        }
        checkFiniteAndBounded(*shifter, signal, channels, "full-scale input");
    }
}

// ---- C11 ----
static void testStereoIntegrity() {
    const int sampleRate = 48000, channels = 2, frames = sampleRate * 3 / 2;
    Lcg noise(4242u);
    std::vector<float> mono(static_cast<std::size_t>(frames));
    for (int n = 0; n < frames; ++n) {
        mono[static_cast<std::size_t>(n)] = static_cast<float>(
            0.3 * std::sin(2.0 * kPi * 330.0 * n / sampleRate) +
            0.1 * std::sin(2.0 * kPi * 1700.0 * n / sampleRate)) + 0.02f * noise.next();
    }
    {
        auto shifter = makeShifter(sampleRate, channels, 4800);
        shifter->setSemitones(4.0f);
        std::vector<float> both = duplicateToStereo(mono);
        processChunked(*shifter, both, channels, {480});
        float maxDifference = 0.0f;
        for (std::size_t i = 0; i < both.size(); i += 2) maxDifference = std::max(maxDifference, std::fabs(both[i] - both[i + 1]));
        std::ostringstream message;
        message << "identical channels diverged by " << maxDifference;
        check(maxDifference <= 1e-6f, message.str());
        check(rms(channelOf(both, 2, 0), 0, static_cast<std::size_t>(frames)) > 0.01, "identical-channel output is silent");
    }
    const double threshold = std::pow(10.0, -90.0 / 20.0);
    for (int activeChannel = 0; activeChannel < 2; ++activeChannel) {
        auto shifter = makeShifter(sampleRate, channels, 4800);
        shifter->setSemitones(4.0f);
        const std::vector<float> silent(static_cast<std::size_t>(frames), 0.0f);
        std::vector<float> oneSided = activeChannel == 0 ? interleave(mono, silent) : interleave(silent, mono);
        processChunked(*shifter, oneSided, channels, {480});
        const std::vector<float> idle = channelOf(oneSided, channels, 1 - activeChannel);
        const std::vector<float> active = channelOf(oneSided, channels, activeChannel);
        const double idleRms = rms(idle, 0, idle.size());
        std::ostringstream message;
        message << "silent channel " << 1 - activeChannel << " RMS " << idleRms << " above -90 dBFS";
        check(idleRms <= threshold, message.str());
        check(rms(active, 0, active.size()) > 0.01, "active channel output is silent");
    }
}

// ---- C12 ----
static void testSemitoneClamp() {
    auto shifter = makeShifter(48000, 1, 4800);
    shifter->setSemitones(30.0f);
    check(shifter->semitones() == 12.0f, "setSemitones(30) must clamp to 12");
    shifter->setSemitones(-30.0f);
    check(shifter->semitones() == -12.0f, "setSemitones(-30) must clamp to -12");
    shifter->setSemitones(5.5f);
    check(shifter->semitones() == 5.5f, "in-range semitones must be kept");
    shifter->setSemitones(std::numeric_limits<float>::quiet_NaN());
    check(shifter->semitones() == 0.0f, "NaN must resolve to 0");
    shifter->setSemitones(7.0f);
    shifter->setSemitones(std::numeric_limits<float>::infinity());
    check(shifter->semitones() == 0.0f, "+Inf must resolve to 0");
    shifter->setSemitones(7.0f);
    shifter->setSemitones(-std::numeric_limits<float>::infinity());
    check(shifter->semitones() == 0.0f, "-Inf must resolve to 0");
}

// ---- C13 ----
static void testInvalidProcessArguments() {
    auto shifter = makeShifter(48000, 2, 4800);
    check(shifter->processInterleaved(nullptr, 100) == Status::invalidArgument, "nullptr must be invalidArgument");
    float guard[16];
    for (int i = 0; i < 16; ++i) guard[i] = 0.25f + static_cast<float>(i);
    float reference[16];
    std::memcpy(reference, guard, sizeof(guard));
    check(shifter->processInterleaved(guard, -1) == Status::invalidArgument, "negative frameCount must be invalidArgument");
    check(std::memcmp(guard, reference, sizeof(guard)) == 0, "an invalid call touched the buffer");
    check(shifter->processInterleaved(guard, 0) == Status::ok, "frameCount 0 must be ok");
    check(std::memcmp(guard, reference, sizeof(guard)) == 0, "frameCount 0 touched the buffer");
}

int main(int argc, char** argv) {
    const std::map<std::string, std::function<void()>> tests = {
        {"create-rejects-out-of-range", testCreateRejectsOutOfRange},
        {"reported-latency", testReportedLatency},
        {"pitch-accuracy", testPitchAccuracy},
        {"onset-latency", testOnsetLatency},
        {"no-allocation", testNoAllocationInSteadyState},
        {"chunk-invariance", testChunkInvariance},
        {"determinism", testDeterminism},
        {"reset-clears-history", testResetClearsHistory},
        {"non-finite-input", testNonFiniteInput},
        {"stereo-integrity", testStereoIntegrity},
        {"semitone-clamp", testSemitoneClamp},
        {"invalid-process-arguments", testInvalidProcessArguments},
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

let runnerBuild;
let fixtureDirectory;

function buildRunner() {
  if (runnerBuild === undefined) {
    runnerBuild = (() => {
      fixtureDirectory = mkdtempSync(join(tmpdir(), "voice-pitch-signalsmith-test-"));
      const runner = join(fixtureDirectory, "host-runner.cpp");
      const binary = join(fixtureDirectory, "host-runner");
      writeFileSync(runner, hostRunner);
      const compiler = process.env.CXX || "c++";
      try {
        execFileSync(
          compiler,
          ["-std=c++17", "-O2", ...includeFlags, runner, wrapperSource, "-o", binary],
          { cwd: repoRoot, stdio: "pipe", timeout: 280_000 },
        );
      } catch (error) {
        const stderr = error.stderr ? error.stderr.toString() : String(error.message);
        throw new Error(`host runner failed to build with ${compiler}:\n${stderr.slice(-4_000)}`);
      }
      return binary;
    })();
  }
  return runnerBuild;
}

function runCase(testName) {
  const binary = buildRunner();
  try {
    execFileSync(binary, [testName], { cwd: repoRoot, stdio: "pipe", timeout: 120_000 });
  } catch (error) {
    const stderr = error.stderr ? error.stderr.toString() : "";
    const stdout = error.stdout ? error.stdout.toString() : "";
    throw new Error(`host case ${testName} failed (status ${error.status}):\n${stderr}${stdout}`);
  }
}

function listRegularFiles(directory) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...listRegularFiles(fullPath));
    } else if (lstatSync(fullPath).isFile()) {
      found.push(fullPath);
    }
  }
  return found;
}

function toPosix(path) {
  return path.split(sep).join("/");
}

function stripCppComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

function resolveRepoRelative(path, label) {
  expect(typeof path, `${label} must be a string`).toBe("string");
  expect(path.length, `${label} must not be empty`).toBeGreaterThan(0);
  expect(isAbsolute(path), `${label} must be repository-relative: ${path}`).toBe(false);
  const absolute = join(repoRoot, path);
  const relativeToRoot = relative(repoRoot, absolute);
  expect(relativeToRoot.startsWith(".."), `${label} must stay inside the repository: ${path}`).toBe(false);
  return absolute;
}

afterAll(() => {
  if (fixtureDirectory) {
    rmSync(fixtureDirectory, { recursive: true, force: true });
  }
});

describe("signalsmith voice pitch core", () => {
  it("vendored signalsmith sources match the pinned manifest and ship MIT license texts", () => {
    expect(existsSync(manifestPath), "third_party/signalsmith/VENDORED.json must exist").toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    expect(Array.isArray(manifest.libraries)).toBe(true);
    const names = manifest.libraries.map((library) => library.name);
    expect(names).toContain("signalsmith-stretch");
    expect(names).toContain("signalsmith-linear");

    const registered = new Set();
    for (const library of manifest.libraries) {
      const label = `library ${library.name}`;
      for (const field of ["url", "tag", "commit"]) {
        expect(typeof library[field], `${label}.${field}`).toBe("string");
        expect(library[field].trim().length, `${label}.${field} must be non-empty`).toBeGreaterThan(0);
      }
      expect(library.license, `${label}.license`).toBe("MIT");

      const licensePath = resolveRepoRelative(library.licenseFile, `${label}.licenseFile`);
      expect(existsSync(licensePath), `${label} license file ${library.licenseFile} must exist`).toBe(true);
      const licenseText = readFileSync(licensePath, "utf8");
      expect(
        licenseText.includes("MIT License") || licenseText.includes("Permission is hereby granted"),
        `${label} license text must be the MIT license`,
      ).toBe(true);

      expect(Array.isArray(library.files), `${label}.files`).toBe(true);
      expect(library.files.length, `${label}.files must be non-empty`).toBeGreaterThan(0);
      for (const file of library.files) {
        const absolute = resolveRepoRelative(file.path, `${label} file path`);
        expect(existsSync(absolute), `${file.path} must exist`).toBe(true);
        expect(file.sha256, `${file.path} sha256 format`).toMatch(/^[0-9a-f]{64}$/);
        const actual = createHash("sha256").update(readFileSync(absolute)).digest("hex");
        expect(actual, `${file.path} must match its pinned SHA-256`).toBe(file.sha256);
        registered.add(toPosix(relative(repoRoot, absolute)));
      }
    }

    const unregistered = listRegularFiles(vendorRoot)
      .filter((path) => path !== manifestPath)
      .map((path) => toPosix(relative(repoRoot, path)))
      .filter((path) => !registered.has(path));
    expect(unregistered, "every vendored file must be pinned in VENDORED.json").toEqual([]);
  });

  it("create rejects out-of-range configuration without throwing", () => {
    runCase("create-rejects-out-of-range");
  }, 300_000);

  it("reported latency equals input plus output latency inside the 35 to 50 ms window", () => {
    runCase("reported-latency");
  }, 300_000);

  it("pitch error stays within 50 cents across 24 tone conditions", () => {
    runCase("pitch-accuracy");
  }, 300_000);

  it("output onset trails input by the reported latency within 5 ms", () => {
    runCase("onset-latency");
  }, 300_000);

  it("steady-state process, reset, and semitone updates allocate nothing", () => {
    runCase("no-allocation");
  }, 300_000);

  it("chunked processing matches whole-buffer processing within -60 dBFS", () => {
    runCase("chunk-invariance");
  }, 300_000);

  it("two fresh instances produce bit-identical output", () => {
    runCase("determinism");
  }, 300_000);

  it("reset clears history so earlier audio cannot leak", () => {
    runCase("reset-clears-history");
  }, 300_000);

  it("non-finite input is sanitized and output stays finite and bounded", () => {
    runCase("non-finite-input");
  }, 300_000);

  it("identical stereo channels stay identical and a silent channel stays below -90 dBFS", () => {
    runCase("stereo-integrity");
  }, 300_000);

  it("semitones clamp to twelve and non-finite values resolve to zero", () => {
    runCase("semitone-clamp");
  }, 300_000);

  it("invalid process arguments are rejected without touching memory", () => {
    runCase("invalid-process-arguments");
  }, 300_000);

  it("process path sources contain no locks, logging, or allocating jni calls", () => {
    const forbidden = [
      /mutex/,
      /lock_guard/,
      /unique_lock/,
      /scoped_lock/,
      /condition_variable/,
      /__android_log/,
      /\b(?:v?f?printf)\b/,
      /std::c(?:out|err|log)\b/,
      /GetFloatArrayElements/,
      /GetPrimitiveArrayCritical/,
      /NewGlobalRef/,
      /FindClass/,
      /ThrowNew/,
    ];
    for (const sourcePath of [wrapperHeader, wrapperSource, jniSource]) {
      expect(existsSync(sourcePath), `${relative(repoRoot, sourcePath)} must exist`).toBe(true);
      const source = stripCppComments(readFileSync(sourcePath, "utf8"));
      for (const pattern of forbidden) {
        expect(
          pattern.test(source),
          `${relative(repoRoot, sourcePath)} must not contain ${pattern}`,
        ).toBe(false);
      }
    }
  });

  it("android build wiring keeps the voice pitch library opt-in and separate", () => {
    const cmake = readFileSync(cmakePath, "utf8");
    expect(
      /option\(\s*MLC_VOICE_PITCH_SIGNALSMITH\b[^\n]*\bOFF\s*\)/.test(cmake),
      "CMake option MLC_VOICE_PITCH_SIGNALSMITH must default to OFF",
    ).toBe(true);

    const targetIndex = cmake.indexOf("add_library(livecaster_voice_pitch");
    expect(targetIndex, "target livecaster_voice_pitch must exist").toBeGreaterThan(-1);
    expect(
      /add_library\(\s*livecaster_voice_pitch\s+SHARED\b/.test(cmake),
      "livecaster_voice_pitch must be a SHARED library",
    ).toBe(true);
    const openConditions = [];
    for (const match of cmake.slice(0, targetIndex).matchAll(/\b(if|endif)\s*\(([^)]*)\)/gi)) {
      if (match[1].toLowerCase() === "if") {
        openConditions.push(match[2]);
      } else {
        openConditions.pop();
      }
    }
    const guard = openConditions.join(" ");
    expect(guard, "target must be guarded by the option").toContain("MLC_VOICE_PITCH_SIGNALSMITH");
    expect(guard, "target must be Android-only").toContain("ANDROID");

    const packageStore = cmake.match(/add_library\(\s*livecaster_package_store\s+SHARED([^)]*)\)/);
    expect(packageStore, "livecaster_package_store must still exist").not.toBeNull();
    const packageStoreSources = packageStore[1].trim().split(/\s+/).sort();
    expect(packageStoreSources).toEqual([
      "CubismNativeLive2DRendererJni.cpp",
      "Live2DFrameReadback.cpp",
      "Live2DNativeSdkProbe.cpp",
      "Live2DPackageNativeStore.cpp",
    ]);
    expect(packageStore[1], "package store must not absorb voice pitch sources").not.toMatch(/voice|pitch|signalsmith/i);

    const gradle = readFileSync(gradlePath, "utf8");
    expect(gradle).toContain("VOICE_PITCH_SIGNALSMITH_ENABLED");
    expect(gradle).toContain("liveCasterVoicePitchSignalsmithEnabled");
    expect(gradle).toContain("-DMLC_VOICE_PITCH_SIGNALSMITH=");
    expect(
      /liveCasterVoicePitchSignalsmithEnabled[\s\S]{0,240}==\s*["']true["']/.test(gradle),
      "the Gradle property must be ON only for the exact string \"true\"",
    ).toBe(true);

    const proguard = readFileSync(proguardPath, "utf8");
    expect(
      /-keep\s+class\s+com\.mobilelivecaster\.streaming\.SignalsmithVoicePitchNative\s*\{[^}]*native\s*<methods>\s*;[^}]*\}/.test(proguard),
      "ProGuard must keep SignalsmithVoicePitchNative native methods",
    ).toBe(true);
  });
});
