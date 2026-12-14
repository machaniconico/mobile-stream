import {
  closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync,
  readSync, rmSync, writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { initializeCanvas, readPsd } from "ag-psd"
import { PNG } from "pngjs"
import { exportLayeredRigPackage } from "./export-layered-rig-package.mjs"

export const MAX_PSD_BYTES = 64 * 1024 * 1024

export const SEE_THROUGH_PSD_LAYER_ORDER = Object.freeze([
  'back hair', 'legwear', 'objects', 'bottomwear', 'topwear', 'neck',
  'handwear', 'ears', 'face', 'nose', 'mouth', 'eyewhite', 'irides',
  'eyebrow', 'eyelash', 'front hair',
])
const paired = new Set(['eyewhite', 'irides', 'eyebrow', 'eyelash'])
const motion = {
  'back hair': [0.38, 0.08],
  neck: [0.28, 0],
  ears: [1, 0.1],
  face: [1, 0.28],
  nose: [1, 0.72],
  mouth: [1, 0.68],
  eyewhite: [1, 0.67],
  irides: [1, 0.67],
  eyebrow: [1, 0.68],
  eyelash: [1, 0.67],
  'front hair': [1, 1],
}

function bounds(layer, minX, maxX, alpha = 1) {
  const { width, height, data } = layer.imageData
  const left = layer.left ?? 0
  const top = layer.top ?? 0
  let x0 = width, y0 = height, x1 = 0, y1 = 0
  for (let y = 0; y < height; y++) {
    for (let x = Math.max(0, minX - left); x < Math.min(width, maxX - left); x++) {
      if (data[(y * width + x) * 4 + 3] < alpha) continue
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
      x1 = Math.max(x1, x + 1)
      y1 = Math.max(y1, y + 1)
    }
  }
  if (x0 >= x1 || y0 >= y1) fail("E_PSD_LAYERS_INVALID", `No visible pixels in ${layer.name} [${minX}, ${maxX})`)
  return { x: x0 + left, y: y0 + top, width: x1 - x0, height: y1 - y0 }
}

function crop(layer, rect) {
  const png = new PNG({ width: rect.width, height: rect.height })
  const { width, data } = layer.imageData
  const x = rect.x - (layer.left ?? 0)
  const y = rect.y - (layer.top ?? 0)
  for (let row = 0; row < rect.height; row++) {
    const start = ((row + y) * width + x) * 4
    png.data.set(data.subarray(start, start + rect.width * 4), row * rect.width * 4)
  }
  return png
}

function mesh(png, rect, step) {
  const vertices = []
  const triangles = []
  const points = new Map()
  function vertex(x, y) {
    const key = y * (png.width + 1) + x
    if (!points.has(key)) {
      points.set(key, vertices.length / 2)
      vertices.push(rect.x + x, rect.y + y)
    }
    return points.get(key)
  }

  // Keep a grid cell if any pixel inside it has alpha. The texture resolves the contour.
  for (let y = 0; y < png.height; y += step) {
    for (let x = 0; x < png.width; x += step) {
      const right = Math.min(x + step, png.width)
      const bottom = Math.min(y + step, png.height)
      let occupied = false
      for (let py = y; py < bottom && !occupied; py++) {
        for (let px = x; px < right; px++) {
          if (png.data[(py * png.width + px) * 4 + 3]) {
            occupied = true
            break
          }
        }
      }
      if (!occupied) continue
      const a = vertex(x, y), b = vertex(right, y)
      const c = vertex(x, bottom), d = vertex(right, bottom)
      triangles.push(a, b, c, b, d, c)
    }
  }
  return { vertices, triangles }
}

function fail(code, message, cause) {
  throw Object.assign(new Error(`${code}: ${message}`, { cause }), { code })
}

function readInput(inputPath) {
  try {
    const expected = lstatSync(inputPath)
    if (!expected.isFile()) fail("E_PSD_INPUT_INVALID", "Expected a regular PSD file.")
    if (expected.size > MAX_PSD_BYTES) fail("E_PSD_TOO_LARGE", "PSD exceeds 64 MiB.")

    const fd = openSync(inputPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    try {
      const before = fstatSync(fd)
      if (!before.isFile() || before.dev !== expected.dev || before.ino !== expected.ino || before.size !== expected.size) {
        fail("E_PSD_INPUT_INVALID", "PSD changed before reading.")
      }
      const bytes = Buffer.alloc(before.size)
      let offset = 0
      while (offset < bytes.length) {
        const count = readSync(fd, bytes, offset, bytes.length - offset, offset)
        if (count === 0) fail("E_PSD_INPUT_INVALID", "PSD shrank while reading.")
        offset += count
      }
      const after = fstatSync(fd)
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) {
        fail("E_PSD_INPUT_INVALID", "PSD changed while reading.")
      }
      return bytes
    } finally {
      closeSync(fd)
    }
  } catch (error) {
    if (error.code === "E_PSD_INPUT_INVALID" || error.code === "E_PSD_TOO_LARGE") throw error
    fail("E_PSD_INPUT_INVALID", `Could not read PSD: ${error.message}`, error)
  }
}

function decodePsd(bytes) {
  initializeCanvas(
    () => { throw new Error("The offline importer only decodes pixel data.") },
    (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
  )
  try {
    return readPsd(bytes, {
      useImageData: true, skipCompositeImageData: true, skipThumbnail: true, throwForMissingFeatures: true,
    })
  } catch (error) {
    fail("E_PSD_DECODE", `Could not decode PSD: ${error.message}`, error)
  }
}

function getSourceLayers(children) {
  const order = SEE_THROUGH_PSD_LAYER_ORDER
  const sourceLayers = new Map(children?.map(layer => [layer.name, layer]))
  if (children?.length !== order.length || sourceLayers.size !== order.length ||
      order.some(name => !sourceLayers.get(name)?.imageData || sourceLayers.get(name).children)) {
    fail("E_PSD_LAYERS_INVALID", "Expected exactly 16 uniquely named See-through pixel layers.")
  }
  return sourceLayers
}

function bakeAlpha(sourceLayers) {
  for (const layer of sourceLayers) {
    const { imageData, mask, left, top, opacity } = layer
    for (let y = 0; y < imageData.height; y++) {
      for (let x = 0; x < imageData.width; x++) {
        let coverage = 255
        if (mask?.imageData && !mask.disabled) {
          const mx = x + left - mask.left
          const my = y + top - mask.top
          const pixels = mask.imageData
          coverage = mx >= 0 && mx < pixels.width && my >= 0 && my < pixels.height
            ? pixels.data[(my * pixels.width + mx) * 4]
            : mask.defaultColor
        }
        const alpha = (y * imageData.width + x) * 4 + 3
        imageData.data[alpha] *= opacity * coverage / 255
      }
    }
  }
}

function writeRig(psd, sourceLayers, stagingDir) {
  const whole = (name, alpha) => bounds(sourceLayers.get(name), 0, psd.width, alpha)
  const face = whole('face', 96)
  const neck = whole('neck', 96)
  const mouth = whole('mouth', 96)
  const nose = whole('nose', 96)
  // The painted face is already turned. Bias the divider toward its nose.
  const faceX = face.x + face.width / 2
  const splitX = Math.round((faceX + nose.x + nose.width / 2) / 2)
  const anchors = {
    face: [faceX, face.y + face.height * 0.52],
    neck: [neck.x + neck.width / 2, neck.y + neck.height * 0.72],
    mouth: [mouth.x + mouth.width / 2, mouth.y + mouth.height * 0.32],
    eyes: {},
  }
  // Anatomical left is screen-right. MediaPipe names its blendshapes the same way.
  const halves = [['L', splitX, psd.width], ['R', 0, splitX]]
  for (const [side, min, max] of halves) {
    const white = bounds(sourceLayers.get('eyewhite'), min, max, 96)
    const lash = bounds(sourceLayers.get('eyelash'), min, max, 96)
    anchors.eyes[side] = {
      lashLine: [white.x + white.width / 2, white.y + white.height * 0.66],
      lashDrop: Math.max(0, white.y + white.height * 0.66 - (lash.y + lash.height * 0.38)),
    }
  }

  const layers = []
  for (const name of SEE_THROUGH_PSD_LAYER_ORDER) {
    const sourceLayer = sourceLayers.get(name)
    for (const [side, min, max] of paired.has(name) ? halves : [[null, 0, psd.width]]) {
      const id = name.replaceAll(' ', '-') + (side ? `-${side}` : '')
      const rect = bounds(sourceLayer, min, max)
      const png = crop(sourceLayer, rect)
      const [headWeight, depth] = motion[name] ?? [0, 0]
      const texture = `${id}.png`
      layers.push({
        id, source: name, side, texture, rect, headWeight, depth,
        ...mesh(png, rect, paired.has(name) || name === 'mouth' ? 4 : 12),
      })
      writeFileSync(join(stagingDir, texture), PNG.sync.write(png))
    }
  }

  const rig = { width: psd.width, height: psd.height, anchors, drawOrder: layers.map(layer => layer.id), layers }
  writeFileSync(join(stagingDir, "rig.json"), JSON.stringify(rig))
  return layers
}

export function importLayeredRigPsd({ inputPath, outputDir, force = false, verifyOnly = false }) {
  const psd = decodePsd(readInput(inputPath))
  if (psd.width !== 768 || psd.height !== 768) {
    fail("E_CANVAS_SIZE", `Expected a 768×768 PSD canvas, got ${psd.width}×${psd.height}.`)
  }
  const sourceLayers = getSourceLayers(psd.children)
  bakeAlpha(sourceLayers.values())

  const stagingDir = mkdtempSync(join(tmpdir(), "layered-rig-psd-"))
  try {
    const layers = writeRig(psd, sourceLayers, stagingDir)
    return {
      ...exportLayeredRigPackage({ inputDir: stagingDir, outputDir, force, verifyOnly }),
      sourceLayerCount: sourceLayers.size,
      drawableCount: layers.length,
      triangleCount: layers.reduce((sum, layer) => sum + layer.triangles.length / 3, 0),
      vertexCount: layers.reduce((sum, layer) => sum + layer.vertices.length / 2, 0),
    }
  } finally {
    rmSync(stagingDir, { recursive: true, force: true })
  }
}

function runCli(args) {
  if (args.includes("--help")) {
    console.log("Usage: node scripts/import-layered-rig-psd.mjs --input <psdPath> [--output <dir>] [--force] [--verify-only] [--json] [--help]")
    console.log("--output is required unless --verify-only is set.")
    return
  }

  const options = {}
  let json = false
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]
    switch (flag) {
      case "--input":
      case "--output": {
        const value = args[++i]
        if (!value || value.startsWith("--")) fail("E_ARGS", `Expected a path after ${flag}.`)
        options[flag === "--input" ? "inputPath" : "outputDir"] = value
        break
      }
      case "--force": options.force = true; break
      case "--verify-only": options.verifyOnly = true; break
      case "--json": json = true; break
      default: fail("E_ARGS", `Unknown option: ${flag}`)
    }
  }
  if (!options.inputPath) fail("E_ARGS", "--input is required. Use --help for usage.")
  if (!options.verifyOnly && !options.outputDir) fail("E_ARGS", "--output is required unless --verify-only is set.")
  const result = importLayeredRigPsd(options)
  if (json) console.log(JSON.stringify(result))
  else for (const [key, value] of Object.entries(result)) console.log(`${key}: ${value}`)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    runCli(process.argv.slice(2))
  } catch (error) {
    const code = error.code ?? "E_IMPORT"
    console.error(error.message.startsWith(code + ":") ? error.message : `${code}: ${error.message}`)
    process.exitCode = 1
  }
}
