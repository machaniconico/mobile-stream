import { spawnSync } from "node:child_process"
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync,
  symlinkSync, truncateSync, writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { writePsdBuffer } from "ag-psd"
import { PNG } from "pngjs"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { LAYERED_RIG_LAYER_IDS, validateLayeredRigPackage } from "../src/domain/layeredRigPackageContract.ts"
import {
  importLayeredRigPsd, MAX_PSD_BYTES, SEE_THROUGH_PSD_LAYER_ORDER,
} from "./import-layered-rig-psd.mjs"

const scriptPath = fileURLToPath(new URL("./import-layered-rig-psd.mjs", import.meta.url))
const sourceNames = [
  "back hair", "legwear", "objects", "bottomwear", "topwear", "neck",
  "handwear", "ears", "face", "nose", "mouth", "eyewhite", "irides",
  "eyebrow", "eyelash", "front hair",
]
const packageNames = ["rig.json", ...LAYERED_RIG_LAYER_IDS.map(id => id + ".png")].sort()

function pixels(width, height, colorAt = () => [35, 90, 140, 255]) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) data.set(colorAt(i), i * 4)
  return { width, height, data }
}

function sourcePsd() {
  const positions = {
    face: [370, 220], nose: [380, 240], mouth: [380, 260], neck: [370, 285],
  }
  const paired = new Set(["eyewhite", "irides", "eyebrow", "eyelash"])
  const children = sourceNames.map(name => {
    if (paired.has(name)) {
      return {
        name, left: 350, top: name === "eyelash" ? 228 : 230,
        imageData: pixels(80, 6, i => {
          const x = i % 80
          return [35, 90, 140, x < 6 || x >= 74 ? 255 : 0]
        }),
      }
    }
    if (name === "objects") {
      return {
        name, left: 100, top: 100, opacity: 0.5, imageData: pixels(6, 4),
        mask: {
          left: 101, top: 101, defaultColor: 0,
          imageData: pixels(4, 2, i => {
            const coverage = [255, 128, 0, 255][i % 4]
            return [coverage, coverage, coverage, 255]
          }),
        },
      }
    }
    const [left, top] = positions[name] ?? [100, 350]
    return { name, left, top, imageData: pixels(14, 6) }
  })
  return { width: 768, height: 768, children }
}

function validateOutput(outputDir) {
  const names = readdirSync(outputDir).sort()
  expect(names).toEqual(packageNames)
  const entries = names.map(name => {
    const bytes = readFileSync(join(outputDir, name))
    return { name, kind: "file", byteLength: bytes.length, head: bytes.subarray(0, 33) }
  })
  const rigJson = readFileSync(join(outputDir, "rig.json"))
  expect(validateLayeredRigPackage({ entries, rigJson })).toEqual({ ok: true })
  return JSON.parse(rigJson)
}

