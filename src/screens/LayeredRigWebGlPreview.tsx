import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { readLayeredRigPreviewModel, withLayeredRigBitmaps, type Layer, type LayeredRigPreviewModel } from "../app/webLayeredRigPreviewAsset";
export { readLayeredRigPreviewModel, withLayeredRigBitmaps, type LayeredRigPreviewModel };
import type { LayeredRigAnchors, LayeredRigPackageFile } from "../domain/layeredRigPackageWriter";
import {
  advanceLayeredRigSecondaryMotion,
  computeLayeredRigLayerSway,
  createLayeredRigSecondaryMotion,
  type LayeredRigSecondaryMotion,
  type LayeredRigSway
} from "../domain/layeredRigSecondaryMotion";
import type { LayeredRigSource } from "../domain/scene";

export type LayeredRigPreviewPose = {
  headYaw: number;
  headPitch: number;
  headRoll: number;
  blinkL: number;
  blinkR: number;
  mouthOpen: number;
  breathingAmplitude: number;
};
const clamp = (value: number | undefined, min: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(min, value)) : 0;

/** Same source-to-pose mapping as the native render payload. */
export const createLayeredRigPreviewPose = (source: LayeredRigSource): LayeredRigPreviewPose => ({
  headYaw: clamp(source.motion?.headYaw, -1),
  headPitch: clamp(source.motion?.headPitch, -1),
  headRoll: clamp(source.motion?.headRoll, -1),
  blinkL: clamp(Number.isFinite(source.blinkL) ? source.blinkL : source.blink, 0),
  blinkR: clamp(Number.isFinite(source.blinkR) ? source.blinkR : source.blink, 0),
  mouthOpen: clamp(source.mouthOpen, 0),
  breathingAmplitude: clamp(source.breathingAmplitude, 0)
});

/** [pivot, scale, drop, opacity], matching AndroidLayeredRigPose.expression. */
export function layeredRigExpression(
  { source, side }: Pick<Layer, "source" | "side">,
  { mouth, eyes }: LayeredRigAnchors,
  pose: LayeredRigPreviewPose
): [number, number, number, number] {
  if (source === "mouth") return [mouth[1], 0.13 + 0.87 * pose.mouthOpen, 0, 1];
  if (side) {
    const blink = side === "L" ? pose.blinkL : pose.blinkR;
    const { lashLine, lashDrop } = eyes[side];
    if (source === "eyewhite" || source === "irides") {
      return [lashLine[1], 1 - blink * 0.94, 0, 1 - clamp((blink - 0.78) / 0.22, 0)];
    }
    if (source === "eyelash") return [lashLine[1] - lashDrop, 1 - blink * 0.68, blink * lashDrop, 1];
  }
  return [0, 1, 0, 1];
}

export const layeredRigBreathingOffset = (seconds: number, amplitude: number) =>
  Number.isFinite(seconds) ? Math.sin((seconds % 4.8) * (2 * Math.PI / 4.8)) * amplitude * 1.5 : 0;

// Verbatim port of AndroidLayeredRigGlesRenderer's GLSL ES 3.00 shaders.
export const layeredRigVertexShader = `#version 300 es
precision highp float;
layout(location = 0) in vec2 position;
layout(location = 1) in vec2 uv;
uniform vec4 frame;
uniform vec2 face;
uniform vec2 neck;
uniform vec3 pose;
uniform vec3 layer;
uniform vec4 expression;
uniform float breathe;
uniform vec4 sway;
out vec2 texCoord;

void main() {
    vec2 p = position;
    p.y = expression.x + (p.y - expression.x) * expression.y + expression.z;
    float headWeight = layer.x;
    float depth = layer.y;
    float height = clamp((neck.y - position.y) / (neck.y - face.y), 0.0, 1.5);
    float lateral = clamp((p.x - face.x) / 78.0, -1.3, 1.3);
    float influence = mix(0.56, 1.0, smoothstep(0.0, 1.15, height));
    p.x += pose.x * headWeight * influence * (1.9 + 5.4 * depth - 2.7 * lateral * lateral);
    p.y += pose.y * headWeight * influence * (2.1 + 4.0 * depth - 1.7 * height * height);
    p.y += pose.x * headWeight * lateral * height * 1.2;
    float roll = pose.z * headWeight;
    float c = cos(roll), s = sin(roll);
    p = neck + mat2(c, s, -s, c) * (p - neck);
    p.y += breathe * layer.z * (1.0 - smoothstep(neck.y, neck.y + 280.0, position.y));
    if (any(notEqual(sway.xy, vec2(0.0)))) {
        float t = clamp((position.y - sway.z) * sway.w, 0.0, 1.0);
        p.xy += sway.xy * (t * t * (3.0 - 2.0 * t));
    }
    vec2 normalized = (p - frame.xy) / frame.zw;
    gl_Position = vec4(normalized * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
    texCoord = uv;
}`;

