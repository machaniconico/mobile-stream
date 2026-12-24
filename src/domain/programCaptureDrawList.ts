import { toRenderGraph, type SceneDocument, type RenderGraphRuntime, type SourceKind } from "./scene";

export type ProgramCaptureFrame = { scene: SceneDocument; runtime: RenderGraphRuntime };
type Size = { width: number; height: number };
type DrawOp =
  | { op: "fill"; color: string }
  | {
      op: "source";
      sourceId: string;
      kind: SourceKind;
      rect: Size & { x: number; y: number };
      opacity: number;
      rotationDeg: number;
    };
export const isProgramCaptureDrawableUri = (uri: unknown): uri is string =>
  typeof uri === "string" && (uri.startsWith("data:image/") || uri.startsWith("blob:"));

export function createProgramCaptureDrawList(
  { scene, runtime }: ProgramCaptureFrame,
  { width, height }: Size,
  nodes = toRenderGraph(scene, runtime)
): DrawOp[] {
  const visible = new Set(nodes.map((node) => node.id));
  const list: DrawOp[] = [{ op: "fill", color: "#000000" }];
  for (const { id, kind, transform: t } of scene.sources) {
    if (!visible.has(id)) continue;
    list.push({
      op: "source",
      sourceId: id,
      kind,
      rect: {
        x: Math.round(t.x * width),
        y: Math.round(t.y * height),
        width: Math.round(t.width * width),
        height: Math.round(t.height * height)
      },
      opacity: Math.max(0, Math.min(1, t.opacity)),
      rotationDeg: t.rotation
    });
  }
  return list;
}
