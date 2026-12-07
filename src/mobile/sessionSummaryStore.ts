import { NativeModules } from "react-native";
import {
  normalizeStreamSessionSummaries,
  type StreamSessionSummary
} from "../domain/streamSessionSummary";
import { redactSecretsFromPersistedValue } from "../domain/persistencePrivacy";

interface MobileSessionSummaryStoreModule {
  saveSessionSummaries?(summariesJson: string): Promise<boolean>;
  loadSessionSummaries?(): Promise<string | null>;
  clearSessionSummaries?(): Promise<boolean>;
}

type SessionSummaryReadWriteStore = Required<
  Pick<MobileSessionSummaryStoreModule, "saveSessionSummaries" | "loadSessionSummaries">
>;

type SessionSummaryClearStore = SessionSummaryReadWriteStore &
  Required<Pick<MobileSessionSummaryStoreModule, "clearSessionSummaries">>;

const nativeStore = NativeModules.LiveCasterSceneStore as MobileSessionSummaryStoreModule | undefined;
let storeQueue: Promise<void> = Promise.resolve();

const unavailableError = (): Error => new Error("Session summary history storage is unavailable.");

const enqueueStoreOperation = <T>(operation: () => Promise<T>): Promise<T> => {
  const result = storeQueue.then(operation);
  storeQueue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
};

const requireReadWriteStore = (): SessionSummaryReadWriteStore => {
  if (
    !nativeStore ||
    typeof nativeStore.saveSessionSummaries !== "function" ||
    typeof nativeStore.loadSessionSummaries !== "function"
  ) {
    throw unavailableError();
  }
  return nativeStore as SessionSummaryReadWriteStore;
};

const requireClearStore = (): SessionSummaryClearStore => {
  const store = requireReadWriteStore();
  if (typeof nativeStore?.clearSessionSummaries !== "function") {
    throw unavailableError();
  }
  return store as SessionSummaryClearStore;
};

const normalizeAndRedactSummaries = (
  value: unknown,
  secrets: string[] = []
): StreamSessionSummary[] => {
  const redactedSummaries = redactSecretsFromPersistedValue(
    normalizeStreamSessionSummaries(value),
    secrets
  );
  return redactSecretsFromPersistedValue(
    normalizeStreamSessionSummaries(redactedSummaries),
    secrets
  );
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

const parseStoredSummaries = (summariesJson: string, message: string): unknown[] => {
  try {
    const value = JSON.parse(summariesJson) as unknown;
    if (!Array.isArray(value)) {
      throw new Error(message);
    }
    return value;
  } catch {
    throw new Error(message);
  }
};

const persistAndVerifySummaries = async (
  store: SessionSummaryReadWriteStore,
  summaries: StreamSessionSummary[],
  secrets: string[],
  failureMessage: string
): Promise<StreamSessionSummary[]> => {
  const expectedJson = JSON.stringify(summaries);
  let saved: boolean;
  try {
    saved = await store.saveSessionSummaries(expectedJson);
  } catch {
    throw new Error(failureMessage);
  }
  if (saved !== true) {
    throw new Error(failureMessage);
  }

  let readBackJson: string | null;
  try {
    readBackJson = await store.loadSessionSummaries();
  } catch {
    throw new Error(failureMessage);
  }
  if (readBackJson == null) {
    throw new Error(failureMessage);
  }

  let storedValue: unknown[];
  let verifiedSummaries: StreamSessionSummary[];
  try {
    storedValue = parseStoredSummaries(readBackJson, failureMessage);
    verifiedSummaries = normalizeAndRedactSummaries(storedValue, secrets);
  } catch {
    throw new Error(failureMessage);
  }

  const expectedCanonicalJson = canonicalJson(summaries);
  if (
    canonicalJson(storedValue) !== expectedCanonicalJson ||
    canonicalJson(verifiedSummaries) !== expectedCanonicalJson
  ) {
    throw new Error(failureMessage);
  }
  return verifiedSummaries;
};

export const canUseMobileSessionSummaryStore = (): boolean => {
  try {
    requireReadWriteStore();
    return true;
  } catch {
    return false;
  }
};

export const loadMobileStreamSessionSummaries = (): Promise<StreamSessionSummary[]> =>
  enqueueStoreOperation(async () => {
    const store = requireReadWriteStore();
    let summariesJson: string | null;
    try {
      summariesJson = await store.loadSessionSummaries();
    } catch {
      throw new Error("Session summary history could not be loaded.");
    }
    if (summariesJson == null) {
      return [];
    }

    let storedValue: unknown[];
    let summaries: StreamSessionSummary[];
    try {
      storedValue = parseStoredSummaries(
        summariesJson,
        "Session summary history contains invalid data."
      );
      const normalizedStoredSummaries = normalizeStreamSessionSummaries(
        storedValue,
        Math.max(1, storedValue.length)
      );
      if (storedValue.length !== normalizedStoredSummaries.length) {
        throw new Error("Session summary history contains invalid data.");
      }
      summaries = normalizeAndRedactSummaries(storedValue);
    } catch {
      throw new Error("Session summary history contains invalid data.");
    }

    if (canonicalJson(storedValue) !== canonicalJson(summaries)) {
      return persistAndVerifySummaries(
        store,
        summaries,
        [],
        "Session summary history migration could not be verified."
      );
    }
    return summaries;
  });

export const saveMobileStreamSessionSummaries = (
  summaries: StreamSessionSummary[],
  secrets: string[] = []
): Promise<StreamSessionSummary[]> =>
  enqueueStoreOperation(async () => {
    const store = requireReadWriteStore();
    const normalizedSummaries = normalizeAndRedactSummaries(summaries, secrets);
    return persistAndVerifySummaries(
      store,
      normalizedSummaries,
      secrets,
      "Session summary history save could not be verified."
    );
  });

export const clearMobileStreamSessionSummaries = (): Promise<void> =>
  enqueueStoreOperation(async () => {
    const store = requireClearStore();
    let cleared: boolean;
    try {
      cleared = await store.clearSessionSummaries();
    } catch {
      throw new Error("Session summary history could not be cleared.");
    }
    if (cleared !== true) {
      throw new Error("Session summary history could not be cleared.");
    }

    let readBackJson: string | null;
    try {
      readBackJson = await store.loadSessionSummaries();
    } catch {
      throw new Error("Session summary history clear could not be verified.");
    }
    if (readBackJson == null) {
      return;
    }

    const storedValue = parseStoredSummaries(
      readBackJson,
      "Session summary history clear could not be verified."
    );
    if (storedValue.length !== 0) {
      throw new Error("Session summary history clear could not be verified.");
    }
  });
