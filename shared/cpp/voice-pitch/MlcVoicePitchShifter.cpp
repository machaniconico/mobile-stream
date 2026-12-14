#include "MlcVoicePitchShifter.hpp"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <memory>
#include <new>
#include <vector>

#include "signalsmith-stretch/signalsmith-stretch.h"

namespace mlc::voice_pitch {
namespace {

constexpr int kMinimumSampleRate = 8000;
constexpr int kMaximumSampleRate = 96000;
constexpr int kMaximumChannels = 2;
constexpr int kMaximumBlockFrames = 16384;
constexpr float kMaximumSemitones = 12.0f;
// Fixed seed so that two instances fed the same audio are bit-identical.
constexpr long kRandomSeed = 0x51a71541L;

float sanitizeSemitones(float semitones) noexcept {
    if (!std::isfinite(semitones)) return 0.0f;
    return std::min(kMaximumSemitones, std::max(-kMaximumSemitones, semitones));
}

}  // namespace

using Stretch = signalsmith::stretch::SignalsmithStretch<float>;

struct SignalsmithPitchShifter::Impl {
    explicit Impl(const Config& config)
        : stretches{Stretch(kRandomSeed), Stretch(kRandomSeed)},
          sampleRate(config.sampleRate),
          channelCount(config.channelCount),
          maximumBlockFrames(config.maximumBlockFrames) {}

