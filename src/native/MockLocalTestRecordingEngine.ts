import {
  normalizeLocalTestRecordingState,
  type LocalTestRecordingState,
  type LocalTestRecordingErrorCode,
  type LocalTestRecordingAbortReason,
  type LocalTestRecordingStopReason
} from "../domain/localTestRecording";
import {
  RecordingStateStore,
  success,
  failure,
  validateRecordingStart,
  type LocalTestRecordingStartRequest,
  type LocalTestRecordingEngine
} from "./LocalTestRecordingEngine";

export class MockLocalTestRecordingEngine extends RecordingStateStore implements LocalTestRecordingEngine {
  private request?: LocalTestRecordingStartRequest;
  private startFailure?: LocalTestRecordingErrorCode;
  private stopFailure?: LocalTestRecordingErrorCode;
  private hold?: Promise<void>;
  constructor(
    private options: { now?: () => number; capability?: Partial<LocalTestRecordingState["capability"]> } = {}
  ) {
    super(
      normalizeLocalTestRecordingState({
        backend: "mock",
        capability: { supported: true, audio: "broadcast-mix", ...options.capability }
      })
    );
  }
  failNextStart(code: LocalTestRecordingErrorCode) {
    this.startFailure = code;
  }
  failNextStop(code: LocalTestRecordingErrorCode) {
    this.stopFailure = code;
  }
  holdNextStart() {
    let release!: () => void;
    this.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    return release;
  }
  async start(r: LocalTestRecordingStartRequest) {
    const invalid = validateRecordingStart(this.state, r);
    if (invalid) return invalid;
    const hold = this.hold,
      code = this.startFailure;
    this.hold = undefined;
    this.startFailure = undefined;
    this.request = r;
    this.dispatch({ type: "start", durationMs: r.durationMs, maxBytes: r.spec.maxBytes });
    if (hold) await hold;
    if (this.state.epoch !== r.epoch) return failure("cancelled");
    if (code) {
      this.dispatch({ type: "fail", code });
      return failure(code);
    }
    this.dispatch({ type: "started" });
    return success;
  }
  advance(ms: number) {
    if (!this.request || this.state.status !== "recording" || !Number.isFinite(ms) || ms <= 0) return;
    const { spec, durationMs } = this.request;
    const rate = (spec.videoBitrateKbps + spec.audioBitrateKbps) / 8;
    const byteLimitAt = Math.ceil(spec.maxBytes / rate);
    const elapsedMs = Math.min(durationMs, byteLimitAt, this.state.elapsedMs + Math.floor(ms));
    const recordedBytes = Math.min(spec.maxBytes, Math.floor(rate * elapsedMs));
    this.dispatch({ type: "progress", elapsedMs, recordedBytes });
    if (elapsedMs >= byteLimitAt) void this.stop("byte-limit");
    else if (elapsedMs >= durationMs) void this.stop("max-duration");
  }
  async stop(reason: LocalTestRecordingStopReason) {
    if (this.state.status !== "recording" || !this.request) return failure("not-recording");
    const { clipId, spec, epoch } = this.request;
    const { elapsedMs, recordedBytes } = this.state;
    this.dispatch({ type: "stop", reason });
    if (epoch !== this.state.epoch) return failure("cancelled");
    const code = this.stopFailure ?? (!recordedBytes ? "empty-recording" : null);
    this.stopFailure = undefined;
    if (code) {
      this.dispatch({ type: "fail", code });
      return failure(code);
    }
    this.dispatch({
      type: "finalized",
      audioNotice: null,
      clip: {
        ...spec,
        clipId,
        durationMs: elapsedMs,
        byteLength: recordedBytes,
        createdAt: this.options.now?.() ?? 0,
        mimeType: "video/mp4",
        audioIncluded: true
      }
    });
    return success;
  }
  async discard() {
    this.dispatch({ type: "discard" });
    return success;
  }
  async abort(reason: LocalTestRecordingAbortReason) {
    this.request = undefined;
    this.dispatch({ type: "abort", reason });
    return success;
  }
  dispose() {
    this.clearListeners();
    this.hold = undefined;
    void this.abort("dispose");
  }
}
