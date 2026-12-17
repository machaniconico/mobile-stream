import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  manifestPath,
  outputs,
  parseInterfaceBlock,
  precisions,
  repoRoot,
  requiredSamplers,
  requiredUniforms,
  samplerTypes,
  sha256,
  uniformTypes,
  validateMaterialParameters,
  verifyVrmMtoonMaterials
} from "./verify-vrm-mtoon-materials.mjs";

const glOpaque = outputs.find(({ backend, variant }) => backend === "opengl" && variant === "opaque").path;
const glMasked = outputs.find(({ backend, variant }) => backend === "opengl" && variant === "masked").path;
const metalOpaque = outputs.find(({ backend, variant }) => backend === "metal" && variant === "opaque").path;
const outlineOutputs = outputs.filter(({ variant }) => variant.startsWith("outline_"));
const glOutline = outlineOutputs.find(({ backend, variant }) => backend === "opengl" && variant === "outline_opaque").path;
const metalOutline = outlineOutputs.find(({ backend, variant }) => backend === "metal" && variant === "outline_opaque").path;
const outlineUniformNames = [
  "outlineColorFactor", "outlineLightingMixFactor", "outlineWidthFactor", "outlineScreenMode", "outlineLegacy",
  "outlineScaledMaxDistance"
];
const widthSampler = "outlineWidthMultiplyMap";

function chunk(bytes, tag) {
  let offset = 0;
  while (offset < bytes.length) {
    const size = bytes.readUInt32LE(offset + 8);
    if (Buffer.from(bytes.subarray(offset, offset + 8)).reverse().toString("latin1") === tag) {
      return { start: offset + 12, bytes: bytes.subarray(offset + 12, offset + 12 + size) };
    }
    offset += 12 + size;
  }
  throw new Error(`no ${tag}`);
}

const cstring = (value) => Buffer.from(`${value}\0`, "latin1");
const u64 = (value) => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
};

function syntheticUib(overrides = {}) {
  const fields = { ...requiredUniforms, ...overrides };
  const entries = Object.entries(fields).filter(([, value]) => value);
  return Buffer.concat([cstring("MaterialParams"), u64(entries.length), ...entries.flatMap(([name, [type, precision]]) =>
    [cstring(name), u64(0), Buffer.from([type, precision, 0])])]);
}

function syntheticSib(overrides = {}) {
  const fields = { ...Object.fromEntries(requiredSamplers.map((name) => [name, samplerTypes.SAMPLER_2D])), ...overrides };
  const entries = Object.entries(fields).filter(([, value]) => value !== undefined);
  return Buffer.concat([cstring("MaterialParams"), u64(entries.length), ...entries.flatMap(([name, type], index) =>
    [cstring(name), Buffer.from([index + 1, type, 2, precisions.DEFAULT, 1, 0]), cstring("")])]);
}

function syntheticDsli(samplerCount = requiredSamplers.length) {
  const uniformBuffer = [26, 3, 0, 1, 0, 0];
  const samplers = Array.from({ length: samplerCount }, (_, index) => [0, 2, index + 1, 0, 0, 0]);
  return Buffer.from([samplerCount + 1, ...uniformBuffer, ...samplers.flat()]);
}