    // One mono engine per channel. Upstream multichannel mode phase-locks the
    // channels to the loudest one, which lets identical channels drift apart by
    // rounding and lets a loud channel bleed into a silent one; independent
    // engines with the same seed keep identical channels bit-identical.
    Stretch stretches[kMaximumChannels];
    int sampleRate;
    int channelCount;
    int maximumBlockFrames;
    int blockFrames = 0;
    int intervalFrames = 0;
    int inputLatencyFrames = 0;
    int outputLatencyFrames = 0;
    float semitones = 0.0f;
    std::uint64_t nonFiniteResetCount = 0;
    // Planar scratch, preallocated in create() to channelCount * maximumBlockFrames.
    std::vector<float> inputScratch;
    std::vector<float> outputScratch;
    float* inputChannels[kMaximumChannels] = {nullptr, nullptr};
    float* outputChannels[kMaximumChannels] = {nullptr, nullptr};
};

SignalsmithPitchShifter::SignalsmithPitchShifter(Impl* impl) noexcept : impl_(impl) {}

SignalsmithPitchShifter::~SignalsmithPitchShifter() { delete impl_; }

SignalsmithPitchShifter* SignalsmithPitchShifter::create(const Config& config) noexcept {
    if (config.sampleRate < kMinimumSampleRate || config.sampleRate > kMaximumSampleRate ||
        config.channelCount < 1 || config.channelCount > kMaximumChannels ||
        config.maximumBlockFrames < 1 || config.maximumBlockFrames > kMaximumBlockFrames) {
        return nullptr;
    }
    try {
        auto impl = std::make_unique<Impl>(config);
        // SPEC §0 D4: 44.1 kHz -> 2052/513, 48 kHz -> 2112/528 (FFT 2560 either way).
        const int intervalFrames = config.sampleRate < 48000
            ? (config.sampleRate * 513 + 22050) / 44100
            : (config.sampleRate * 11 + 500) / 1000;
        impl->intervalFrames = intervalFrames;
        impl->blockFrames = 4 * intervalFrames;
        for (int channel = 0; channel < config.channelCount; ++channel) {
            Stretch& stretch = impl->stretches[channel];
            stretch.configure(1, impl->blockFrames, impl->intervalFrames, false);
            stretch.setTransposeSemitones(0.0f);
        }
        impl->inputLatencyFrames = impl->stretches[0].inputLatency();
        impl->outputLatencyFrames = impl->stretches[0].outputLatency();

        const std::size_t planarFrames = static_cast<std::size_t>(config.maximumBlockFrames);
        const std::size_t scratchSamples = planarFrames * static_cast<std::size_t>(config.channelCount);
        impl->inputScratch.assign(scratchSamples, 0.0f);
        impl->outputScratch.assign(scratchSamples, 0.0f);
        for (int channel = 0; channel < config.channelCount; ++channel) {
            const std::size_t offset = static_cast<std::size_t>(channel) * planarFrames;
            impl->inputChannels[channel] = impl->inputScratch.data() + offset;
            impl->outputChannels[channel] = impl->outputScratch.data() + offset;
        }

        auto* shifter = new SignalsmithPitchShifter(impl.get());
        impl.release();
        return shifter;
    } catch (...) {
        return nullptr;
    }
}

void SignalsmithPitchShifter::destroy(SignalsmithPitchShifter* shifter) noexcept { delete shifter; }

int SignalsmithPitchShifter::sampleRate() const noexcept { return impl_->sampleRate; }
int SignalsmithPitchShifter::channelCount() const noexcept { return impl_->channelCount; }
int SignalsmithPitchShifter::blockFrames() const noexcept { return impl_->blockFrames; }
int SignalsmithPitchShifter::intervalFrames() const noexcept { return impl_->intervalFrames; }
int SignalsmithPitchShifter::inputLatencyFrames() const noexcept { return impl_->inputLatencyFrames; }
int SignalsmithPitchShifter::outputLatencyFrames() const noexcept { return impl_->outputLatencyFrames; }
int SignalsmithPitchShifter::latencyFrames() const noexcept {
    return impl_->inputLatencyFrames + impl_->outputLatencyFrames;
}

void SignalsmithPitchShifter::setSemitones(float semitones) noexcept {
    impl_->semitones = sanitizeSemitones(semitones);
    for (int channel = 0; channel < impl_->channelCount; ++channel) {
        impl_->stretches[channel].setTransposeSemitones(impl_->semitones);
    }
}

float SignalsmithPitchShifter::semitones() const noexcept { return impl_->semitones; }

void SignalsmithPitchShifter::reset() noexcept {
    for (int channel = 0; channel < impl_->channelCount; ++channel) impl_->stretches[channel].reset();
}

std::uint64_t SignalsmithPitchShifter::nonFiniteResetCount() const noexcept {
    return impl_->nonFiniteResetCount;
}

Status SignalsmithPitchShifter::processInterleaved(float* interleaved, int frameCount) noexcept {
    if (interleaved == nullptr || frameCount < 0) return Status::invalidArgument;
    if (frameCount == 0) return Status::ok;

    Impl& impl = *impl_;
    const std::size_t channels = static_cast<std::size_t>(impl.channelCount);
    bool nonFinite = false;
    int processed = 0;
    while (processed < frameCount && !nonFinite) {
        const int frames = std::min(impl.maximumBlockFrames, frameCount - processed);
        float* block = interleaved + static_cast<std::size_t>(processed) * channels;
        for (std::size_t channel = 0; channel < channels; ++channel) {
            float* planar = impl.inputChannels[channel];
            for (int frame = 0; frame < frames; ++frame) {
                const float sample = block[static_cast<std::size_t>(frame) * channels + channel];
                planar[frame] = std::isfinite(sample) ? sample : 0.0f;
            }
        }
        for (std::size_t channel = 0; channel < channels; ++channel) {
            impl.stretches[channel].process(impl.inputChannels + channel, frames,
                                            impl.outputChannels + channel, frames);
        }
        for (std::size_t channel = 0; channel < channels; ++channel) {
            const float* planar = impl.outputChannels[channel];
            for (int frame = 0; frame < frames; ++frame) {
                const float sample = planar[frame];
                nonFinite = nonFinite || !std::isfinite(sample);
                block[static_cast<std::size_t>(frame) * channels + channel] = sample;
            }
        }
        processed += frames;
    }

    if (nonFinite) {
        std::fill(interleaved, interleaved + static_cast<std::size_t>(frameCount) * channels, 0.0f);
        reset();
        ++impl.nonFiniteResetCount;
        return Status::nonFiniteOutput;
    }
    return Status::ok;
}

}  // namespace mlc::voice_pitch
