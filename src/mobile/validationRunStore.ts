import { NativeModules } from "react-native";
import {
  normalizeStreamValidationRuns,
  type StreamValidationRun
} from "../domain/streamValidationEvidence";
import { redactSecretsFromPersistedValue } from "../domain/persistencePrivacy";

interface MobileValidationRunStoreModule {
  saveValidationRuns?(runsJson: string): Promise<boolean>;
  loadValidationRuns?(): Promise<string | null>;
  clearValidationRuns?(): Promise<boolean>;
}

type ValidationRunReadWriteStore = Required<
  Pick<MobileValidationRunStoreModule, "saveValidationRuns" | "loadValidationRuns">
>;

type ValidationRunClearStore = ValidationRunReadWriteStore &
  Required<Pick<MobileValidationRunStoreModule, "clearValidationRuns">>;

const nativeStore = NativeModules.LiveCasterSceneStore as MobileValidationRunStoreModule | undefined;
let storeQueue: Promise<void> = Promise.resolve();

const unavailableError = (): Error => new Error("Validation run history storage is unavailable.");

const enqueueStoreOperation = <T>(operation: () => Promise<T>): Promise<T> => {
  const result = storeQueue.then(operation);
  storeQueue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
};

const requireReadWriteStore = (): ValidationRunReadWriteStore => {
  if (
    !nativeStore ||
    typeof nativeStore.saveValidationRuns !== "function" ||
    typeof nativeStore.loadValidationRuns !== "function"
  ) {
    throw unavailableError();
  }
  return nativeStore as ValidationRunReadWriteStore;
};

const requireClearStore = (): ValidationRunClearStore => {
  const store = requireReadWriteStore();
  if (typeof nativeStore?.clearValidationRuns !== "function") {
    throw unavailableError();
  }
  return store as ValidationRunClearStore;
};

const normalizeAndRedactRuns = (value: unknown, secrets: string[] = []): StreamValidationRun[] => {
  const redactedRuns = redactSecretsFromPersistedValue(normalizeStreamValidationRuns(value), secrets);
  return redactSecretsFromPersistedValue(normalizeStreamValidationRuns(redactedRuns), secrets);
};

const sortJsonValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, sortJsonValue(item)])
    );
  }
  return value;
};

const canonicalJson = (value: unknown): string => JSON.stringify(sortJsonValue(value));

const parseStoredRuns = (runsJson: string, message: string): unknown[] => {
  try {
    const value = JSON.parse(runsJson) as unknown;
    if (!Array.isArray(value)) {
      throw new Error(message);
    }
    return value;
  } catch {
    throw new Error(message);
  }
};

const persistAndVerifyRuns = async (
  store: ValidationRunReadWriteStore,
  runs: StreamValidationRun[],
  secrets: string[],
  failureMessage: string
): Promise<StreamValidationRun[]> => {
  const expectedJson = JSON.stringify(runs);
  let saved: boolean;
  try {
    saved = await store.saveValidationRuns(expectedJson);
  } catch {
    throw new Error(failureMessage);
  }
  if (saved !== true) {
    throw new Error(failureMessage);
  }

  let readBackJson: string | null;
  try {
    readBackJson = await store.loadValidationRuns();
  } catch {
    throw new Error(failureMessage);
  }
  if (readBackJson == null) {
    throw new Error(failureMessage);
  }

  let storedValue: unknown[];
  let verifiedRuns: StreamValidationRun[];
  try {
    storedValue = parseStoredRuns(readBackJson, failureMessage);
    verifiedRuns = normalizeAndRedactRuns(storedValue, secrets);
  } catch {
    throw new Error(failureMessage);
  }

  const expectedCanonicalJson = canonicalJson(runs);
  if (
    canonicalJson(storedValue) !== expectedCanonicalJson ||
    canonicalJson(verifiedRuns) !== expectedCanonicalJson
  ) {
    throw new Error(failureMessage);
  }
  return verifiedRuns;
};

export const canUseMobileValidationRunStore = (): boolean => {
  try {
    requireReadWriteStore();
    return true;
  } catch {
    return false;
  }
};

export const loadMobileStreamValidationRuns = (): Promise<StreamValidationRun[]> =>
  enqueueStoreOperation(async () => {
    const store = requireReadWriteStore();
    let runsJson: string | null;
    try {
      runsJson = await store.loadValidationRuns();
    } catch {
      throw new Error("Validation run history could not be loaded.");
    }
    if (runsJson == null) {
      return [];
    }

    let storedValue: unknown[];
    let runs: StreamValidationRun[];
    try {
      storedValue = parseStoredRuns(runsJson, "Validation run history contains invalid data.");
      const normalizedStoredRuns = normalizeStreamValidationRuns(
        storedValue,
        Math.max(1, storedValue.length)
      );
      if (storedValue.length !== normalizedStoredRuns.length) {
        throw new Error("Validation run history contains invalid data.");
      }
      runs = normalizeAndRedactRuns(storedValue);
    } catch {
      throw new Error("Validation run history contains invalid data.");
    }

    if (canonicalJson(storedValue) !== canonicalJson(runs)) {
      return persistAndVerifyRuns(
        store,
        runs,
        [],
        "Validation run history migration could not be verified."
      );
    }
    return runs;
  });

export const saveMobileStreamValidationRuns = (
  runs: StreamValidationRun[],
  secrets: string[] = []
): Promise<StreamValidationRun[]> =>
  enqueueStoreOperation(async () => {
    const store = requireReadWriteStore();
    const normalizedRuns = normalizeAndRedactRuns(runs, secrets);
    return persistAndVerifyRuns(
      store,
      normalizedRuns,
      secrets,
      "Validation run history save could not be verified."
    );
  });

export const clearMobileStreamValidationRuns = (): Promise<void> =>
  enqueueStoreOperation(async () => {
    const store = requireClearStore();
    let cleared: boolean;
    try {
      cleared = await store.clearValidationRuns();
    } catch {
      throw new Error("Validation run history could not be cleared.");
    }
    if (cleared !== true) {
      throw new Error("Validation run history could not be cleared.");
    }

    let readBackJson: string | null;
    try {
      readBackJson = await store.loadValidationRuns();
    } catch {
      throw new Error("Validation run history clear could not be verified.");
    }
    if (readBackJson == null) {
      return;
    }

    const storedValue = parseStoredRuns(
      readBackJson,
      "Validation run history clear could not be verified."
    );
    if (storedValue.length !== 0) {
      throw new Error("Validation run history clear could not be verified.");
    }
  });
