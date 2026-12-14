// Plain C interface to the shared Signalsmith voice pitch core for the Broadcast Upload Extension.
// The engine handle is opaque. Out-of-range configuration and allocation failure return NULL from create;
// every other function accepts NULL and then does nothing (accessors return 0, process returns -1).
// No function is thread safe: the owner serializes access.
#ifndef MLC_VOICE_PITCH_BRIDGE_H
#define MLC_VOICE_PITCH_BRIDGE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct MlcVoicePitchEngine MlcVoicePitchEngine;

MlcVoicePitchEngine *MlcVoicePitchEngineCreate(int32_t sampleRate, int32_t channelCount, int32_t maximumBlockFrames);
void MlcVoicePitchEngineDestroy(MlcVoicePitchEngine *engine);

int32_t MlcVoicePitchEngineBlockFrames(const MlcVoicePitchEngine *engine);
int32_t MlcVoicePitchEngineIntervalFrames(const MlcVoicePitchEngine *engine);
int32_t MlcVoicePitchEngineInputLatencyFrames(const MlcVoicePitchEngine *engine);
int32_t MlcVoicePitchEngineOutputLatencyFrames(const MlcVoicePitchEngine *engine);
int32_t MlcVoicePitchEngineLatencyFrames(const MlcVoicePitchEngine *engine);

void MlcVoicePitchEngineSetSemitones(MlcVoicePitchEngine *engine, float semitones);
float MlcVoicePitchEngineSemitones(const MlcVoicePitchEngine *engine);
void MlcVoicePitchEngineReset(MlcVoicePitchEngine *engine);
// Processes frameCount interleaved frames in place. The buffer must hold frameCount * channelCount floats.
// Returns 0 (ok), -1 (invalid argument), or -2 (non-finite output; the block is zeroed and the engine reset).
int32_t MlcVoicePitchEngineProcessInterleaved(MlcVoicePitchEngine *engine, float *interleaved, int32_t frameCount);
uint64_t MlcVoicePitchEngineNonFiniteResetCount(const MlcVoicePitchEngine *engine);

#ifdef __cplusplus
}
#endif

#endif
