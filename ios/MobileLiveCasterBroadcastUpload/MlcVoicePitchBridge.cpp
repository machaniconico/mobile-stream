// C bridge over the shared Signalsmith voice pitch core. The whole translation unit is compiled only when the
// extension build setting enables the voice pitch engine; otherwise it is empty and needs no include paths.
// The bridge keeps no state of its own: an engine handle is the shared core object itself, and creation and
// destruction are delegated to the core.
#if MLC_VOICE_PITCH_SIGNALSMITH_ENABLED

#include "MlcVoicePitchBridge.h"

#include "MlcVoicePitchShifter.cpp"

namespace {

using mlc::voice_pitch::Config;
using mlc::voice_pitch::SignalsmithPitchShifter;
using mlc::voice_pitch::Status;

SignalsmithPitchShifter *shifterOf(MlcVoicePitchEngine *engine) noexcept {
    return reinterpret_cast<SignalsmithPitchShifter *>(engine);
}

const SignalsmithPitchShifter *shifterOf(const MlcVoicePitchEngine *engine) noexcept {
    return reinterpret_cast<const SignalsmithPitchShifter *>(engine);
}

}  // namespace

extern "C" __attribute__((used)) const char MlcVoicePitchBridgeBuildMarker[] = "mlc-voice-pitch-signalsmith-bridge";

extern "C" {

MlcVoicePitchEngine *MlcVoicePitchEngineCreate(int32_t sampleRate, int32_t channelCount, int32_t maximumBlockFrames) {
    const Config config{static_cast<int>(sampleRate), static_cast<int>(channelCount), static_cast<int>(maximumBlockFrames)};
    return reinterpret_cast<MlcVoicePitchEngine *>(SignalsmithPitchShifter::create(config));
}

void MlcVoicePitchEngineDestroy(MlcVoicePitchEngine *engine) {
    SignalsmithPitchShifter::destroy(shifterOf(engine));
}

int32_t MlcVoicePitchEngineBlockFrames(const MlcVoicePitchEngine *engine) {
    return engine == nullptr ? 0 : static_cast<int32_t>(shifterOf(engine)->blockFrames());
}

int32_t MlcVoicePitchEngineIntervalFrames(const MlcVoicePitchEngine *engine) {
    return engine == nullptr ? 0 : static_cast<int32_t>(shifterOf(engine)->intervalFrames());
}

int32_t MlcVoicePitchEngineInputLatencyFrames(const MlcVoicePitchEngine *engine) {
    return engine == nullptr ? 0 : static_cast<int32_t>(shifterOf(engine)->inputLatencyFrames());
}

int32_t MlcVoicePitchEngineOutputLatencyFrames(const MlcVoicePitchEngine *engine) {
    return engine == nullptr ? 0 : static_cast<int32_t>(shifterOf(engine)->outputLatencyFrames());
}

int32_t MlcVoicePitchEngineLatencyFrames(const MlcVoicePitchEngine *engine) {
    return engine == nullptr ? 0 : static_cast<int32_t>(shifterOf(engine)->latencyFrames());
}

void MlcVoicePitchEngineSetSemitones(MlcVoicePitchEngine *engine, float semitones) {
    if (engine != nullptr) shifterOf(engine)->setSemitones(semitones);
}

float MlcVoicePitchEngineSemitones(const MlcVoicePitchEngine *engine) {
    return engine == nullptr ? 0.0f : shifterOf(engine)->semitones();
}

void MlcVoicePitchEngineReset(MlcVoicePitchEngine *engine) {
    if (engine != nullptr) shifterOf(engine)->reset();
}

int32_t MlcVoicePitchEngineProcessInterleaved(MlcVoicePitchEngine *engine, float *interleaved, int32_t frameCount) {
    if (engine == nullptr) return static_cast<int32_t>(Status::invalidArgument);
    return static_cast<int32_t>(shifterOf(engine)->processInterleaved(interleaved, static_cast<int>(frameCount)));
}

uint64_t MlcVoicePitchEngineNonFiniteResetCount(const MlcVoicePitchEngine *engine) {
    return engine == nullptr ? 0 : static_cast<uint64_t>(shifterOf(engine)->nonFiniteResetCount());
}

}  // extern "C"

#endif
