import type { AvatarIllustrationPreviewMesh, AvatarIllustrationPreviewPoseInput } from "../domain/avatarIllustrationMesh";
import type { AvatarMotion } from "../domain/scene";

/** Texture cap: the preview stage is small, and there are no mipmaps to hide heavy minification. */
export const stillImageMeshTextureLimit = 1024;

export interface StillImageMeshTexture {
  source: TexImageSource;
  width: number;
  height: number;
}

export interface StillImageMeshRenderer {
  draw(mesh: AvatarIllustrationPreviewMesh): boolean;
  dispose(releaseContext: boolean): void;
}

const finite = (value: number | undefined): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const clamp01 = (value: number | undefined): number => Math.max(0, Math.min(1, finite(value)));

/**
 * Tracked per-eye channels win outright: `blink` is often their average, which would half-close a winking eye's
 * partner. Idle (both zero) or unusable channels leave the shared / manual blink in charge.
 */
const resolvePreviewBlinks = (motion: AvatarMotion, blink: number): { leftBlink: number; rightBlink: number } => {
  const { leftEyeSquint: left, rightEyeSquint: right } = motion;
  const hasIndependentEyes =
    typeof left === "number" &&
    typeof right === "number" &&
    Number.isFinite(left) &&
    Number.isFinite(right) &&
    (left > 0 || right > 0 || Math.abs(left - right) > 1e-6);
  return hasIndependentEyes
    ? { leftBlink: clamp01(left), rightBlink: clamp01(right) }
    : { leftBlink: clamp01(blink), rightBlink: clamp01(blink) };
};

export const createStillImageMeshPreviewPose = (
  motion: AvatarMotion,
  blink: number,
  mouthOpen: number
): AvatarIllustrationPreviewPoseInput => ({
  // Same yaw / warp weighting as the CSS skew (7deg / 4.5deg) that the mesh replaces.
  headYaw: finite(motion.headYaw) + finite(motion.meshWarp) * (4.5 / 7),
  headPitch: motion.headPitch,
  ...resolvePreviewBlinks(motion, blink),
  mouthOpen: finite(mouthOpen),
  mouthDeform: finite(motion.mouthDeform),
  sway: motion.hairSway,
  depthTilt: motion.depthTilt
});

export const computeAspectFit = (
  frameWidth: number,
  frameHeight: number,
  imageWidth: number,
  imageHeight: number
): { x: number; y: number; width: number; height: number } => {
  const scale = Math.min(frameWidth / imageWidth, frameHeight / imageHeight);
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  return { x: (frameWidth - width) / 2, y: (frameHeight - height) / 2, width, height };
};

/** Resolves to null whenever the image cannot be used as a texture; the caller keeps its <img>. */
export const loadStillImageMeshTexture = (
  uri: string,
  createImage: () => HTMLImageElement = () => new window.Image()
): Promise<StillImageMeshTexture | null> =>
  new Promise((resolve) => {
    try {
      const image = createImage();
      if (/^https?:/i.test(uri.trim())) {
        image.crossOrigin = "anonymous";
      }
      image.onload = () => {
        try {
          const { naturalWidth, naturalHeight } = image;
          if (!(naturalWidth > 0 && naturalHeight > 0)) {
            resolve(null);
            return;
          }
          const scale = Math.min(1, stillImageMeshTextureLimit / Math.max(naturalWidth, naturalHeight));
          if (scale === 1) {
            resolve({ source: image, width: naturalWidth, height: naturalHeight });
            return;
          }
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(naturalHeight * scale));
          const context = canvas.getContext("2d");
          context?.drawImage(image, 0, 0, canvas.width, canvas.height);
          resolve(context ? { source: canvas, width: naturalWidth, height: naturalHeight } : null);
        } catch {
          resolve(null);
        }
      };
      image.onerror = () => resolve(null);
      image.src = uri;
    } catch {
      resolve(null);
    }
  });