describe("VRM MToon material parameter declarations", () => {
  it("parses every checked-in package with normalScale as high-precision float and normalMap as sampler2d", () => {
    for (const { path, variant } of outputs) {
      const bytes = readFileSync(join(repoRoot, path));
      const uib = parseInterfaceBlock(chunk(bytes, "MAT_UIB ").bytes, "MAT_UIB");
      const sib = parseInterfaceBlock(chunk(bytes, "MAT_SIB ").bytes, "MAT_SIB");
      expect(uib.fields.get("normalScale")).toMatchObject({ type: uniformTypes.FLOAT, precision: precisions.HIGH });
      expect(sib.fields.get("normalMap")).toMatchObject({ type: samplerTypes.SAMPLER_2D, format: 2 });
      expect(() => validateMaterialParameters(
        chunk(bytes, "MAT_UIB ").bytes, chunk(bytes, "MAT_SIB ").bytes, chunk(bytes, "MAT_DSLI").bytes,
        variant.startsWith("outline_")
      )).not.toThrow();
    }
  });

  it("accepts synthetic chunks with the full required table", () => {
    expect(() => validateMaterialParameters(syntheticUib(), syntheticSib(), syntheticDsli())).not.toThrow();
  });

  it("rejects outline parameters in a surface material", () => {
    const uib = syntheticUib({ outlineColorFactor: [uniformTypes.FLOAT3, precisions.DEFAULT] });
    const sib = syntheticSib({ [widthSampler]: samplerTypes.SAMPLER_2D });
    expect(() => validateMaterialParameters(uib, syntheticSib(), syntheticDsli()))
      .toThrow(/MAT_UIB unexpected outline parameter outlineColorFactor/);
    expect(() => validateMaterialParameters(syntheticUib(), sib, syntheticDsli()))
      .toThrow(/MAT_SIB unexpected outline parameter outlineWidthMultiplyMap/);
  });

  it("rejects a missing normalScale", () => {
    expect(() => validateMaterialParameters(syntheticUib({ normalScale: null }), syntheticSib(), syntheticDsli()))
      .toThrow(/MAT_UIB missing parameter normalScale/);
  });

  it.each([
    ["INT", [uniformTypes.INT, precisions.HIGH]],
    ["float2", [uniformTypes.FLOAT2, precisions.HIGH]],
    ["default-precision float", [uniformTypes.FLOAT, precisions.DEFAULT]]
  ])("rejects normalScale declared as %s", (_, declaration) => {
    expect(() => validateMaterialParameters(syntheticUib({ normalScale: declaration }), syntheticSib(), syntheticDsli()))
      .toThrow(/MAT_UIB parameter normalScale has unexpected type/);
  });

  it("rejects a missing normalMap", () => {
    expect(() => validateMaterialParameters(syntheticUib(), syntheticSib({ normalMap: undefined }), syntheticDsli()))
      .toThrow(/MAT_SIB missing parameter normalMap/);
  });

  it.each([
    ["samplerCubemap", samplerTypes.SAMPLER_CUBEMAP],
    ["sampler2dArray", samplerTypes.SAMPLER_2D_ARRAY],
    ["samplerExternal", samplerTypes.SAMPLER_EXTERNAL]
  ])("rejects normalMap declared as %s", (_, type) => {
    expect(() => validateMaterialParameters(syntheticUib(), syntheticSib({ normalMap: type }), syntheticDsli()))
      .toThrow(/MAT_SIB parameter normalMap is not a float sampler2d/);
  });

  it("rejects truncated and missing interface chunks", () => {
    const uib = syntheticUib();
    const sib = syntheticSib();
    const dsli = syntheticDsli();
    expect(() => validateMaterialParameters(uib.subarray(0, -1), sib, dsli)).toThrow(/truncated MAT_UIB chunk/);
    expect(() => validateMaterialParameters(uib, sib.subarray(0, -3), dsli)).toThrow(/truncated MAT_SIB chunk/);
    expect(() => validateMaterialParameters(uib.subarray(0, 20), sib, dsli)).toThrow(/truncated MAT_UIB chunk/);
    expect(() => validateMaterialParameters(undefined, sib, dsli)).toThrow(/missing MAT_UIB chunk/);
    expect(() => validateMaterialParameters(Buffer.concat([uib, Buffer.from([0])]), sib, dsli))
      .toThrow(/trailing bytes in MAT_UIB chunk/);
  });

  it("rejects a missing, truncated, or oversized descriptor layout chunk", () => {
    const uib = syntheticUib();
    const sib = syntheticSib();
    const dsli = syntheticDsli();
    expect(() => validateMaterialParameters(uib, sib, undefined)).toThrow(/missing MAT_DSLI chunk/);
    expect(() => validateMaterialParameters(uib, sib, dsli.subarray(0, -1)))
      .toThrow(/invalid MAT_DSLI descriptor count or chunk length/);
    expect(() => validateMaterialParameters(uib, sib, Buffer.concat([dsli, Buffer.from([0])])))
      .toThrow(/invalid MAT_DSLI descriptor count or chunk length/);
  });

  it("rejects extra samplers and descriptors", () => {
    const dsli = syntheticDsli(requiredSamplers.length + 1);
    const sib = syntheticSib({ extraMap: samplerTypes.SAMPLER_2D });
    expect(() => validateMaterialParameters(syntheticUib(), sib, dsli)).toThrow(/unexpected sampler or descriptor count/);
    expect(() => validateMaterialParameters(syntheticUib(), syntheticSib(), dsli))
      .toThrow(/unexpected sampler or descriptor count/);
  });
});