export const layeredRigFragmentShader = `#version 300 es
precision highp float;
in vec2 texCoord;
uniform sampler2D art;
uniform vec4 expression;
out vec4 color;

void main() {
    color = texture(art, texCoord) * expression.w;
}`;

export interface LayeredRigRenderer {
  draw(pose: LayeredRigPreviewPose, seconds: number, sway?: LayeredRigSway): boolean;
  dispose(releaseContext: boolean): void;
}

/**
 * Returns null on any WebGL2 failure so the caller keeps its <img>. `textures` are premultiplied
 * images keyed by the layer's PNG file name.
 */
export function createLayeredRigRenderer(
  canvas: HTMLCanvasElement,
  model: LayeredRigPreviewModel,
  textures: ReadonlyMap<string, TexImageSource>
): LayeredRigRenderer | null {
  let gl: WebGL2RenderingContext | null = null;
  const cleanups: (() => void)[] = [];
  const dispose = (releaseContext: boolean) => {
    if (!gl) return;
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.useProgram(null);
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
    if (releaseContext) gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  try {
    const context = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false });
    if (!context || context.isContextLost()) return null;
    gl = context;
    const own = <T,>(value: T | null, remove: (value: T) => void): T => {
      if (!value) throw new Error("WebGL2 allocation failed.");
      cleanups.push(() => remove(value));
      return value;
    };

    const program = own(context.createProgram(), (value) => context.deleteProgram(value));
    for (const [type, code] of [
      [context.VERTEX_SHADER, layeredRigVertexShader],
      [context.FRAGMENT_SHADER, layeredRigFragmentShader]
    ] as const) {
      const shader = own(context.createShader(type), (value) => context.deleteShader(value));
      context.shaderSource(shader, code);
      context.compileShader(shader);
      context.attachShader(program, shader);
    }
    context.linkProgram(program);
    if (!context.getProgramParameter(program, context.LINK_STATUS)) throw new Error("WebGL2 link failed.");
    context.useProgram(program);
    const uniform = (name: string) => context.getUniformLocation(program, name);
    const poseUniform = uniform("pose"), breatheUniform = uniform("breathe");
    const layerUniform = uniform("layer"), expressionUniform = uniform("expression");
    const swayUniform = uniform("sway");
    context.uniform1i(uniform("art"), 0);
    context.uniform2f(uniform("face"), ...(model.anchors.face as [number, number]));
    context.uniform2f(uniform("neck"), ...(model.anchors.neck as [number, number]));
    context.uniform4f(uniform("frame"), 0, 0, model.width, model.height);
    context.activeTexture(context.TEXTURE0);

    const layers = model.drawOrder.map((id) => {
      const layer = model.layers.find((candidate) => candidate.id === id)!;
      const { rect, vertices, triangles } = layer;
      const interleaved = new Float32Array(vertices.length * 2);
      for (let i = 0; i < vertices.length; i += 2) {
        const x = vertices[i], y = vertices[i + 1];
        interleaved.set([x, y, (x - rect.x) / rect.width, (y - rect.y) / rect.height], i * 2);
      }
      const vao = own(context.createVertexArray(), (value) => context.deleteVertexArray(value));
      context.bindVertexArray(vao);
      const buffer = () => own(context.createBuffer(), (value) => context.deleteBuffer(value));
      context.bindBuffer(context.ARRAY_BUFFER, buffer());
      context.bufferData(context.ARRAY_BUFFER, interleaved, context.STATIC_DRAW);
      for (const location of [0, 1]) {
        context.enableVertexAttribArray(location);
        context.vertexAttribPointer(location, 2, context.FLOAT, false, 16, location * 8);
      }
      context.bindBuffer(context.ELEMENT_ARRAY_BUFFER, buffer());
      context.bufferData(context.ELEMENT_ARRAY_BUFFER, new Uint16Array(triangles), context.STATIC_DRAW);
      const texture = own(context.createTexture(), (value) => context.deleteTexture(value));
      context.bindTexture(context.TEXTURE_2D, texture);
      context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR);
      context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
      context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
      context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
      const source = textures.get(layer.texture);
      if (!source) throw new Error("A layered rig texture is missing.");
      context.texImage2D(context.TEXTURE_2D, 0, context.RGBA, context.RGBA, context.UNSIGNED_BYTE, source);
      return {
        layer, vao, texture, count: triangles.length,
        followsBreath: layer.headWeight > 0 || layer.source === "topwear" || layer.source === "handwear" ? 1 : 0
      };
    });
    if (context.getError() !== context.NO_ERROR) throw new Error("WebGL2 setup failed.");

    return {
      draw(pose, seconds, sway) {
        if (context.isContextLost()) return false;
        try {
          context.viewport(0, 0, canvas.width, canvas.height);
          context.clearColor(0, 0, 0, 0);
          context.clear(context.COLOR_BUFFER_BIT);
          context.enable(context.BLEND);
          context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
          context.useProgram(program);
          context.uniform3f(poseUniform, pose.headYaw, pose.headPitch, pose.headRoll * Math.PI / 36);
          context.uniform1f(breatheUniform, layeredRigBreathingOffset(seconds, pose.breathingAmplitude));
          for (const { layer, vao, texture, count, followsBreath } of layers) {
            context.uniform3f(layerUniform, layer.headWeight, layer.depth, followsBreath);
            context.uniform4f(expressionUniform, ...layeredRigExpression(layer, model.anchors, pose));
            if (sway) {
              context.uniform4f(swayUniform, ...computeLayeredRigLayerSway(layer, model.anchors, sway));
            } else {
              context.uniform4f(swayUniform, 0, 0, 0, 0);
            }
            context.bindTexture(context.TEXTURE_2D, texture);
            context.bindVertexArray(vao);
            context.drawElements(context.TRIANGLES, count, context.UNSIGNED_SHORT, 0);
          }
          return context.getError() === context.NO_ERROR;
        } catch {
          // A throw inside the frame loop would escape React; report it so the still image returns.
          return false;
        }
      },
      dispose
    };
  } catch {
    dispose(!canvas.isConnected);
    return null;
  }
}

