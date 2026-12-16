import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

export const repoRoot = fileURLToPath(new URL("../", import.meta.url));
export const manifestPath = "materials/vrm_mtoon_manifest.json";
export const filamentVersion = "1.71.6";
export const materialAbiVersion = 71;
const variants = ["opaque", "masked", "fade"];
const backendDirectories = {
  opengl: "android/app/src/main/assets/materials",
  metal: "ios/MobileLiveCasterBroadcastUpload/Materials"
};
const shaderTags = { opengl: "MAT_GLSL", metal: "MAT_METL" };
export const backends = Object.keys(backendDirectories);
export const matcFlags = Object.fromEntries(backends.map((backend) => [backend, ["-p", "mobile", "-a", backend]]));
const sourcePaths = ["materials/vrm_mtoon.glsl", ...variants.map((variant) => `materials/vrm_mtoon_${variant}.mat`)];
export const outputs = backends.flatMap((backend) => variants.map((variant) => ({
  path: `${backendDirectories[backend]}/vrm_mtoon_${variant}.filamat`,
  variant,
  backend
})));

// Filament 1.71.6 backend enums (DriverEnums.h) as written by MaterialInterfaceBlockChunk.cpp.
export const uniformTypes = { BOOL: 0, FLOAT: 4, FLOAT2: 5, FLOAT3: 6, FLOAT4: 7, INT: 8, MAT3: 16 };
export const precisions = { LOW: 0, MEDIUM: 1, HIGH: 2, DEFAULT: 3 };
export const samplerTypes = { SAMPLER_2D: 0, SAMPLER_2D_ARRAY: 1, SAMPLER_CUBEMAP: 2, SAMPLER_EXTERNAL: 3 };
export const samplerFormats = { INT: 0, UINT: 1, FLOAT: 2, SHADOW: 3 };
const lastSamplerDescriptorType = 25; // DescriptorType::SAMPLER_EXTERNAL
const lastDescriptorType = 28; // DescriptorType::INPUT_ATTACHMENT
const maxDescriptorCount = 64; // DriverEnums.h, per descriptor set
const { FLOAT, FLOAT3, FLOAT4, MAT3 } = uniformTypes;
const { HIGH, DEFAULT } = precisions;
// Typed declarations from materials/vrm_mtoon_{opaque,masked,fade}.mat that every package must carry.
export const requiredUniforms = {
  baseColorFactor: [FLOAT4, DEFAULT],
  shadeColorFactor: [FLOAT3, DEFAULT],
  emissiveFactor: [FLOAT3, DEFAULT],
  matcapFactor: [FLOAT3, DEFAULT],
  parametricRimColorFactor: [FLOAT3, DEFAULT],
  shadingParams: [FLOAT4, DEFAULT],
  rimParams: [FLOAT4, DEFAULT],
  lightDirection: [FLOAT3, DEFAULT],
  lightColor: [FLOAT3, DEFAULT],
  ambientSkyColor: [FLOAT3, DEFAULT],
  ambientGroundColor: [FLOAT3, DEFAULT],
  baseColorUvMatrix: [MAT3, DEFAULT],
  emissiveUvMatrix: [MAT3, DEFAULT],
  normalScale: [FLOAT, HIGH]
};
export const requiredSamplers = [
  "baseColorMap", "shadeMultiplyMap", "shadingShiftMap", "emissiveMap", "rimMultiplyMap", "matcapMap", "normalMap"
];

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function sourceDigests(root) {
  return Object.fromEntries(sourcePaths.map((path) => [path, sha256(readMaterialFile(root, path))]));
}

