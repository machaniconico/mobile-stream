import {
  createProgramCaptureDrawList,
  isProgramCaptureDrawableUri,
  type ProgramCaptureFrame
} from "../domain/programCaptureDrawList";
import { toRenderGraph } from "../domain/scene";
import type { LocalTestRecordingCaptureSource } from "./WebLocalTestRecordingEngine";

interface Options {
  getFrame: () => ProgramCaptureFrame;
  createCanvas?: () => HTMLCanvasElement;
  requestFrame?: (callback: FrameRequestCallback) => number;
  cancelFrame?: (handle: number) => void;
}
function paint(ctx: CanvasRenderingContext2D, frame: ProgramCaptureFrame, images: Map<string, HTMLImageElement>) {
  const nodes = toRenderGraph(frame.scene, frame.runtime);
  const payloads = new Map(nodes.map((n) => [n.id, n.payload]));
  const used = new Set<string>();
  for (const op of createProgramCaptureDrawList(frame, ctx.canvas, nodes)) {
    if (op.op === "fill") {
      ctx.fillStyle = op.color;
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      continue;
    }
    const data = payloads.get(op.sourceId);
    if (!data) continue;
    const { x, y, width, height } = op.rect;
    ctx.save();
    try {
      ctx.globalAlpha = op.opacity;
      ctx.translate(x + width / 2, y + height / 2);
      ctx.rotate((op.rotationDeg * Math.PI) / 180);
      ctx.translate(-width / 2, -height / 2);
      const uri = data.uri ?? data.imageUri;
      if (isProgramCaptureDrawableUri(uri)) {
        used.add(uri);
        let image = images.get(uri);
        if (!image) {
          image = new Image();
          image.src = uri;
          images.set(uri, image);
        }
        if (image.complete && image.naturalWidth) ctx.drawImage(image, 0, 0, width, height);
      } else if (op.kind === "solid") {
        ctx.fillStyle = String(data.color);
        ctx.fillRect(0, 0, width, height);
      } else {
        const text = typeof data.text === "string" ? data.text : op.kind;
        ctx.globalAlpha = op.opacity * Number(data.backgroundOpacity ?? 0.85);
        ctx.fillStyle = String(data.backgroundColor ?? "#242838");
        ctx.fillRect(0, 0, width, height);
        ctx.globalAlpha = op.opacity;
        ctx.fillStyle = String(data.color ?? "#ffffff");
        const size = Math.max(10, (Number(data.fontSize ?? 24) * ctx.canvas.width) / frame.scene.canvas.width);
        ctx.font = size + "px sans-serif";
        ctx.textBaseline = "middle";
        ctx.beginPath();
        ctx.rect(0, 0, width, height);
        ctx.clip();
        const lines = text.split("\n");
        lines.forEach((line, i) =>
          ctx.fillText(line, 6, height / 2 + (i - (lines.length - 1) / 2) * size * 1.2, width - 12)
        );
      }
    } finally {
      ctx.restore();
    }
  }
  for (const uri of images.keys()) if (!used.has(uri)) images.delete(uri);
}
export function createProgramCaptureSurface({
  getFrame,
  createCanvas = () => document.createElement("canvas"),
  requestFrame = (cb) => requestAnimationFrame(cb),
  cancelFrame = (id) => cancelAnimationFrame(id)
}: Options): LocalTestRecordingCaptureSource {
  let activeClose: (() => void) | undefined;
  return {
    supported() {
      try {
        const canvas = createCanvas();
        return typeof canvas.captureStream === "function" && !!canvas.getContext("2d");
      } catch {
        return false;
      }
    },
    open(spec) {
      activeClose?.();
      try {
        const canvas = createCanvas();
        canvas.width = spec.width;
        canvas.height = spec.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        const stream = canvas.captureStream(spec.fps);
        const images = new Map<string, HTMLImageElement>();
        let handle: number | undefined;
        function close() {
          if (activeClose !== close) return;
          activeClose = undefined;
          if (handle !== undefined) cancelFrame(handle);
          stream.getTracks().forEach((t) => {
            if (t.readyState !== "ended") t.stop();
          });
          images.clear();
        }
        activeClose = close;
        function draw() {
          if (activeClose !== close || !ctx) return;
          try {
            paint(ctx, getFrame(), images);
            if (activeClose === close) handle = requestFrame(draw);
          } catch {
            close();
          }
        }
        draw();
        return activeClose === close ? { stream, close } : null;
      } catch {
        activeClose?.();
        return null;
      }
    }
  };
}
