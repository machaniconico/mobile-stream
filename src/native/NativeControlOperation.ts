export type NativeControlOperationKind =
  | "scene-update"
  | "quality-update"
  | "privacy-shield-scene"
  | "privacy-shield-quality"
  | "privacy-shield-soundboard";

const maxNativeControlOperationTimeoutMs = 60_000;

const nativeControlOperationDefaults: Record<NativeControlOperationKind, number> = {
  "scene-update": 10_000,
  "quality-update": 12_000,
  "privacy-shield-scene": 10_000,
  "privacy-shield-soundboard": 1_000,
  "privacy-shield-quality": 12_000
};

const nativeControlOperationLabels: Record<NativeControlOperationKind, string> = {
  "scene-update": "Native scene update",
  "quality-update": "Native quality update",
  "privacy-shield-scene": "Privacy Shield scene update",
  "privacy-shield-soundboard": "Privacy Shield soundboard stop",
  "privacy-shield-quality": "Privacy Shield audio mute update"
};

export interface NativeControlOperationOptions {
  kind: NativeControlOperationKind;
  timeoutMs?: number;
}

export class NativeControlOperationTimeoutError extends Error {
  readonly kind: NativeControlOperationKind;
  readonly timeoutMs: number;

  constructor(kind: NativeControlOperationKind, timeoutMs: number) {
    super(`${nativeControlOperationLabels[kind]} did not complete within ${Math.ceil(timeoutMs / 1_000)} seconds.`);
    this.name = "NativeControlOperationTimeoutError";
    this.kind = kind;
    this.timeoutMs = timeoutMs;
  }
}

export const withNativeControlDeadline = <T>(
  operation: () => Promise<T>,
  options: NativeControlOperationOptions
): Promise<T> => {
  const timeoutMs = normalizeTimeout(options.timeoutMs, nativeControlOperationDefaults[options.kind]);

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      reject(new NativeControlOperationTimeoutError(options.kind, timeoutMs));
    }, timeoutMs);

    let operationPromise: Promise<T>;
    try {
      operationPromise = Promise.resolve(operation());
    } catch (error) {
      operationPromise = Promise.reject(error);
    }
    observeLateRejection(operationPromise);

    void operationPromise.then(
      (value) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeout);
        resolve(value);
      },
      (error) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeout);
        reject(error);
      }
    );
  });
};

const normalizeTimeout = (value: number | undefined, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(maxNativeControlOperationTimeoutMs, Math.ceil(value))
    : fallback;

const observeLateRejection = <T>(promise: Promise<T>): void => {
  void promise.catch(() => undefined);
};