export interface LayeredRigWebGlPreviewProps {
  source: LayeredRigSource;
  model?: LayeredRigPreviewModel;
  poseOverride?: LayeredRigPreviewPose;
  onStatus?: (status: "loading" | "ready" | "failed") => void;
  files?: readonly LayeredRigPackageFile[];
  previewUri: string;
}

type PreviewMotion = { current: LayeredRigSecondaryMotion | null };

export function startLayeredRigPreviewFrames(
  renderer: LayeredRigRenderer,
  pose: LayeredRigPreviewPose,
  motion: PreviewMotion,
  onDraw: (drawn: boolean) => void
) {
  const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let frame: number | null = null;
  const draw = () => {
    frame = null;
    const reduced = media?.matches;
    const hidden = document.hidden;
    if (reduced || hidden) motion.current = null;
    if (hidden) return;
    const milliseconds = performance.now();
    if (!reduced) {
      motion.current = advanceLayeredRigSecondaryMotion(
        motion.current ?? createLayeredRigSecondaryMotion(), pose, Math.trunc(milliseconds * 1000)
      );
    }
    const breathing = !reduced && pose.breathingAmplitude > 0;
    const drawn = renderer.draw(pose, breathing ? milliseconds / 1000 : 0, motion.current?.sway);
    if (!drawn) motion.current = null;
    onDraw(drawn);
    if (drawn && (breathing || motion.current?.settled === false)) {
      frame = window.requestAnimationFrame(draw);
    }
  };
  const cancel = () => {
    if (frame !== null) window.cancelAnimationFrame(frame);
    frame = null;
  };
  const refresh = () => {
    cancel();
    draw();
  };
  refresh();
  media?.addEventListener("change", refresh);
  document.addEventListener("visibilitychange", refresh);
  return () => {
    cancel();
    media?.removeEventListener("change", refresh);
    document.removeEventListener("visibilitychange", refresh);
  };
}