describe("See-through PSD import", () => {
  let scratch, inputPath, outputDir

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), "layered-rig-psd-test-"))
    inputPath = join(scratch, "source.psd")
    outputDir = join(scratch, "output")
  })

  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true })
  })

  function writeSource(psd = sourcePsd()) {
    writeFileSync(inputPath, writePsdBuffer(psd))
  }

  function expectRejected(code, rejectedPath = inputPath) {
    expect(() => importLayeredRigPsd({ inputPath: rejectedPath, outputDir }))
      .toThrow(expect.objectContaining({ code }))
    expect(existsSync(outputDir)).toBe(false)
  }

  function cli(...args) {
    return spawnSync(process.execPath, [scriptPath, ...args], { encoding: "utf8" })
  }

  it("writes a deterministic, valid 21-file v1 package with mesh totals", () => {
    expect(SEE_THROUGH_PSD_LAYER_ORDER).toEqual(sourceNames)
    expect(Object.isFrozen(SEE_THROUGH_PSD_LAYER_ORDER)).toBe(true)
    writeSource()
    const first = importLayeredRigPsd({ inputPath, outputDir })
    const second = importLayeredRigPsd({ inputPath, outputDir: join(scratch, "second") })
    // The mask has 1 occupied cell, the mouth 8, the other unsplit layers 20,
    // and the eight eye drawables have 4 each. Every cell adds two triangles.
    expect(first).toMatchObject({
      fileCount: 21, sourceLayerCount: 16, drawableCount: 20, triangleCount: 122, vertexCount: 151,
    })
    expect(first.packageId).toBe("rig-" + first.packageHash)
    expect(second.packageId).toBe(first.packageId)
    const rig = validateOutput(outputDir)
    expect(rig.drawOrder).toEqual(LAYERED_RIG_LAYER_IDS)
    expect(rig.layers.find(({ id }) => id === "eyewhite-L").rect).toEqual({ x: 424, y: 230, width: 6, height: 6 })
    expect(rig.layers.find(({ id }) => id === "eyewhite-R").rect).toEqual({ x: 350, y: 230, width: 6, height: 6 })
  })

  it("bakes the offset mask and opacity into the cropped PNG alpha", () => {
    writeSource()
    importLayeredRigPsd({ inputPath, outputDir })
    const rig = validateOutput(outputDir)
    expect(rig.layers.find(({ id }) => id === "objects").rect).toEqual({ x: 101, y: 101, width: 4, height: 2 })
    const png = PNG.sync.read(readFileSync(join(outputDir, "objects.png")))
    const alpha = Array.from({ length: png.width * png.height }, (_, i) => png.data[i * 4 + 3])
    expect(alpha).toEqual([128, 64, 0, 128, 128, 64, 0, 128])
  })

  it("rejects symbolic links, directories and missing files as PSD inputs", () => {
    writeSource()
    const link = join(scratch, "link.psd")
    symlinkSync(inputPath, link)
    expectRejected("E_PSD_INPUT_INVALID", link)
    expectRejected("E_PSD_INPUT_INVALID", scratch)
    expectRejected("E_PSD_INPUT_INVALID", join(scratch, "missing.psd"))
  })

  it("rejects over 64 MiB before decoding", () => {
    expect(MAX_PSD_BYTES).toBe(64 * 1024 * 1024)
    writeFileSync(inputPath, "")
    truncateSync(inputPath, MAX_PSD_BYTES + 1)
    expectRejected("E_PSD_TOO_LARGE")
  })

  it.each(["width", "height"])("rejects a PSD with an incorrect %s", dimension => {
    writeSource({ ...sourcePsd(), [dimension]: 767 })
    expectRejected("E_CANVAS_SIZE")
  })

  it.each([
    ["missing", children => children.slice(1)],
    ["surplus", children => [...children, { ...children[0], name: "extra" }]],
    ["surplus duplicate", children => [...children, children[0]]],
    ["duplicate", children => [children[1], ...children.slice(1)]],
    ["unknown", children => [{ ...children[0], name: "unknown" }, ...children.slice(1)]],
    ["missing pixel data", children => [{ name: children[0].name }, ...children.slice(1)]],
    ["fully transparent", children => [
      { ...children[0], imageData: pixels(14, 6, () => [0, 0, 0, 0]) }, ...children.slice(1),
    ]],
  ])("rejects %s PSD layers", (_label, change) => {
    const psd = sourcePsd()
    writeSource({ ...psd, children: change(psd.children) })
    expectRejected("E_PSD_LAYERS_INVALID")
  })

  it("rejects corrupted PSD bytes", () => {
    writeFileSync(inputPath, Buffer.from("8BPS\0\x01\0"))
    expectRejected("E_PSD_DECODE")
  })

  it("propagates a v1 contract failure before publishing", () => {
    const psd = sourcePsd()
    psd.children.find(({ name }) => name === "neck").top = 200
    writeSource(psd)
    expectRejected("E_ANCHOR_NECK_FACE")
  })

  it("rejects an existing package without force and replaces it with force", () => {
    writeSource()
    const first = importLayeredRigPsd({ inputPath, outputDir })

    const replacement = sourcePsd()
    replacement.children[0].imageData = pixels(14, 6, () => [200, 90, 140, 255])
    writeSource(replacement)
    expect(() => importLayeredRigPsd({ inputPath, outputDir })).toThrow("E_FS_OUTPUT_EXISTS")
    expect(PNG.sync.read(readFileSync(join(outputDir, "back-hair.png"))).data[0]).toBe(35)

    const second = importLayeredRigPsd({ inputPath, outputDir, force: true })
    expect(second.packageId).not.toBe(first.packageId)
    expect(PNG.sync.read(readFileSync(join(outputDir, "back-hair.png"))).data[0]).toBe(200)
    validateOutput(outputDir)
  })

  it("preserves a non-package destination even with force", () => {
    writeSource()
    mkdirSync(outputDir)
    const unrelated = join(outputDir, "notes.txt")
    writeFileSync(unrelated, "keep")
    expect(() => importLayeredRigPsd({ inputPath, outputDir, force: true }))
      .toThrow("E_FS_OUTPUT_NOT_PACKAGE")
    expect(readdirSync(outputDir)).toEqual(["notes.txt"])
    expect(readFileSync(unrelated, "utf8")).toBe("keep")
  })

  it("verifies and publishes through the CLI with matching JSON IDs", () => {
    writeSource()
    const verified = cli("--input", inputPath, "--verify-only", "--json")
    expect(verified.status, verified.stderr).toBe(0)
    expect(existsSync(outputDir)).toBe(false)
    const summary = JSON.parse(verified.stdout)
    expect(summary).toMatchObject({ fileCount: 21, sourceLayerCount: 16, drawableCount: 20 })
    expect(summary).not.toHaveProperty("outputDir")

    const published = cli("--input", inputPath, "--output", outputDir, "--json")
    expect(published.status, published.stderr).toBe(0)
    expect(JSON.parse(published.stdout)).toMatchObject(summary)
    validateOutput(outputDir)
  })

  it("prints CLI help without required arguments", () => {
    const result = cli("--help")
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain("Usage: node scripts/import-layered-rig-psd.mjs")
  })

  it.each([
    [], ["--input", "unused.psd"], ["--input", "--verify-only"],
    ["--input", "unused.psd", "--output"], ["--unknown"],
  ])("fails with E_ARGS for CLI argument set %#", (...args) => {
    const result = cli(...args)
    expect(result.status).toBe(1)
    expect(result.stdout).toBe("")
    expect(result.stderr).toMatch(/^E_ARGS:/)
  })
})
