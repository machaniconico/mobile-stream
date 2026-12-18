import { LAYERED_RIG_LAYER_IDS, validateLayeredRigPackage, type LAYERED_RIG_ERROR_CODES } from "../domain/layeredRigPackageContract";
import type { LayeredRigAnchors, LayeredRigPackageFile, LayeredRigRect } from "../domain/layeredRigPackageWriter";

export type Layer = {
  id: string;
  source: string;
  side: "L" | "R" | null;
  texture: string;
  rect: LayeredRigRect;
  headWeight: number;
  depth: number;
  vertices: number[];
  triangles: number[];
};
export type LayeredRigPreviewModel = {
  width: number;
  height: number;
  anchors: LayeredRigAnchors;
  drawOrder: string[];
  layers: Layer[];
};

export class LayeredRigContractError extends Error {
  constructor(readonly code: typeof LAYERED_RIG_ERROR_CODES[number]) {
    super(code);
  }
}

/**
 * Accepts only packages that pass the shared v1 contract (so meshes fit Uint16 indices and every texture
 * exists). validateLayeredRigPackage is the single acceptance boundary, matching the native renderers.
 */
export function inspectLayeredRigPackage(files: readonly LayeredRigPackageFile[]) {
  const entries = files.map(({ name, bytes }) => ({
    name, kind: "file" as const, byteLength: bytes.length, head: bytes.subarray(0, 33)
  }));
  const rigJson = files.find((file) => file.name === "rig.json")?.bytes ?? null;
  const validation = validateLayeredRigPackage({ entries, rigJson });
  if (!validation.ok) throw new LayeredRigContractError(validation.code);
  const model = JSON.parse(new TextDecoder().decode(rigJson!)) as LayeredRigPreviewModel;
  const parts = LAYERED_RIG_LAYER_IDS.map(id => {
    const { rect, vertices } = model.layers.find(layer => layer.id === id)!;
    return { id, width: rect.width, height: rect.height, vertices: vertices.length / 2 };
  });
  const summary = {
    width: model.width, height: model.height, parts,
    vertices: parts.reduce((total, part) => total + part.vertices, 0)
  };
  return { model, summary };
}

export type LayeredRigPreviewAsset = ReturnType<typeof inspectLayeredRigPackage>;

export function readLayeredRigPreviewModel(files: readonly LayeredRigPackageFile[]) {
  try {
    return inspectLayeredRigPackage(files).model;
  } catch {
    return null;
  }
}

/**
 * Decodes each texture once and closes every bitmap after `use`. It waits for all decodes to settle,
 * so one that resolves after a sibling has already rejected is still closed.
 */
export async function withLayeredRigBitmaps(
  model: LayeredRigPreviewModel,
  files: readonly LayeredRigPackageFile[],
  use: (bitmaps: ReadonlyMap<string, ImageBitmap>) => void,
  signal?: AbortSignal
): Promise<void> {
  signal?.throwIfAborted();
  const bitmaps = new Map<string, ImageBitmap>();
  try {
    const textures = [...new Set(model.layers.map((layer) => layer.texture))];
    const results = await Promise.allSettled(textures.map(async (texture) => {
      const file = files.find((candidate) => candidate.name === texture)!;
      bitmaps.set(texture, await createImageBitmap(new Blob([file.bytes], { type: "image/png" }), {
        premultiplyAlpha: "premultiply",
        colorSpaceConversion: "none"
      }));
    }));
    signal?.throwIfAborted();
    if (results.some((result) => result.status === "rejected")) {
      throw new Error("A layered rig texture could not be decoded.");
    }
    use(bitmaps);
  } finally {
    for (const bitmap of bitmaps.values()) bitmap.close();
  }
}

export async function restoreLayeredRigStill(
  model: LayeredRigPreviewModel, files: LayeredRigPackageFile[], signal?: AbortSignal
) {
  const canvas = document.createElement("canvas");
  canvas.width = model.width;
  canvas.height = model.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");
  context.globalCompositeOperation = "source-over";
  await withLayeredRigBitmaps(model, files, bitmaps => {
    for (const id of model.drawOrder) {
      const { rect, texture } = model.layers.find(layer => layer.id === id)!;
      const image = bitmaps.get(texture)!;
      if (image.width !== rect.width || image.height !== rect.height) throw new Error("Invalid texture size");
      context.drawImage(image, rect.x, rect.y);
    }
  }, signal);
  signal?.throwIfAborted();
  const uri = canvas.toDataURL("image/png");
  if (!/^data:image\/png;base64,.+/.test(uri)) throw new Error("Invalid preview");
  return uri;
}