// Keyed by package so a failure or a stale texture never carries over to another rig.
const LayeredRigWebGlPreview = (props: LayeredRigWebGlPreviewProps) => <PosedRig key={props.source.packageId} {...props} />;

export default LayeredRigWebGlPreview;

const PosedRig = ({ source, files, previewUri, poseOverride, onStatus, model: verified }: LayeredRigWebGlPreviewProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const motion = useRef<LayeredRigSecondaryMotion | null>(null);
  const [renderer, setRenderer] = useState<LayeredRigRenderer | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => onStatus?.(status), [status, onStatus]);
  const failed = status === "failed";

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!files || !canvas || typeof createImageBitmap !== "function") {
      setStatus("failed");
      return;
    }
    let cancelled = false;
    let created: LayeredRigRenderer | null = null;
    const onContextLost = () => {
      motion.current = null;
      setStatus("failed");
    };
    canvas.addEventListener("webglcontextlost", onContextLost);

    const load = async () => {
      const model = verified ?? readLayeredRigPreviewModel(files);
      if (!model) throw new Error("The layered rig package is incomplete.");
      await withLayeredRigBitmaps(model, files, (bitmaps) => {
        if (cancelled) return;
        created = createLayeredRigRenderer(canvas, model, bitmaps);
        if (!created) throw new Error("WebGL2 is unavailable.");
        setRenderer(created);
      });
    };
    void load().catch(() => {
      if (!cancelled) setStatus("failed");
    });

    return () => {
      cancelled = true;
      motion.current = null;
      canvas.removeEventListener("webglcontextlost", onContextLost);
      // Browsers cap live contexts; release only once the canvas has really left the page.
      created?.dispose(!canvas.isConnected);
      setRenderer(null);
    };
  }, [files, verified]);

  const { headYaw, headPitch, headRoll, blinkL, blinkR, mouthOpen, breathingAmplitude } =
    poseOverride ?? createLayeredRigPreviewPose(source);
  useLayoutEffect(() => {
    if (!renderer || failed) return undefined;
    return startLayeredRigPreviewFrames(
      renderer,
      { headYaw, headPitch, headRoll, blinkL, blinkR, mouthOpen, breathingAmplitude },
      motion,
      (drawn) => setStatus(drawn ? "ready" : "failed")
    );
  }, [renderer, failed, headYaw, headPitch, headRoll, blinkL, blinkR, mouthOpen, breathingAmplitude]);

  const ready = status === "ready" && !!files;
  return (
    <>
      {ready ? null : <img className="layered-rig-stage-image" src={previewUri} alt="レイヤーリグのプレビュー" />}
      {!files || failed ? null : (
        <canvas
          ref={canvasRef}
          className="layered-rig-stage-image layered-rig-stage-canvas"
          width={768}
          height={768}
          data-ready={ready}
          role="img"
          aria-label="レイヤーリグのプレビュー"
          aria-hidden={ready ? undefined : true}
        />
      )}
    </>
  );
};