export function verifyVrmMtoonMaterials({ root = repoRoot, selectedBackends = backends } = {}) {
  const manifest = JSON.parse(readMaterialFile(root, manifestPath).toString("utf8"));
  if (manifest?.filamentVersion !== filamentVersion || manifest.materialAbiVersion !== materialAbiVersion
      || !isDeepStrictEqual(manifest.matcFlags, matcFlags)) {
    throw new Error(`${manifestPath}: unexpected Filament version, material ABI, or compiler flags`);
  }

  const sources = sourceDigests(root);
  for (const [path, digest] of Object.entries(sources)) {
    if (manifest.sources?.[path] !== digest) {
      throw new Error(`${path}: source SHA-256 mismatch`);
    }
  }
  if (!isDeepStrictEqual(manifest.sources, sources)) {
    throw new Error(`${manifestPath}: unexpected source entries`);
  }

  if (!Array.isArray(manifest.outputs) || manifest.outputs.length !== outputs.length) {
    throw new Error(`${manifestPath}: expected exactly ${outputs.length} output entries`);
  }
  const records = new Map(manifest.outputs.map((record) => [record?.path, record]));
  for (const { path, variant, backend } of outputs) {
    const record = records.get(path);
    if (record?.variant !== variant || record.backend !== backend
        || !Number.isSafeInteger(record.sizeBytes) || record.sizeBytes <= 0
        || typeof record.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(record.sha256)) {
      throw new Error(`${manifestPath}: missing or invalid record for ${path}`);
    }
  }

  for (const backend of selectedBackends) {
    const directory = backendDirectories[backend];
    const expected = outputs.filter((output) => output.backend === backend);
    const expectedNames = new Set(expected.map((output) => basename(output.path)));
    assertMaterialPath(root, directory, "directory");
    for (const entry of readdirSync(join(root, directory), { recursive: true, withFileTypes: true })) {
      if (entry.name.toLowerCase().endsWith(".filamat")
          && (entry.parentPath !== join(root, directory) || !expectedNames.has(entry.name))) {
        throw new Error(`${directory}: unexpected .filamat file ${entry.name}`);
      }
    }
    for (const output of expected) {
      const bytes = readMaterialFile(root, output.path);
      validateMaterialPackage(bytes, output);
      const record = records.get(output.path);
      if (bytes.length !== record.sizeBytes || sha256(bytes) !== record.sha256) {
        throw new Error(`${output.path}: package byte length or SHA-256 mismatch`);
      }
    }
  }
  return manifest;
}

export function validateMaterialPackage(bytes, { path, variant, backend }) {
  const fail = (message) => {
    throw new Error(`${path}: ${message}`);
  };
  const chunks = new Map();
  let lastTag;
  let offset = 0;
  while (offset < bytes.length) {
    if (bytes.length - offset < 12) {
      fail("truncated chunk header or trailing bytes");
    }
    // Filament stores its eight-character integer tags in little-endian order.
    const tag = Buffer.from(bytes.subarray(offset, offset + 8)).reverse().toString("latin1");
    const size = bytes.readUInt32LE(offset + 8);
    const start = offset + 12;
    if (size > bytes.length - start) {
      fail(`truncated ${tag} chunk payload`);
    }
    if (chunks.has(tag)) {
      fail(`duplicate ${tag} chunk`);
    }
    chunks.set(tag, bytes.subarray(start, start + size));
    lastTag = tag;
    offset = start + size;
  }

  if (lastTag !== "MAT_CRC " || chunks.get(lastTag).length !== 4) {
    fail("missing final MAT_CRC chunk or trailing bytes");
  }
  if (!chunks.get("MAT_NAME")?.equals(Buffer.from(`vrm_mtoon_${variant}\0`))) {
    fail(`material name mismatch (expected vrm_mtoon_${variant})`);
  }
  const version = chunks.get("MAT_VERS");
  if (version?.length !== 4 || version.readUInt32LE() !== materialAbiVersion) {
    fail(`material ABI mismatch (expected ${materialAbiVersion})`);
  }
  // MAT_SMDL stores a bitmask. The mobile-only compiler output sets bit 1.
  const shaderModels = chunks.get("MAT_SMDL");
  if (shaderModels?.length !== 4 || shaderModels.readUInt32LE() !== 2) {
    fail("shader platform mismatch (expected mobile only)");
  }
  if (!chunks.get(shaderTags[backend])?.length || !chunks.get("DIC_TEXT")?.length
      || backends.some((other) => other !== backend && chunks.has(shaderTags[other]))
      || !chunks.get("MAT_CPRM")?.equals(Buffer.from(`${matcFlags[backend].join(" ")}\0`))) {
    fail(`shader backend mismatch (expected ${backend})`);
  }
  try {
    validateMaterialParameters(chunks.get("MAT_UIB "), chunks.get("MAT_SIB "), chunks.get("MAT_DSLI"));
  } catch (error) {
    fail(error.message);
  }
}

// MAT_UIB: cstring block name, u64 count, then per field cstring name, u64 array size,
// u8 UniformType, u8 Precision, u8 associatedSampler.
// MAT_SIB: cstring block name, u64 count, then per sampler cstring name, u8 binding,
// u8 SamplerType, u8 SamplerFormat, u8 Precision, u8 filterable, u8 multisample, cstring transformName.
export function parseInterfaceBlock(bytes, tag) {
  if (!bytes) {
    throw new Error(`missing ${tag} chunk`);
  }
  let offset = 0;
  const need = (count) => {
    if (bytes.length - offset < count) {
      throw new Error(`truncated ${tag} chunk`);
    }
  };
  const string = () => {
    const end = bytes.indexOf(0, offset);
    if (end < 0) {
      throw new Error(`truncated ${tag} chunk`);
    }
    const value = bytes.subarray(offset, end).toString("latin1");
    offset = end + 1;
    return value;
  };
  const u8 = () => {
    need(1);
    return bytes[offset++];
  };
  const u64 = () => {
    need(8);
    const value = bytes.readBigUInt64LE(offset);
    offset += 8;
    return value;
  };
  const block = string();
  const count = u64();
  if (count > BigInt(bytes.length)) {
    throw new Error(`truncated ${tag} chunk`);
  }
  const fields = new Map();
  for (let index = 0n; index < count; index++) {
    const name = string();
    const field = tag === "MAT_UIB"
      ? { arraySize: u64(), type: u8(), precision: u8(), associatedSampler: u8() }
      : { binding: u8(), type: u8(), format: u8(), precision: u8(), filterable: u8(), multisample: u8(),
        transformName: string() };
    if (fields.has(name)) {
      throw new Error(`duplicate ${tag} field ${name}`);
    }
    fields.set(name, field);
  }
  if (offset !== bytes.length) {
    throw new Error(`trailing bytes in ${tag} chunk`);
  }
  return { block, fields };
}

