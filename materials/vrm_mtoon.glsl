highp vec2 mtoonBaseUv(highp vec2 uv) {
    return (materialParams.baseColorUvMatrix * vec3(uv, 1.0)).xy;
}

#ifndef MTOON_OUTLINE_VERTEX
// Tangent-space normal for material.normal. Zero scale skips the sample so an absent map
// can bind the linear white fallback. The common rescale keeps large scales finite.
highp vec3 mtoonTangentNormal() {
    highp float normalScale = materialParams.normalScale;
    // Normal maps require positive, unrotated Main UV scales. Blended expressions
    // can cross zero even when each authored scale is positive.
    if (normalScale == 0.0 || materialParams.baseColorUvMatrix[0][0] <= 0.0
            || materialParams.baseColorUvMatrix[1][1] <= 0.0) {
        return vec3(0.0, 0.0, 1.0);
    }
    highp vec2 baseUv = mtoonBaseUv(getUV0());
    highp vec3 raw = texture(materialParams_normalMap, baseUv).xyz * 2.0 - 1.0;
    highp float absScale = abs(normalScale);
    highp vec3 n = absScale > 1.0
        ? vec3(raw.xy * sign(normalScale), raw.z / absScale)
        : vec3(raw.xy * normalScale, raw.z);
    return dot(n, n) <= 1e-12 ? vec3(0.0, 0.0, 1.0) : n;
}

void evaluateMToonShading(out vec3 litRGB, out vec3 rimRGB, out vec3 emissionRGB, out float baseAlpha) {
    highp vec3 normal = getWorldNormalVector();
    highp vec3 view = getWorldViewVector();
    highp vec2 uv = getUV0();
    highp vec2 baseUv = mtoonBaseUv(uv);
    highp vec2 emissiveUv = (materialParams.emissiveUvMatrix * vec3(uv, 1.0)).xy;

    vec4 base = materialParams.baseColorFactor * texture(materialParams_baseColorMap, baseUv);
    vec3 shade = materialParams.shadeColorFactor * texture(materialParams_shadeMultiplyMap, baseUv).rgb;

    highp vec4 shadingParams = materialParams.shadingParams;
    highp float shift = shadingParams.x
        + texture(materialParams_shadingShiftMap, baseUv).r * shadingParams.z;
    highp float shading = dot(normal, materialParams.lightDirection) + shift;
    highp float toony = shadingParams.y;
    highp float halfWidth = 1.0 - toony;
    highp float shadeToLit = toony >= 1.0 - 1e-5
        ? step(0.0, shading)
        : clamp((shading + halfWidth) / (2.0 * halfWidth), 0.0, 1.0);
    vec3 directLight = materialParams.lightColor;

    vec3 sky = materialParams.ambientSkyColor;
    vec3 ground = materialParams.ambientGroundColor;
    vec3 rawGi = mix(ground, sky, 0.5 * normal.y + 0.5);
    vec3 meanGi = 0.5 * (ground + sky);
    vec3 gi = mix(rawGi, meanGi, shadingParams.w);
    vec3 lit = mix(shade, base.rgb, shadeToLit) * directLight + base.rgb * gi;

    highp vec4 rimParams = materialParams.rimParams;
    highp float fresnel = pow(
        clamp(1.0 - max(dot(normal, view), 0.0) + rimParams.y, 0.0, 1.0),
        max(rimParams.x, 1e-5));
    vec3 rim = fresnel * materialParams.parametricRimColorFactor;
    if (rimParams.w > 0.5) {
        highp vec3 up = abs(view.y) > 0.999 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
        highp vec3 right = normalize(cross(up, view));
        highp vec3 viewUp = cross(view, right);
        highp vec2 matcapUv = vec2(dot(right, normal), dot(viewUp, normal)) * 0.495 + 0.5;
        rim += materialParams.matcapFactor * texture(materialParams_matcapMap, matcapUv).rgb;
    }
    rim *= texture(materialParams_rimMultiplyMap, baseUv).rgb;
    rim *= mix(vec3(1.0), directLight + gi, rimParams.z);

    vec3 emission = materialParams.emissiveFactor * texture(materialParams_emissiveMap, emissiveUv).rgb;
    litRGB = lit;
    rimRGB = rim;
    emissionRGB = emission;
    baseAlpha = base.a;
}

vec4 evaluateMToon() {
    vec3 litRGB;
    vec3 rimRGB;
    vec3 emissionRGB;
    float baseAlpha;
    evaluateMToonShading(litRGB, rimRGB, emissionRGB, baseAlpha);
    return vec4(litRGB + rimRGB + emissionRGB, baseAlpha);
}
#endif
