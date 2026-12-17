import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { crc32 } from "node:zlib";

export const repoRoot = fileURLToPath(new URL("../", import.meta.url));
export const manifestPath = "materials/vrm_mtoon_manifest.json";
export const filamentVersion = "1.71.6";
export const materialAbiVersion = 71;
// Filament 1.71.6 BlendingMode values for opaque, masked and premultiplied transparent.
const blendingModes = { opaque: 0, masked: 3, fade: 1 };
const surfaceVariants = Object.keys(blendingModes);
const variants = [...surfaceVariants, ...surfaceVariants.map((variant) => `outline_${variant}`)];
const backendDirectories = {
  opengl: "android/app/src/main/assets/materials",
  metal: "ios/MobileLiveCasterBroadcastUpload/Materials"
};
const shaderTags = { opengl: "MAT_GLSL", metal: "MAT_METL" };
export const backends = Object.keys(backendDirectories);
export const matcFlags = Object.fromEntries(backends.map((backend) => [backend, ["-p", "mobile", "-a", backend]]));
const sourcePaths = [
  "materials/vrm_mtoon.glsl", "materials/vrm_mtoon_outline.glsl",
  ...variants.map((variant) => `materials/vrm_mtoon_${variant}.mat`)
];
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
const floatSamplerDescriptor = 0; // DescriptorType::SAMPLER_2D_FLOAT
const uniformBufferDescriptor = 26; // DescriptorType::UNIFORM_BUFFER
const vertexStage = 0x01;
const fragmentStage = 0x02;
const dynamicOffset = 0x01; // DescriptorFlags::DYNAMIC_OFFSET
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
const outlineUniforms = {
  outlineColorFactor: [FLOAT3, DEFAULT],
  outlineLightingMixFactor: [FLOAT, HIGH],
  outlineWidthFactor: [FLOAT, HIGH],
  outlineScreenMode: [FLOAT, DEFAULT],
  outlineLegacy: [FLOAT, DEFAULT],
  outlineScaledMaxDistance: [FLOAT, HIGH]
};
const outlineWidthSampler = "outlineWidthMultiplyMap";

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
  const outline = variant.startsWith("outline_");
  const surfaceVariant = outline ? variant.slice("outline_".length) : variant;
  // ABI 71 serializes these enum and bool chunks as single bytes.
  const renderState = {
    MAT_FEAT: 1,
    MAT_SHAD: 0, // Shading::UNLIT
    MAT_VEDO: 0, // VertexDomain::OBJECT
    MAT_CUMO: outline ? 1 : 2, // CullingMode::FRONT or BACK
    MAT_DOSI: outline ? 0 : 1,
    MAT_DTES: 1,
    MAT_DWRI: Number(surfaceVariant !== "fade"),
    MAT_BLEN: blendingModes[surfaceVariant],
    MAT_CSDP: Number(outline || surfaceVariant === "masked")
  };
  for (const [tag, value] of Object.entries(renderState)) {
    const chunk = chunks.get(tag);
    if (chunk?.length !== 1 || chunk[0] !== value) {
      fail(`${tag} mismatch (expected ${value})`);
    }
  }
  // VertexAttribute bits for POSITION, TANGENTS and UV0.
  const requiredAttributes = chunks.get("MAT_REQA");
  if (requiredAttributes?.length !== 4 || requiredAttributes.readUInt32LE() !== 0b1011) {
    fail("MAT_REQA mismatch (expected position, tangents and UV0)");
  }
  try {
    validateMaterialParameters(chunks.get("MAT_UIB "), chunks.get("MAT_SIB "), chunks.get("MAT_DSLI"), outline);
  } catch (error) {
    fail(error.message);
  }
  // MAT_CRC covers every byte preceding the final chunk header, including shaders and dictionary.
  if (chunks.get(lastTag).readUInt32LE() !== crc32(bytes.subarray(0, -16))) {
    fail("MAT_CRC mismatch");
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
function parseMaterialDescriptorBindings(bytes) {
  if (!bytes) {
    throw new Error("missing MAT_DSLI chunk");
  }
  const count = bytes[0];
  const recordSize = 6;
  if (!count || count > maxDescriptorCount || bytes.length !== 1 + count * recordSize) {
    throw new Error("invalid MAT_DSLI descriptor count or chunk length");
  }
  const bindings = new Map();
  for (let offset = 1; offset < bytes.length; offset += recordSize) {
    const type = bytes[offset];
    const binding = bytes[offset + 2];
    if (type > lastDescriptorType || binding >= maxDescriptorCount) {
      throw new Error(`MAT_DSLI has invalid descriptor type ${type} or binding ${binding}`);
    }
    if (bindings.has(binding)) {
      throw new Error(`MAT_DSLI has duplicate binding ${binding}`);
    }
    bindings.set(binding, {
      type, stages: bytes[offset + 1], flags: bytes[offset + 3], arrayCount: bytes.readUInt16LE(offset + 4)
    });
  }
  return bindings;
}

export function validateMaterialParameters(uibBytes, sibBytes, dsliBytes, outline = false) {
  const uib = parseInterfaceBlock(uibBytes, "MAT_UIB");
  const sib = parseInterfaceBlock(sibBytes, "MAT_SIB");
  if (uib.block !== "MaterialParams" || sib.block !== "MaterialParams") {
    throw new Error("unexpected material parameter block name");
  }
  const uniforms = outline ? { ...requiredUniforms, ...outlineUniforms } : requiredUniforms;
  for (const [name, [type, precision]] of Object.entries(uniforms)) {
    const field = uib.fields.get(name);
    if (!field) {
      throw new Error(`MAT_UIB missing parameter ${name}`);
    }
    if (field.type !== type || field.precision !== precision || field.arraySize !== 0n) {
      throw new Error(`MAT_UIB parameter ${name} has unexpected type, precision, or array size`);
    }
  }
  if (!outline) {
    for (const name of Object.keys(outlineUniforms)) {
      if (uib.fields.has(name)) {
        throw new Error(`MAT_UIB unexpected outline parameter ${name}`);
      }
    }
    if (sib.fields.has(outlineWidthSampler)) {
      throw new Error(`MAT_SIB unexpected outline parameter ${outlineWidthSampler}`);
    }
  }
  const descriptors = parseMaterialDescriptorBindings(dsliBytes);
  const bindings = new Set();
  for (const [name, sampler] of sib.fields) {
    if (!Object.values(precisions).includes(sampler.precision)) {
      throw new Error(`MAT_SIB parameter ${name} has invalid precision ${sampler.precision}`);
    }
    if (bindings.has(sampler.binding)) {
      throw new Error(`MAT_SIB parameter ${name} has duplicate binding ${sampler.binding}`);
    }
    const descriptor = descriptors.get(sampler.binding);
    if (sampler.binding === 0 || !descriptor || descriptor.type > lastSamplerDescriptorType) {
      throw new Error(`MAT_SIB parameter ${name} has invalid sampler binding ${sampler.binding}`);
    }
    bindings.add(sampler.binding);
  }
  const samplers = outline ? [...requiredSamplers, outlineWidthSampler] : requiredSamplers;
  for (const name of samplers) {
    const field = sib.fields.get(name);
    if (!field) {
      throw new Error(`MAT_SIB missing parameter ${name}`);
    }
    if (field.type !== samplerTypes.SAMPLER_2D || field.format !== samplerFormats.FLOAT || field.multisample !== 0) {
      throw new Error(`MAT_SIB parameter ${name} is not a float sampler2d`);
    }
    const descriptor = descriptors.get(field.binding);
    const vertexOnly = name === outlineWidthSampler;
    const stages = vertexOnly ? vertexStage : fragmentStage;
    if (descriptor.type !== floatSamplerDescriptor || descriptor.stages !== stages
        || descriptor.flags !== 0 || descriptor.arrayCount !== 0) {
      throw new Error(`MAT_DSLI ${name} must be a ${vertexOnly ? "vertex" : "fragment"}-only sampler2d`);
    }
  }
  if (sib.fields.size !== samplers.length || descriptors.size !== samplers.length + 1) {
    throw new Error(`unexpected sampler or descriptor count (expected ${samplers.length} samplers and one uniform buffer)`);
  }
  const uniformBuffer = descriptors.get(0);
  if (uniformBuffer?.type !== uniformBufferDescriptor || uniformBuffer.stages !== (vertexStage | fragmentStage)
      || uniformBuffer.flags !== dynamicOffset || uniformBuffer.arrayCount !== 0) {
    throw new Error("MAT_DSLI binding 0 must be a dynamic uniform buffer for both shader stages");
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
