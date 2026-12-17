#include "vrm_mtoon.glsl"

#ifdef MTOON_OUTLINE_VERTEX
void materialVertex(inout MaterialVertexInputs material) {
    material.outlineCoverage = vec4(0.0);
    highp vec3 normal = material.worldNormal;
    highp float normalLengthSquared = dot(normal, normal);
    if (normalLengthSquared <= 1e-12) {
        return;
    }
    normal *= inversesqrt(normalLengthSquared);

    bool legacy = materialParams.outlineLegacy > 0.5;
    highp vec4 widthTexel = textureLod(
        materialParams_outlineWidthMultiplyMap, mtoonBaseUv(material.uv0), 0.0);
    highp float mask = clamp(legacy ? widthTexel.r : widthTexel.g, 0.0, 1.0);
    highp float width = materialParams.outlineWidthFactor * mask;
    if (width <= 0.0) {
        return;
    }
    if (materialParams.outlineScreenMode < 0.5) {
        material.worldPosition.xyz += normal * width;
        material.outlineCoverage = vec4(mask);
        return;
    }

    highp vec4 clip = getClipFromWorldMatrix() * material.worldPosition;
    if (clip.w <= 1e-5) {
        return;
    }
    highp vec3 viewNormal = mat3(getViewFromWorldMatrix()) * normal;
    highp vec2 direction = viewNormal.xy;
    highp float distanceScale = clip.w;
    if (legacy) {
        direction = (getClipFromViewMatrix() * vec4(viewNormal, 0.0)).xy;
        distanceScale = min(clip.w, materialParams.outlineScaledMaxDistance);
        width *= clamp(1.0 - abs(viewNormal.z), 0.0, 1.0);
    }
    highp float directionLengthSquared = dot(direction, direction);
    if (directionLengthSquared <= 1e-12 || width <= 0.0 || distanceScale <= 0.0) {
        return;
    }
    direction *= inversesqrt(directionLengthSquared);

    highp vec4 resolution = getResolution();
    highp float inverseAspect = resolution.y / max(resolution.x, 1.0);
    clip.xy += direction * vec2(inverseAspect, 1.0) * (2.0 * width * distanceScale);
    highp vec4 world = getWorldFromClipMatrix() * clip;
    if (abs(world.w) > 1e-5) {
        material.worldPosition = world / world.w;
        material.outlineCoverage = vec4(mask);
    }
}
#else
vec4 evaluateMToonOutline() {
    if (variable_outlineCoverage.x <= 0.0) {
        discard;
    }

    vec3 litRGB;
    vec3 rimRGB;
    vec3 emissionRGB;
    float baseAlpha;
    evaluateMToonShading(litRGB, rimRGB, emissionRGB, baseAlpha);
    vec3 lighting = litRGB;
    if (materialParams.outlineLegacy <= 0.5) {
        lighting = litRGB + rimRGB + emissionRGB;
    }
    vec3 outline = materialParams.outlineColorFactor
        * mix(vec3(1.0), lighting, materialParams.outlineLightingMixFactor);
    return vec4(outline, baseAlpha);
}
#endif