// ABI 71 MAT_DSLI is the per-material layout (MaterialDescriptorSetLayoutChunk::flatten).
// u8 descriptor count, then u8 type, u8 stage flags, u8 binding, u8 flags, u16 array count.
function parseMaterialSamplerBindings(bytes) {
  if (!bytes) {
    throw new Error("missing MAT_DSLI chunk");
  }
  const count = bytes[0];
  const recordSize = 6;
  if (!count || count > maxDescriptorCount || bytes.length !== 1 + count * recordSize) {
    throw new Error("invalid MAT_DSLI descriptor count or chunk length");
  }
  const bindings = new Set();
  const samplerBindings = new Set();
  for (let offset = 1; offset < bytes.length; offset += recordSize) {
    const type = bytes[offset];
    const binding = bytes[offset + 2];
    if (type > lastDescriptorType || binding >= maxDescriptorCount) {
      throw new Error(`MAT_DSLI has invalid descriptor type ${type} or binding ${binding}`);
    }
    if (bindings.has(binding)) {
      throw new Error(`MAT_DSLI has duplicate binding ${binding}`);
    }
    bindings.add(binding);
    if (type <= lastSamplerDescriptorType) {
      samplerBindings.add(binding);
    }
  }
  return samplerBindings;
}

export function validateMaterialParameters(uibBytes, sibBytes, dsliBytes) {
  const uib = parseInterfaceBlock(uibBytes, "MAT_UIB");
  const sib = parseInterfaceBlock(sibBytes, "MAT_SIB");
  if (uib.block !== "MaterialParams" || sib.block !== "MaterialParams") {
    throw new Error("unexpected material parameter block name");
  }
  for (const [name, [type, precision]] of Object.entries(requiredUniforms)) {
    const field = uib.fields.get(name);
    if (!field) {
      throw new Error(`MAT_UIB missing parameter ${name}`);
    }
    if (field.type !== type || field.precision !== precision || field.arraySize !== 0n) {
      throw new Error(`MAT_UIB parameter ${name} has unexpected type, precision, or array size`);
    }
  }
  const samplerBindings = parseMaterialSamplerBindings(dsliBytes);
  const bindings = new Set();
  for (const [name, sampler] of sib.fields) {
    if (!Object.values(precisions).includes(sampler.precision)) {
      throw new Error(`MAT_SIB parameter ${name} has invalid precision ${sampler.precision}`);
    }
    if (bindings.has(sampler.binding)) {
      throw new Error(`MAT_SIB parameter ${name} has duplicate binding ${sampler.binding}`);
    }
    if (sampler.binding === 0 || !samplerBindings.has(sampler.binding)) {
      throw new Error(`MAT_SIB parameter ${name} has invalid sampler binding ${sampler.binding}`);
    }
    bindings.add(sampler.binding);
  }
  for (const name of requiredSamplers) {
    const field = sib.fields.get(name);
    if (!field) {
      throw new Error(`MAT_SIB missing parameter ${name}`);
    }
    if (field.type !== samplerTypes.SAMPLER_2D || field.format !== samplerFormats.FLOAT || field.multisample !== 0) {
      throw new Error(`MAT_SIB parameter ${name} is not a float sampler2d`);
    }
  }
}

function readMaterialFile(root, path) {
  assertMaterialPath(root, path, "file");
  return readFileSync(join(root, path));
}

function assertMaterialPath(root, path, kind) {
  const segments = path.split("/");
  let current = root;
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    const needsDirectory = index < segments.length - 1 || kind === "directory";
    if (!(needsDirectory ? stat?.isDirectory() : stat?.isFile())) {
      throw new Error(`${path}: expected a regular ${kind} (missing path or invalid entry at ${current})`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    verifyVrmMtoonMaterials();
    console.log(`VRM MToon materials passed offline verification (${outputs.length} packages).`);
  } catch (error) {
    console.error(`VRM MToon materials verification failed: ${error.message}`);
    process.exitCode = 1;
  }
}
