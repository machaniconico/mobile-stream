// Platform-neutral wrapper around Signalsmith Stretch used as a pure
// transposing voice pitch shifter. The upstream headers stay private to the
// implementation file so callers (JNI, host tests) only see this API.
#pragma once

#include <cstdint>

namespace mlc::voice_pitch {

enum class Status : int { ok = 0, invalidArgument = -1, nonFiniteOutput = -2 };

struct Config {
    int sampleRate;          // 8'000..96'000
    int channelCount;        // 1..2
    int maximumBlockFrames;  // 1..16'384 (size of the internal scratch)
};

class SignalsmithPitchShifter final {
public:
    // Performs every allocation and upstream configuration. Returns nullptr for
    // out-of-range configuration, allocation failure, or any upstream exception.
    static SignalsmithPitchShifter* create(const Config&) noexcept;
    static void destroy(SignalsmithPitchShifter*) noexcept;  // nullptr is allowed

    SignalsmithPitchShifter(const SignalsmithPitchShifter&) = delete;
    SignalsmithPitchShifter& operator=(const SignalsmithPitchShifter&) = delete;

    int sampleRate() const noexcept;
    int channelCount() const noexcept;
    int blockFrames() const noexcept;
    int intervalFrames() const noexcept;
    int inputLatencyFrames() const noexcept;
    int outputLatencyFrames() const noexcept;
    int latencyFrames() const noexcept;  // input + output, constant for the lifetime

    // Real-time safe: no heap allocation, no locks, no logging.
    void setSemitones(float) noexcept;  // clamped to [-12, 12]; non-finite resolves to 0
    float semitones() const noexcept;
    void reset() noexcept;              // clears all history
    Status processInterleaved(float* interleaved, int frameCount) noexcept;  // in-place
    std::uint64_t nonFiniteResetCount() const noexcept;

private:
    struct Impl;

    explicit SignalsmithPitchShifter(Impl* impl) noexcept;
    ~SignalsmithPitchShifter();

    Impl* impl_;
};

}  // namespace mlc::voice_pitch
