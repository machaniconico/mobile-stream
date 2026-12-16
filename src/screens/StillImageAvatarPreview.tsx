import { useEffect, useRef, useState } from "react";
import {
  createCertifiedAvatarIllustrationPreviewMesh,
  type AvatarIllustrationPreviewPoseInput
} from "../domain/avatarIllustrationMesh";
import type { AvatarIllustrationRig } from "../domain/scene";
import {
  createStillImageMeshRenderer,
  loadStillImageMeshTexture,
  type StillImageMeshRenderer,
  type StillImageMeshTexture
} from "../app/webStillImageMeshPreview";

export interface StillImageAvatarPreviewProps {
  imageUri: string;
  rig: AvatarIllustrationRig;
  pose: AvatarIllustrationPreviewPoseInput;
  /** Transform of the plain <img> path, including skew and scale. */
  imageTransform: string;
  /** Whole-avatar translation and roll only; the mesh consumes the local deformation. */
  meshTransform: string;
  transformOrigin: string;
}

export const StillImageAvatarPreview = (props: StillImageAvatarPreviewProps) =>
  props.rig.deformationMode === "mesh-v1" ? (
    // Keyed by image so a failure or a stale texture never carries over to another picture.
    <MeshAvatarPreview key={props.imageUri} {...props} />
  ) : (
    <div
      className="avatar-visual still-image"
      style={{ transform: props.imageTransform, transformOrigin: props.transformOrigin }}
    >
      <img src={props.imageUri} alt="" />
    </div>
  );

const MeshAvatarPreview = ({
  imageUri,
  rig,
  pose,
  imageTransform,
  meshTransform,
  transformOrigin
}: StillImageAvatarPreviewProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<StillImageMeshRenderer | null>(null);
  const [texture, setTexture] = useState<StillImageMeshTexture | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [, setResizeRevision] = useState(0);
  const failed = status === "failed";

  useEffect(() => {
    let cancelled = false;
    void loadStillImageMeshTexture(imageUri).then((loaded) => {
      if (cancelled) return;
      if (loaded) setTexture(loaded);
      else setStatus("failed");
    });
    return () => {
      cancelled = true;
    };
  }, [imageUri]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !texture || failed) return undefined;
    const renderer = createStillImageMeshRenderer(canvas, texture);
    if (!renderer) {
      setStatus("failed");
      return undefined;
    }
    rendererRef.current = renderer;
    const onContextLost = () => setStatus("failed");
    canvas.addEventListener("webglcontextlost", onContextLost);
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(() => setResizeRevision((value) => value + 1)) : null;
    observer?.observe(canvas);
    return () => {
      observer?.disconnect();
      canvas.removeEventListener("webglcontextlost", onContextLost);
      rendererRef.current = null;
      // Browsers cap live contexts; release only once the canvas has really left the page.
      renderer.dispose(!canvas.isConnected);
    };
  }, [texture, failed]);

  // Runs after every render: pose, rig and size all feed the same cheap redraw.
  useEffect(() => {
    const canvas = canvasRef.current;
    const renderer = rendererRef.current;
    if (!canvas || !renderer) return;
    const pixelRatio = window.devicePixelRatio || 1;
    const width = Math.min(2048, Math.round(canvas.clientWidth * pixelRatio));
    const height = Math.min(2048, Math.round(canvas.clientHeight * pixelRatio));
    if (width <= 0 || height <= 0) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const mesh = createCertifiedAvatarIllustrationPreviewMesh(rig, pose);
    setStatus(renderer.draw(mesh) ? "ready" : "failed");
  });

  const ready = status === "ready";
  return (
    <div
      className="avatar-visual still-image"
      style={{ transform: ready ? meshTransform : imageTransform, transformOrigin }}
    >
      {ready ? null : <img src={imageUri} alt="" />}
      {failed ? null : (
        <canvas ref={canvasRef} className="still-image-mesh-canvas" data-ready={ready} aria-hidden="true" />
      )}
    </div>
  );
};
