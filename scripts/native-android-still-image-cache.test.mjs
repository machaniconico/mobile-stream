import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("Android native still-image cache", () => {
  const workspace = resolve(import.meta.dirname, "..");
  const compositor = readFileSync(
    join(
      workspace,
      "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidSceneCompositor.kt",
    ),
    "utf8",
  );
  const cache = readFileSync(
    join(
      workspace,
      "android/app/src/main/java/com/mobilelivecaster/streaming/SynchronizedByteLruCache.kt",
    ),
    "utf8",
  );
  const illustrationMesh = readFileSync(
    join(
      workspace,
      "android/app/src/main/java/com/mobilelivecaster/streaming/AvatarIllustrationMesh.kt",
    ),
    "utf8",
  );
  const canvasGeometry = readFileSync(
    join(
      workspace,
      "android/app/src/main/java/com/mobilelivecaster/streaming/AvatarIllustrationCanvasGeometry.kt",
    ),
    "utf8",
  );
  const canvasRenderingTest = readFileSync(
    join(
      workspace,
      "android/app/src/test/java/com/mobilelivecaster/streaming/AndroidSceneCompositorCanvasRenderingTest.kt",
    ),
    "utf8",
  );

  it("wires bounded cached decoding, freshness metadata, and EXIF correction", () => {
    expect(compositor).toContain("STILL_IMAGE_CACHE_MAX_BYTES = 32L * 1024L * 1024L");
    expect(compositor).toContain("SynchronizedByteLruCache<StillImageCacheKey, Bitmap>");
    expect(compositor).toContain("stillImageBitmapCache.getOrPut(cacheKey)");
    expect(compositor).toContain("inJustDecodeBounds = true");
    expect(compositor).toContain("inPreferredConfig = Bitmap.Config.ARGB_8888");
    expect(compositor).toContain("ExifInterface(input).getAttributeInt(");
    expect(compositor).toContain("applyExifOrientation(decoded, orientation)");
    expect(compositor).toContain("OpenableColumns.SIZE");
    expect(compositor).toContain('cursor.getColumnIndex("last_modified")');
    expect(compositor).toContain("cacheKey = metadata.lastModifiedMillis?.let");
    expect(compositor).toContain("stillImageBitmapCache.clear()");
  });

  it("keeps published bitmaps alive and applies eye/mouth-only rig motion", () => {
    expect(cache).not.toContain(".recycle()");
    expect(compositor).toContain(
      "abs(motion.meshWarp) + motion.depthTilt + motion.eyeSquint + motion.leftEyeSquint +",
    );
    expect(compositor).toContain("motion.rightEyeSquint + motion.mouthDeform +");
    expect(compositor).toContain("published bitmaps are never recycled here");
    expect(compositor).not.toContain("/ sliceCount + 1).coerceAtMost(bitmap.height)");
  });

  it("wires mesh-v1 payloads to a bounded normalized bitmap mesh", () => {
    expect(compositor).toContain('optString("rigDeformationMode", "slices-v1")');
    expect(compositor).toContain('optInt("rigMeshColumns", 8).coerceIn(4, 16)');
    expect(compositor).toContain('optInt("rigMeshRows", 16).coerceIn(8, 32)');
    expect(compositor).toContain('optDouble("leftEyeSquint", eyeSquint.toDouble())');
    expect(compositor).toContain('optDouble("rightEyeSquint", eyeSquint.toDouble())');
    expect(compositor).toContain('node.payload.has("eyeSquint")');
    expect(compositor).toContain("(leftEyeSquint + rightEyeSquint) * 0.5f");
    expect(compositor).toContain('motion.rig.deformationMode == "mesh-v1"');
    expect(compositor).toContain("AvatarIllustrationMesh.generate(");
    expect(compositor).toContain("pixelVertices[offset] *= bitmap.width.toFloat()");
    expect(compositor).toContain("pixelVertices[offset + 1] *= bitmap.height.toFloat()");
    expect(compositor).toContain(
      "canvas.drawBitmapMesh(bitmap, mesh.columns, mesh.rows, pixelVertices, 0, null, 0, paint)",
    );
    expect(compositor).toContain("createIllustrationSliceBitmap(bitmap, motion)");
    expect(illustrationMesh).toContain("val vertexColumns = columns + 1");
    expect(illustrationMesh).toContain("val compactDistance = max(0.0, 1.0 - radiusSquared)");
    expect(illustrationMesh).toContain("private const val SAFETY_SCALE_STEP = 0.8");
    expect(illustrationMesh).toContain("MIN_TRIANGLE_AREA_RATIO = 0.25f");
    expect(illustrationMesh).toContain("MAX_DISPLACEMENT = 0.04f");
  });

  it("draws direct-publisher PNGTuber deformation into the final Canvas without a rigged bitmap", () => {
    expect(compositor).toContain('if (node.kind == "pngtuber")');
    expect(compositor).toContain("val bitmap = createPngTuberSourceBitmap(context, node, stillImageEvidence)");
    expect(compositor).toContain("val motion = requireNotNull(pngTuberMotion)");
    expect(compositor).toContain("createCanvasPngTuberDeformation(bitmap, motion)");
    expect(compositor).toContain("AvatarIllustrationCanvasGeometry.aspectFitOverlayTransform(");
    expect(compositor).toContain("aspectFitSourceWidth = bitmap.width");
    expect(compositor).toContain("aspectFitSourceHeight = bitmap.height");
    expect(compositor).not.toContain('"pngtuber" -> createPngTuberBitmap(context, node, stillImageEvidence)');
    expect(compositor).toContain("AvatarIllustrationCanvasGeometry.mapMeshVertices(");
    expect(compositor).toContain("deformation.canvasVertices");
    expect(compositor).toContain("canvas.clipRect(destination)");
    expect(compositor).toContain("canvas.drawBitmapMesh(");
    expect(compositor).toContain("Canvas.VertexMode.TRIANGLES");
    expect(compositor).toContain("canvas.drawVertices(");
    expect(compositor).toContain("deformation.sourceTextureVertices");
    expect(compositor).toContain("fun shaderForOpacity(opacity: Float): Shader");
    expect(compositor).toContain("ComposeShader(");
    expect(compositor).toContain("PorterDuff.Mode.DST_IN");
    expect(compositor).not.toContain("deformation.mappings.forEach { mapping ->");
    const directBuilder = compositor.match(
      /private fun createCanvasPngTuberDeformation[\s\S]*?private fun illustrationRigIntensity/,
    )?.[0] ?? "";
    expect(directBuilder).not.toContain("Bitmap.createBitmap");
    expect(canvasGeometry).toContain("outputVertices: FloatArray");
    expect(canvasGeometry).toContain("expectedVertexValueCountLong");
    expect(canvasGeometry).toContain("expectedVertexValueCountLong > Int.MAX_VALUE");
    expect(canvasGeometry).toContain("normalizedVertices.size.toLong() != expectedVertexValueCountLong");
    expect(canvasGeometry).toContain("fun createSliceMappings(");
    expect(canvasGeometry).toContain("fun createSliceVertexBatch(");
    expect(canvasGeometry).toContain("fun mapSliceVertices(");
    expect(canvasRenderingTest).toContain("GraphicsMode.Mode.NATIVE");
    expect(canvasRenderingTest).toContain("directMeshMatchesBakedReferenceWithRotationOpacityAndClipping");
    expect(canvasRenderingTest).toContain("directLegacySlicesMatchBakedReferenceWithoutSeamsOrEscapedPixels");
    expect(canvasRenderingTest).toContain("directDeformationMatchesBakedReferenceInsideFadeLayer");
    expect(canvasRenderingTest).toContain("directLegacySlicesPreserveTransparencyTransformOpacityAndFade");
    expect(canvasRenderingTest).toContain("AndroidSceneCompositor.createIllustrationSliceBitmap(source, motion)");
    expect(canvasRenderingTest).toContain("comparisonRegion: Rect");
    expect(canvasRenderingTest).toContain("maxChannelDifference");
    expect(canvasRenderingTest).toContain("comparison accepted a completely missing direct slice render");
    expect(canvasRenderingTest).toContain("comparison accepted a direct slice render that ignored opacity");
    expect(canvasRenderingTest).toContain("assertNoForegroundOutside(actual, destination)");
    expect(canvasRenderingTest).toContain("assertNoHorizontalSliceSeams(actual, destination, mappings)");
  });
});
