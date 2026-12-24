import {
  normalizeLocalTestRecordingState,
  normalizeLocalTestRecordingClip,
  recordingMimeType,
  localTestRecordingLimits,
  type LocalTestRecordingSpec,
  type LocalTestRecordingAbortReason,
  type LocalTestRecordingStopReason,
  type LocalTestRecordingErrorCode,
  type LocalTestRecordingState
} from "../domain/localTestRecording";
import {
  RecordingStateStore,
  validateRecordingStart,
  success,
  failure,
  type LocalTestRecordingEngine,
  type LocalTestRecordingStartRequest,
  type LocalTestRecordingResult
} from "../native/LocalTestRecordingEngine";

type Capture = { stream: MediaStream; close(): void };
export interface LocalTestRecordingCaptureSource {
  supported(): boolean;
  open(spec: LocalTestRecordingSpec): Capture | null;
}
interface Session {
  request: LocalTestRecordingStartRequest;
  capture: Capture;
  recorder?: MediaRecorder;
  mic?: MediaStream;
  timer?: ReturnType<typeof setInterval>;
  startedAt: number;
  chunks: Blob[];
  bytes: number;
  settle?: (result: LocalTestRecordingResult) => void;
}
const formats = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];
function cleanup(action: () => void) {
  try {
    action();
  } catch {
    /* Continue releasing independent resources. */
  }
}
function stopTracks(stream?: MediaStream) {
  stream?.getTracks().forEach((track) =>
    cleanup(() => {
      if (track.readyState !== "ended") track.stop();
    })
  );
}