describe("VRM MToon material verifier", () => {
  let root;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "verify-vrm-mtoon-test-"));
    const manifest = JSON.parse(readFileSync(join(repoRoot, manifestPath), "utf8"));
    for (const path of [manifestPath, ...Object.keys(manifest.sources), ...outputs.map(({ path }) => path)]) {
      const destination = join(root, path);
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(join(repoRoot, path), destination);
    }
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function rejectMutation(path, mutate, message) {
    const file = join(root, path);
    const manifestFile = join(root, manifestPath);
    const bytes = readFileSync(file);
    mutate(bytes);
    writeFileSync(file, bytes);
    const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
    Object.assign(manifest.outputs.find((record) => record.path === path), { sha256: sha256(bytes) });
    writeFileSync(manifestFile, JSON.stringify(manifest));
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(message);
    copyFileSync(join(repoRoot, path), file);
    copyFileSync(join(repoRoot, manifestPath), manifestFile);
  }

  it("accepts the checked-in sources and twelve compiler-generated packages", () => {
    const records = verifyVrmMtoonMaterials({ root }).outputs;
    expect(records).toHaveLength(12);
    expect(records.filter(({ variant }) => variant.startsWith("outline_"))).toHaveLength(6);
  });

  it("forces opaque alpha in the OPAQUE material", () => {
    const source = readFileSync(join(root, "materials/vrm_mtoon_opaque.mat"), "utf8");
    expect(source).toMatch(/material\.baseColor\s*=\s*vec4\(\s*color\.rgb\s*,\s*1\.0\s*\)\s*;/);
  });

  it("rejects a truncated package", () => {
    const path = join(root, glOpaque);
    writeFileSync(path, readFileSync(path).subarray(0, -1));
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/truncated MAT_CRC/);
  });

  it("rejects trailing bytes", () => {
    const path = join(root, glOpaque);
    writeFileSync(path, Buffer.concat([readFileSync(path), Buffer.from([0])]));
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/trailing bytes/);
  });

  it("rejects swapped OpenGL and Metal packages of the same variant", () => {
    const gl = readFileSync(join(root, glOpaque));
    copyFileSync(join(root, metalOpaque), join(root, glOpaque));
    writeFileSync(join(root, metalOpaque), gl);
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/shader backend mismatch \(expected opengl\)/);
  });

  it("rejects swapped OpenGL and Metal outline packages of the same variant", () => {
    copyFileSync(join(root, metalOutline), join(root, glOutline));
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/shader backend mismatch \(expected opengl\)/);
  });

  it("rejects a package with a different material name", () => {
    copyFileSync(join(root, glMasked), join(root, glOpaque));
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/material name mismatch/);
  });

  it("rejects a surface package in an outline slot", () => {
    copyFileSync(join(root, glOpaque), join(root, glOutline));
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/material name mismatch \(expected vrm_mtoon_outline_opaque\)/);
  });

  it("rejects a package with a different ABI version", () => {
    const path = join(root, glOpaque);
    const bytes = readFileSync(path);
    expect(bytes.subarray(0, 8).toString()).toBe("SREV_TAM");
    bytes.writeUInt32LE(70, 12);
    writeFileSync(path, bytes);
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/material ABI mismatch/);
  });

  it("rejects corruption even when package framing is intact", () => {
    rejectMutation(glOpaque, (bytes) => { bytes[bytes.length - 1] ^= 1; }, /MAT_CRC mismatch/);
  });

  it.each(["vrm_mtoon.glsl", "vrm_mtoon_outline.glsl", "vrm_mtoon_outline_fade.mat"])("rejects a stale %s source hash", (name) => {
    const path = join(root, "materials", name);
    writeFileSync(path, readFileSync(path, "utf8") + "\n");
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(`${name}: source SHA-256 mismatch`);
  });

  it("rejects a stale outline package hash", () => {
    const manifestFile = join(root, manifestPath);
    const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
    manifest.outputs.find(({ path }) => path === metalOutline).sha256 = "0".repeat(64);
    writeFileSync(manifestFile, JSON.stringify(manifest));
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/outline_opaque\.filamat: package byte length or SHA-256 mismatch/);
  });

  it("rejects a missing package", () => {
    rmSync(join(root, metalOpaque));
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/vrm_mtoon_opaque\.filamat: expected a regular file/);
  });

  it("rejects an unexpected package", () => {
    const path = join(root, glOpaque);
    copyFileSync(path, join(dirname(path), "unexpected.filamat"));
    expect(() => verifyVrmMtoonMaterials({ root })).toThrow(/unexpected \.filamat file unexpected\.filamat/);
  });

  it.each([
    ["missing normalScale", "MAT_UIB ", (bytes, start) => {
      const at = bytes.indexOf("normalScale\0", start);
      bytes.write("normalScalX", at, "latin1");
    }, /MAT_UIB missing parameter normalScale/],
    ["mistyped normalScale", "MAT_UIB ", (bytes, start) => {
      const at = bytes.indexOf("normalScale\0", start) + "normalScale\0".length + 8;
      bytes[at] = uniformTypes.INT;
    }, /MAT_UIB parameter normalScale has unexpected type/],
    ["missing normalMap", "MAT_SIB ", (bytes, start) => {
      const at = bytes.indexOf("normalMap\0", start);
      bytes.write("normalMaX", at, "latin1");
    }, /MAT_SIB missing parameter normalMap/],
    ["mistyped normalMap", "MAT_SIB ", (bytes, start) => {
      const at = bytes.indexOf("normalMap\0", start) + "normalMap\0".length + 1;
      bytes[at] = samplerTypes.SAMPLER_CUBEMAP;
    }, /MAT_SIB parameter normalMap is not a float sampler2d/],
    ...[0, 255].map((binding) => [
      `normalMap binding ${binding}`, "MAT_SIB ", (bytes, start) => {
        const at = bytes.indexOf("normalMap\0", start) + "normalMap\0".length;
        bytes[at] = binding;
      }, new RegExp(`MAT_SIB parameter normalMap has invalid sampler binding ${binding}`)
    ]),
    ["duplicate normalMap binding", "MAT_SIB ", (bytes, start) => {
      const normalAt = bytes.indexOf("normalMap\0", start) + "normalMap\0".length;
      const baseAt = bytes.indexOf("baseColorMap\0", start) + "baseColorMap\0".length;
      bytes[normalAt] = bytes[baseAt];
    }, /MAT_SIB parameter normalMap has duplicate binding/],
    ["invalid normalMap precision", "MAT_SIB ", (bytes, start) => {
      const at = bytes.indexOf("normalMap\0", start) + "normalMap\0".length + 3;
      bytes[at] = 255;
    }, /MAT_SIB parameter normalMap has invalid precision 255/],
    ["a non-sampler descriptor at the normalMap binding", "MAT_DSLI", (bytes, start) => {
      const normalMapDescriptor = 1 + requiredSamplers.length * 6;
      bytes[start + normalMapDescriptor] = 26;
    }, /MAT_SIB parameter normalMap has invalid sampler binding 7/],
    ["a duplicate descriptor binding", "MAT_DSLI", (bytes, start) => {
      bytes[start + 1 + 6 + 2] = 0;
    }, /MAT_DSLI has duplicate binding 0/],
    ["an out-of-range descriptor binding", "MAT_DSLI", (bytes, start) => {
      bytes[start + 1 + 6 + 2] = 255;
    }, /MAT_DSLI has invalid descriptor type 0 or binding 255/]
  ])("rejects a package with %s even when the manifest hash matches", (_, tag, mutate, message) => {
    for (const { path } of outputs) {
      rejectMutation(path, (bytes) => mutate(bytes, chunk(bytes, tag).start), message);
    }
  });

  it.each([
    "MAT_FEAT", "MAT_SHAD", "MAT_VEDO", "MAT_CUMO", "MAT_DOSI", "MAT_DTES", "MAT_DWRI", "MAT_BLEN", "MAT_CSDP", "MAT_REQA"
  ])(
    "rejects an outline package with altered %s even when the manifest hash matches", (tag) => {
      for (const { path } of outlineOutputs) {
        rejectMutation(path, (bytes) => { chunk(bytes, tag).bytes[0] ^= 1; }, `${tag} mismatch`);
      }
    }
  );

  it.each(outlineUniformNames)("rejects a missing or mistyped %s in an outline package", (name) => {
    for (const { path } of outlineOutputs) {
      rejectMutation(path, (bytes) => {
        const payload = chunk(bytes, "MAT_UIB ").bytes;
        payload[payload.indexOf(cstring(name))] = "X".charCodeAt(0);
      }, `MAT_UIB missing parameter ${name}`);
      rejectMutation(path, (bytes) => {
        const payload = chunk(bytes, "MAT_UIB ").bytes;
        payload[payload.indexOf(cstring(name)) + name.length + 1 + 8] = uniformTypes.INT;
      }, `MAT_UIB parameter ${name} has unexpected type`);
    }
  });

  it.each(["outlineLightingMixFactor", "outlineWidthFactor", "outlineScaledMaxDistance"])(
    "rejects default precision for %s in an outline package", (name) => {
      for (const { path } of outlineOutputs) {
        rejectMutation(path, (bytes) => {
          const payload = chunk(bytes, "MAT_UIB ").bytes;
          payload[payload.indexOf(cstring(name)) + name.length + 1 + 8 + 1] = precisions.DEFAULT;
        }, `MAT_UIB parameter ${name} has unexpected type, precision, or array size`);
      }
    }
  );

  it("rejects a missing or mistyped width sampler in an outline package", () => {
    for (const { path } of outlineOutputs) {
      rejectMutation(path, (bytes) => {
        const payload = chunk(bytes, "MAT_SIB ").bytes;
        payload[payload.indexOf(cstring(widthSampler))] = "X".charCodeAt(0);
      }, `MAT_SIB missing parameter ${widthSampler}`);
      rejectMutation(path, (bytes) => {
        const payload = chunk(bytes, "MAT_SIB ").bytes;
        payload[payload.indexOf(cstring(widthSampler)) + widthSampler.length + 1 + 1] = samplerTypes.SAMPLER_CUBEMAP;
      }, `MAT_SIB parameter ${widthSampler} is not a float sampler2d`);
    }
  });

  it.each([0, 2, 3])("rejects width sampler stage flags %i in an outline package", (stages) => {
    for (const { path } of outlineOutputs) {
      rejectMutation(path, (bytes) => {
        const sib = parseInterfaceBlock(chunk(bytes, "MAT_SIB ").bytes, "MAT_SIB");
        const { binding } = sib.fields.get(widthSampler);
        const layout = chunk(bytes, "MAT_DSLI").bytes;
        for (let offset = 1; offset < layout.length; offset += 6) {
          if (layout[offset + 2] === binding) {
            layout[offset + 1] = stages;
          }
        }
      }, `MAT_DSLI ${widthSampler} must be a vertex-only sampler2d`);
    }
  });

  it.each([
    [0, 1, "type"], [1, 3, "stage"], [3, 1, "flags"], [4, 1, "array count"]
  ])("rejects an invalid sampler descriptor at byte %i with value %i (%s)", (fieldOffset, value) => {
    for (const { path } of outputs) {
      rejectMutation(path, (bytes) => {
        // The ABI's first sampler binding is baseColorMap.
        const layout = chunk(bytes, "MAT_DSLI").bytes;
        layout[1 + 6 + fieldOffset] = value;
      }, "MAT_DSLI baseColorMap must be a fragment-only sampler2d");
    }
  });

  it.each([
    [0, 27, "type"], [1, 2, "stage"], [2, 63, "binding"], [3, 0, "flags"], [4, 1, "array count"]
  ])("rejects an invalid uniform buffer descriptor at byte %i with value %i (%s)", (fieldOffset, value) => {
    for (const { path } of outputs) {
      rejectMutation(path, (bytes) => {
        chunk(bytes, "MAT_DSLI").bytes[1 + fieldOffset] = value;
      }, "MAT_DSLI binding 0 must be a dynamic uniform buffer for both shader stages");
    }
  });

  it.each([[glOutline, "MAT_GLSL"], [metalOutline, "MAT_METL"]])(
    "rejects a malformed shader chunk in %s even when the manifest hash matches", (path, tag) => {
      rejectMutation(path, (bytes) => {
        bytes.writeUInt32LE(0xffffffff, chunk(bytes, tag).start - 4);
      }, `truncated ${tag} chunk payload`);
      rejectMutation(path, (bytes) => {
        chunk(bytes, tag).bytes[0] ^= 1;
      }, "MAT_CRC mismatch");
    }
  );
});
