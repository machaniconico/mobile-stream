import type { NativeEngineSnapshot } from "../native/LiveCasterNative";

export const snapshotSequence = (snapshot: NativeEngineSnapshot): number => {
  const sequence = snapshot.snapshotSequence;
  return typeof sequence === "number" && Number.isSafeInteger(sequence) && sequence > 0 ? sequence : 0;
};

export const isNewNativeSnapshot = (
  current: NativeEngineSnapshot,
  incoming: NativeEngineSnapshot
): boolean => {
  const currentSequence = snapshotSequence(current);
  return currentSequence === 0 || snapshotSequence(incoming) > currentSequence;
};

export const isConfirmedAndroidIdle = (snapshot: NativeEngineSnapshot): boolean =>
  snapshot.platform === "android" && snapshot.state.status === "idle" && snapshotSequence(snapshot) > 0;