const vertexShaderSource = `
attribute vec2 a_position;
attribute vec2 a_uv;
varying vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;

const fragmentShaderSource = `
precision mediump float;
uniform sampler2D u_texture;
varying vec2 v_uv;
void main() {
  gl_FragColor = texture2D(u_texture, v_uv);
}`;

/** Indexed WebGL1 draw of one RGBA texture. Returns null when the graphics path is unavailable. */
export const createStillImageMeshRenderer = (
  canvas: HTMLCanvasElement,
  texture: StillImageMeshTexture
): StillImageMeshRenderer | null => {
  // Replaced once a context exists; frees whatever had been allocated when initialization gives up.
  let release = (): void => {};
  const abandon = (): null => {
    try {
      release();
    } catch {
      // The context is already unusable; the caller still gets null.
    }
    return null;
  };
  try {
    const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: true });
    if (!gl || gl.isContextLost()) {
      return null;
    }
    let program: WebGLProgram | null = null;
    let textureHandle: WebGLTexture | null = null;
    const shaders: WebGLShader[] = [];
    const buffers: (WebGLBuffer | null)[] = [];
    release = () => {
      // Unbind first: WebGL defers deleting a program, buffer or texture that is still bound.
      try {
        gl.useProgram?.(null);
        gl.bindBuffer?.(gl.ARRAY_BUFFER, null);
        gl.bindBuffer?.(gl.ELEMENT_ARRAY_BUFFER, null);
        gl.bindTexture?.(gl.TEXTURE_2D, null);
      } catch {
        // Deletion below still runs so handles are not leaked.
      }
      buffers.forEach((buffer) => gl.deleteBuffer(buffer));
      gl.deleteTexture(textureHandle);
      shaders.forEach((shader) => gl.deleteShader(shader));
      gl.deleteProgram(program);
    };
    const createBuffer = () => {
      const buffer = gl.createBuffer();
      buffers.push(buffer);
      return buffer;
    };

    program = gl.createProgram();
    if (!program) {
      return abandon();
    }
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertexShaderSource],
      [gl.FRAGMENT_SHADER, fragmentShaderSource]
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) {
        return abandon();
      }
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      return abandon();
    }
    gl.useProgram(program);

    const positionBuffer = createBuffer();
    const uvBuffer = createBuffer();
    const indexBuffer = createBuffer();
    textureHandle = gl.createTexture();
    const positionLocation = gl.getAttribLocation(program, "a_position");
    const uvLocation = gl.getAttribLocation(program, "a_uv");
    if (positionLocation < 0 || uvLocation < 0) {
      return abandon();
    }

    gl.bindTexture(gl.TEXTURE_2D, textureHandle);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
    // Non-power-of-two images require clamped, mipmap-free sampling in WebGL1.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texture.source);
    if (gl.getError() !== gl.NO_ERROR) {
      return abandon();
    }

    const bindAttribute = (buffer: WebGLBuffer | null, location: number, data: Float32Array) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
    };

    return {
      draw(mesh) {
        try {
          if (gl.isContextLost() || canvas.width <= 0 || canvas.height <= 0) {
            return false;
          }
          const fit = computeAspectFit(canvas.width, canvas.height, texture.width, texture.height);
          const clip = new Float32Array(mesh.positions.length);
          for (let offset = 0; offset < clip.length; offset += 2) {
            clip[offset] = ((fit.x + mesh.positions[offset] * fit.width) / canvas.width) * 2 - 1;
            clip[offset + 1] = 1 - ((fit.y + mesh.positions[offset + 1] * fit.height) / canvas.height) * 2;
          }
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          bindAttribute(positionBuffer, positionLocation, clip);
          bindAttribute(uvBuffer, uvLocation, mesh.identityPositions);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.DYNAMIC_DRAW);
          gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
          // WebGL reports most draw failures through the error flag rather than by throwing.
          return gl.getError() === gl.NO_ERROR;
        } catch {
          return false;
        }
      },
      dispose(releaseContext) {
        release();
        if (releaseContext) {
          gl.getExtension("WEBGL_lose_context")?.loseContext();
        }
      }
    };
  } catch {
    return abandon();
  }
};