export class WebLocalTestRecordingEngine extends RecordingStateStore implements LocalTestRecordingEngine {
  private session?: Session;
  private url?: string;
  private checked = false;
  constructor(private options: { captureSource: LocalTestRecordingCaptureSource; now?: () => number }) {
    super(
      normalizeLocalTestRecordingState({
        backend: "web-media-recorder",
        maxBytes: localTestRecordingLimits.webMaxBytes
      })
    );
  }
  private now() {
    return this.options.now?.() ?? Date.now();
  }
  override getState() {
    if (!this.checked) {
      let reason: LocalTestRecordingState["capability"]["reason"] = null;
      try {
        if (typeof MediaRecorder !== "function") reason = "media-recorder-unavailable";
        else if (!this.options.captureSource.supported()) reason = "capture-unavailable";
        else if (
          typeof URL === "undefined" ||
          typeof URL.createObjectURL !== "function" ||
          typeof URL.revokeObjectURL !== "function"
        )
          reason = "backend-unsupported";
      } catch {
        reason = "capture-unavailable";
      }
      this.state = normalizeLocalTestRecordingState({
        ...this.state,
        capability: reason
          ? { supported: false, reason }
          : { supported: true, audio: "mic-opt-in", playback: "object-url", export: true }
      });
      this.checked = true;
    }
    return this.state;
  }
  private revoke() {
    const url = this.url;
    this.url = undefined;
    if (url) cleanup(() => URL.revokeObjectURL(url));
  }
  private release(result: LocalTestRecordingResult) {
    const s = this.session;
    this.session = undefined;
    if (!s) return;
    clearInterval(s.timer);
    const recorder = s.recorder;
    if (recorder) {
      recorder.onstop = recorder.onerror = recorder.ondataavailable = null;
      if (recorder.state !== "inactive") cleanup(() => recorder.stop());
    }
    cleanup(() => stopTracks(s.mic));
    cleanup(() => stopTracks(s.capture.stream));
    cleanup(() => s.capture.close());
    s.chunks.length = 0;
    s.settle?.(result);
  }
  private fail(code: LocalTestRecordingErrorCode) {
    const result = failure(code);
    this.release(result);
    this.dispatch({ type: "fail", code });
    return result;
  }
  async start(request: LocalTestRecordingStartRequest) {
    const invalid = validateRecordingStart(this.getState(), request);
    if (invalid) return invalid;
    this.revoke();
    const { spec, durationMs, epoch } = request;
    this.dispatch({ type: "start", durationMs, maxBytes: spec.maxBytes });
    if (epoch !== this.state.epoch) return failure("cancelled");
    let capture: Capture | null;
    try {
      capture = this.options.captureSource.open(spec);
    } catch {
      capture = null;
    }
    if (!capture) return this.fail("capture-unavailable");
    const s: Session = { request, capture, startedAt: 0, chunks: [], bytes: 0 };
    this.session = s;
    try {
      if (request.includeMic === true) {
        let mic: MediaStream | undefined;
        try {
          mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        } catch {
          /* Video remains available. */
        }
        if (this.session !== s) {
          stopTracks(mic);
          return failure("cancelled");
        }
        s.mic = mic;
        mic?.getAudioTracks().forEach((track) => capture.stream.addTrack(track));
      }
      const mimeType = formats.find((type) => MediaRecorder.isTypeSupported?.(type));
      const recorder = new MediaRecorder(capture.stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: spec.videoBitrateKbps * 1000,
        audioBitsPerSecond: spec.audioBitrateKbps * 1000
      });
      s.recorder = recorder;
      recorder.ondataavailable = ({ data }) => {
        if (this.session !== s || !data.size) return;
        s.chunks.push(data);
        s.bytes += data.size;
        this.progress(s);
      };
      recorder.onerror = () => {
        if (this.session === s) this.fail("encoder-failed");
      };
      recorder.onstop = () => {
        if (this.session === s) this.finalize(s);
      };
      recorder.start(1000);
      if (!recordingMimeType(recorder.mimeType)) return this.fail("encoder-failed");
      s.startedAt = this.now();
      s.timer = setInterval(() => this.progress(s), 250);
      this.dispatch({ type: "started" });
      return this.session === s ? success : failure("cancelled");
    } catch {
      return this.session === s ? this.fail("encoder-failed") : failure("cancelled");
    }
  }
  private progress(s: Session) {
    if (this.session !== s || this.state.status !== "recording") return;
    const elapsedMs = this.now() - s.startedAt;
    this.dispatch({ type: "progress", elapsedMs, recordedBytes: s.bytes });
    if (this.session !== s) return;
    if (s.bytes >= s.request.spec.maxBytes) void this.stop("byte-limit");
    else if (elapsedMs >= s.request.durationMs) void this.stop("max-duration");
  }
  private beginStop(s: Session, reason: LocalTestRecordingStopReason) {
    clearInterval(s.timer);
    this.dispatch({ type: "progress", elapsedMs: this.now() - s.startedAt, recordedBytes: s.bytes });
    if (this.session === s) this.dispatch({ type: "stop", reason });
  }
  async stop(reason: LocalTestRecordingStopReason): Promise<LocalTestRecordingResult> {
    const s = this.session;
    if (!s?.recorder || this.state.status !== "recording" || s.settle) return failure("not-recording");
    const result = new Promise<LocalTestRecordingResult>((resolve) => {
      s.settle = resolve;
    });
    try {
      this.beginStop(s, reason);
      if (this.session === s) s.recorder.stop();
    } catch {
      if (this.session === s) this.fail("encoder-failed");
    }
    return result;
  }
  private finalize(s: Session) {
    try {
      if (this.state.status === "recording") this.beginStop(s, "user");
      if (this.session !== s) return;
      const mimeType = recordingMimeType(s.recorder?.mimeType);
      if (!mimeType) return this.fail("encoder-failed");
      const blob = new Blob(s.chunks, { type: mimeType });
      if (!blob.size) return this.fail("empty-recording");
      const audioIncluded = !!s.mic?.getAudioTracks().length;
      const clip = normalizeLocalTestRecordingClip({
        ...s.request.spec,
        clipId: s.request.clipId,
        mimeType,
        audioIncluded,
        durationMs: Math.max(1, this.state.elapsedMs),
        byteLength: blob.size,
        createdAt: this.now()
      });
      if (!clip) return this.fail("invalid-clip");
      this.url = URL.createObjectURL(blob);
      this.release(success);
      this.dispatch({
        type: "finalized",
        clip,
        audioNotice: s.request.includeMic && !audioIncluded ? "mic-unavailable" : null
      });
    } catch {
      return this.fail("encoder-failed");
    }
  }
  async abort(reason: LocalTestRecordingAbortReason) {
    this.release(failure("cancelled"));
    this.revoke();
    this.dispatch({ type: "abort", reason });
    return success;
  }
  async discard() {
    this.revoke();
    this.dispatch({ type: "discard" });
    return success;
  }
  getPlaybackSource() {
    return this.state.status === "ready" && this.url ? { kind: "object-url" as const, url: this.url } : null;
  }
  async exportClip() {
    const { clip } = this.state;
    if (!clip || !this.url) return failure("clip-missing");
    try {
      const anchor = document.createElement("a");
      anchor.href = this.url;
      anchor.download = "test-recording-" + clip.clipId + (clip.mimeType === "video/webm" ? ".webm" : ".mp4");
      anchor.rel = "noopener";
      document.body.appendChild(anchor);
      try {
        anchor.click();
      } finally {
        anchor.remove();
      }
      return success;
    } catch {
      return failure("export-failed");
    }
  }
  dispose() {
    this.clearListeners();
    void this.abort("dispose");
  }
}
