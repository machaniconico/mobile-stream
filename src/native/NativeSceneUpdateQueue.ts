import type { NativeSceneTransitionRequest } from "../domain/nativeSceneTransition";
import type { RenderGraphRuntime, SceneDocument } from "../domain/scene";
import type { LiveCasterNative } from "./LiveCasterNative";
import {
  NativeControlOperationTimeoutError,
  withNativeControlDeadline
} from "./NativeControlOperation";

export interface NativeSceneUpdateRequest {
  scene: SceneDocument;
  runtime: RenderGraphRuntime;
  transition: NativeSceneTransitionRequest | null;
}

interface NativeSceneUpdateQueueCallbacks {
  onSuccess?: (request: NativeSceneUpdateRequest) => void;
  onError?: (error: unknown, request: NativeSceneUpdateRequest) => void;
  onTimeout?: (error: NativeControlOperationTimeoutError, request: NativeSceneUpdateRequest) => void;
}

export interface NativeSceneUpdateQueueOptions {
  timeoutMs?: number;
}

export class NativeSceneUpdateQueue {
  private pending: NativeSceneUpdateRequest | null = null;
  private activeDrain: symbol | null = null;
  private blockedReason: "none" | "failure" | "timeout" = "none";
  private generation = 0;
  private disposed = false;

  constructor(
    private readonly target: Pick<LiveCasterNative, "updateScene">,
    private readonly callbacks: NativeSceneUpdateQueueCallbacks = {},
    private readonly options: NativeSceneUpdateQueueOptions = {}
  ) {}

  enqueue(request: NativeSceneUpdateRequest): void {
    if (this.disposed) {
      return;
    }
    this.pending = request;
    if (this.blockedReason === "failure") {
      this.blockedReason = "none";
    }
    void this.drain();
  }

  clear(): void {
    if (this.disposed) {
      return;
    }
    this.generation += 1;
    this.pending = null;
    if (this.blockedReason !== "timeout") {
      this.blockedReason = "none";
    }
  }

  resetAfterNativeIdleConfirmation(): void {
    if (this.disposed) {
      return;
    }
    this.generation += 1;
    this.pending = null;
    this.blockedReason = "none";
    this.activeDrain = null;
  }

  dispose(): void {
    this.disposed = true;
    this.generation += 1;
    this.pending = null;
    this.blockedReason = "timeout";
  }

  private async drain(): Promise<void> {
    if (this.activeDrain || this.blockedReason !== "none") {
      return;
    }

    const drain = Symbol();
    this.activeDrain = drain;
    const generation = this.generation;
    try {
      while (this.pending && generation === this.generation) {
        const request = this.pending;
        this.pending = null;
        try {
          await withNativeControlDeadline(
            () => this.target.updateScene(request.scene, request.runtime, request.transition),
            { kind: "scene-update", timeoutMs: this.options.timeoutMs }
          );
        } catch (error) {
          if (this.disposed || this.activeDrain !== drain) {
            return;
          }
          if (error instanceof NativeControlOperationTimeoutError) {
            if (generation === this.generation && !this.pending) {
              this.pending = request;
            }
            this.blockedReason = "timeout";
            this.notifyError(error, request);
            this.notifyTimeout(error, request);
            return;
          }
          if (generation !== this.generation) {
            return;
          }
          this.notifyError(error, request);
          if (this.pending) {
            continue;
          }
          this.pending = request;
          this.blockedReason = "failure";
          return;
        }
        if (generation === this.generation) {
          this.notifySuccess(request);
        }
      }
    } finally {
      if (this.activeDrain === drain) {
        this.activeDrain = null;
        if (this.pending && this.blockedReason === "none") {
          void this.drain();
        }
      }
    }
  }

  private notifySuccess(request: NativeSceneUpdateRequest): void {
    try {
      this.callbacks.onSuccess?.(request);
    } catch {
      // Observer failures must not block native scene delivery.
    }
  }

  private notifyError(error: unknown, request: NativeSceneUpdateRequest): void {
    try {
      this.callbacks.onError?.(error, request);
    } catch {
      // The rejected request remains queued even if diagnostics fail.
    }
  }

  private notifyTimeout(error: NativeControlOperationTimeoutError, request: NativeSceneUpdateRequest): void {
    try {
      this.callbacks.onTimeout?.(error, request);
    } catch {
      // Timeout quarantine remains active even if fail-closed handling fails.
    }
  }
}
