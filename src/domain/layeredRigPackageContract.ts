export const LAYERED_RIG_ERROR_CODES = Object.freeze([
  "E_FS_ROOT_INVALID",
  "E_FS_PATH_ESCAPE",
  "E_FS_UNEXPECTED_ENTRY",
  "E_FS_SYMLINK",
  "E_FS_NOT_REGULAR",
  "E_FS_MISSING_RIG_JSON",
  "E_FS_MISSING_TEXTURE",
  "E_JSON_TOO_LARGE",
  "E_PNG_TOO_LARGE",
  "E_PNG_TOTAL_TOO_LARGE",
  "E_JSON_ENCODING",
  "E_JSON_SYNTAX",
  "E_JSON_DEPTH",
  "E_JSON_DUPLICATE_KEY",
  "E_JSON_NUMBER_RANGE",
  "E_SCHEMA_VERSION",
  "E_SCHEMA_UNKNOWN_KEY",
  "E_SCHEMA_MISSING_KEY",
  "E_SCHEMA_TYPE",
  "E_CANVAS_SIZE",
  "E_ANCHOR_RANGE",
  "E_ANCHOR_NECK_FACE",
  "E_ANCHOR_LASH_DROP",
  "E_DRAW_ORDER",
  "E_LAYER_SET",
  "E_LAYER_SIDE",
  "E_LAYER_TEXTURE",
  "E_LAYER_SOURCE",
  "E_RECT_SIZE",
  "E_RECT_BOUNDS",
  "E_TEXELS_TOTAL",
  "E_LAYER_HEAD_WEIGHT",
  "E_LAYER_DEPTH",
  "E_VERTEX_COUNT",
  "E_VERTEX_TOTAL",
  "E_VERTEX_RANGE",
  "E_TRIANGLE_COUNT",
  "E_TRIANGLE_TOTAL",
  "E_TRIANGLE_INDEX",
  "E_TRIANGLE_DEGENERATE",
  "E_PNG_HEADER",
  "E_PNG_IHDR_MISMATCH"
] as const);

export const LAYERED_RIG_LAYER_IDS = Object.freeze([
  "back-hair", "legwear", "objects", "bottomwear",
  "topwear", "neck", "handwear", "ears",
  "face", "nose", "mouth", "eyewhite-L",
  "eyewhite-R", "irides-L", "irides-R", "eyebrow-L",
  "eyebrow-R", "eyelash-L", "eyelash-R", "front-hair"
] as const);

export type LayeredRigEntry = {
  readonly name: string;
  readonly kind: "file" | "symlink" | "directory" | "other";
  readonly byteLength: number;
  readonly head: Uint8Array;
};

export type LayeredRigSnapshot = {
  readonly entries: readonly LayeredRigEntry[];
  readonly rigJson: Uint8Array | null;
};

type ErrorCode = (typeof LAYERED_RIG_ERROR_CODES)[number];
type ValidationResult = { ok: true } | { ok: false; code: ErrorCode };
type JsonObject = Map<string, Json>;
type Json = JsonObject | Json[] | string | number | boolean | null;

const ids = new Set<string>(LAYERED_RIG_LAYER_IDS);
const rigName = "rig.json";
const names = new Set([rigName, ...LAYERED_RIG_LAYER_IDS.map(textureName)]);
const pngPrefix = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82];

function textureName(id: string) {
  return id + ".png";
}

class JsonFailure {
  constructor(readonly code: ErrorCode) {}
}

type Frame =
  | { object: JsonObject; state: "first" | "key" | "colon" | "value" | "after"; key: string }
  | { items: Json[]; state: "first" | "value" | "after" };

class JsonScanner {
  private pos = 0;
  private readonly stack: Frame[] = [];

  constructor(private readonly text: string) {}

  parse(): Json {
    this.whitespace();
    const root = this.value();
    while (this.stack.length > 0) {
      this.whitespace();
      const frame = this.stack[this.stack.length - 1];
      if ("object" in frame) {
        switch (frame.state) {
          case "first":
            if (this.consume("}")) {
              this.stack.pop();
              break;
            }
            // An opening brace and a comma otherwise both require a key.
          case "key":
            if (!this.consume('"')) this.syntax();
            frame.key = this.string();
            if (frame.object.has(frame.key)) throw new JsonFailure("E_JSON_DUPLICATE_KEY");
            frame.state = "colon";
            break;
          case "colon":
            if (!this.consume(":")) this.syntax();
            frame.state = "value";
            break;
          case "value":
            frame.object.set(frame.key, this.value());
            frame.state = "after";
            break;
          case "after":
            if (this.consume("}")) this.stack.pop();
            else if (this.consume(",")) frame.state = "key";
            else this.syntax();
        }
      } else if ((frame.state === "first" || frame.state === "after") && this.consume("]")) {
        this.stack.pop();
      } else if (frame.state === "after") {
        if (!this.consume(",")) this.syntax();
        frame.state = "value";
      } else {
        frame.items.push(this.value());
        frame.state = "after";
      }
    }
    this.whitespace();
    if (this.pos !== this.text.length) this.syntax();
    return root;
  }

  private syntax(): never {
    throw new JsonFailure("E_JSON_SYNTAX");
  }

  private consume(token: string): boolean {
    if (!this.text.startsWith(token, this.pos)) return false;
    this.pos += token.length;
    return true;
  }

  private whitespace() {
    while (this.pos < this.text.length && " \t\r\n".includes(this.text[this.pos])) this.pos++;
  }

  private value(): Json {
    if (this.consume("{")) {
      const object: JsonObject = new Map();
      this.push({ object, state: "first", key: "" });
      return object;
    }
    if (this.consume("[")) {
      const items: Json[] = [];
      this.push({ items, state: "first" });
      return items;
    }
    if (this.consume('"')) return this.string();
    if (this.consume("null")) return null;
    if (this.consume("true")) return true;
    if (this.consume("false")) return false;
    return this.number();
  }

  private push(frame: Frame) {
    if (this.stack.length === 8) throw new JsonFailure("E_JSON_DEPTH");
    this.stack.push(frame);
  }

  private string(): string {
    const parts: string[] = [];
    let start = this.pos;
    while (this.pos < this.text.length) {
      const index = this.pos++;
      const unit = this.text.charCodeAt(index);
      if (unit === 34) {
        parts.push(this.text.slice(start, index));
        return parts.join("");
      }
      if (unit < 32) this.syntax();
      if (unit !== 92) continue;
      parts.push(this.text.slice(start, index));
      const escape = this.text[this.pos++];
      switch (escape) {
        case '"': case "\\": case "/": parts.push(escape); break;
        case "b": parts.push("\b"); break;
        case "f": parts.push("\f"); break;
        case "n": parts.push("\n"); break;
        case "r": parts.push("\r"); break;
        case "t": parts.push("\t"); break;
        case "u": {
          const first = this.hexUnit();
          if (first >= 0xd800 && first <= 0xdbff) {
            if (!this.consume("\\u")) this.syntax();
            const second = this.hexUnit();
            if (second < 0xdc00 || second > 0xdfff) this.syntax();
            parts.push(String.fromCharCode(first, second));
          } else {
            if (first >= 0xdc00 && first <= 0xdfff) this.syntax();
            parts.push(String.fromCharCode(first));
          }
          break;
        }
        default: this.syntax();
      }
      start = this.pos;
    }
    return this.syntax();
  }

  private hexUnit(): number {
    const token = this.text.slice(this.pos, this.pos + 4);
    if (!/^[0-9a-fA-F]{4}$/.test(token)) this.syntax();
    this.pos += 4;
    return Number.parseInt(token, 16);
  }

  private digits() {
    const start = this.pos;
    while (isDigit(this.text.charCodeAt(this.pos))) this.pos++;
    if (this.pos === start) this.syntax();
  }

  private number(): number {
    const start = this.pos;
    this.consume("-");
    if (!this.consume("0")) this.digits();
    if (this.consume(".")) this.digits();
    if (this.consume("e") || this.consume("E")) {
      if (!this.consume("+")) this.consume("-");
      this.digits();
    }
    const value = Number(this.text.slice(start, this.pos));
    if (!Number.isFinite(value)) throw new JsonFailure("E_JSON_NUMBER_RANGE");
    return value;
  }
}

function isDigit(unit: number) {
  return unit >= 48 && unit <= 57;
}

function decodeUtf8(bytes: Uint8Array): string | undefined {
  // The React Native runtime does not require the DOM text codecs.
  const parts: string[] = [];
  for (let i = 0; i < bytes.length;) {
    const lead = bytes[i++];
    if (lead < 0x80) {
      parts.push(String.fromCharCode(lead));
      continue;
    }
    if (lead < 0xc2 || lead > 0xf4) return undefined;
    const length = lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : 4;
    if (i + length - 1 > bytes.length) return undefined;
    let point = lead & (0x7f >> length);
    for (let j = 1; j < length; j++) {
      const continuation = bytes[i++];
      if ((continuation & 0xc0) !== 0x80) return undefined;
      point = (point << 6) | (continuation & 0x3f);
    }
    if ((length === 3 && point < 0x800) || (length === 4 && point < 0x10000)
        || (point >= 0xd800 && point <= 0xdfff) || point > 0x10ffff) return undefined;
    parts.push(String.fromCodePoint(point));
  }
  return parts.join("");
}

function validSource(source: string): boolean {
  let length = 0;
  for (const character of source) {
    const point = character.codePointAt(0)!;
    if (point < 32 || point === 127) return false;
    length += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    if (length > 64) return false;
  }
  return length > 0;
}

function isNumber(value: Json | undefined): value is number {
  return typeof value === "number";
}

function isInt(value: Json | undefined): value is number {
  return isNumber(value) && Number.isInteger(value) && Math.abs(value) <= 2147483647;
}

function isString(value: Json | undefined): value is string {
  return typeof value === "string";
}

function isPoint(value: Json | undefined): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && value.every(isNumber);
}

type Eye = { lashLine: [number, number]; lashDrop: number };
type Rect = { x: number; y: number; width: number; height: number };
type Layer = {
  id: string;
  source: string;
  side: string | null;
  texture: string;
  rect: Rect;
  headWeight: number;
  depth: number;
  vertices: number[];
  triangles: number[];
};
type Rig = {
  width: number;
  height: number;
  face: [number, number];
  neck: [number, number];
  mouth: [number, number];
  eyes: Eye[];
  drawOrder: string[];
  layers: Layer[];
};

class Schema {
  private unknown = false;
  private missing = false;
  private invalid = false;

  private object(value: Json | undefined, keys: string[]): JsonObject | undefined {
    if (!(value instanceof Map)) {
      this.invalid = true;
      return undefined;
    }
    if ([...value.keys()].some((key) => !keys.includes(key))) this.unknown = true;
    if (keys.some((key) => !value.has(key))) this.missing = true;
    return value;
  }

  private eye(value: Json | undefined): Eye | undefined {
    const eye = this.object(value, ["lashLine", "lashDrop"]);
    if (!eye) return undefined;
    const lashLine = eye.get("lashLine");
    const lashDrop = eye.get("lashDrop");
    if (isPoint(lashLine) && isNumber(lashDrop)) return { lashLine, lashDrop };
    this.invalid = true;
    return undefined;
  }

  private rect(value: Json | undefined): Rect | undefined {
    const rect = this.object(value, ["x", "y", "width", "height"]);
    if (!rect) return undefined;
    const x = rect.get("x"), y = rect.get("y"), width = rect.get("width"), height = rect.get("height");
    if (isInt(x) && isInt(y) && isInt(width) && isInt(height)) return { x, y, width, height };
    this.invalid = true;
    return undefined;
  }

  private layer(value: Json): Layer | undefined {
    const layer = this.object(value, ["id", "source", "side", "texture", "rect", "headWeight", "depth", "vertices", "triangles"]);
    if (!layer) return undefined;
    const rect = this.rect(layer.get("rect"));
    const id = layer.get("id"), source = layer.get("source"), side = layer.get("side"), texture = layer.get("texture");
    const headWeight = layer.get("headWeight"), depth = layer.get("depth");
    const vertices = layer.get("vertices"), triangles = layer.get("triangles");
    if (rect && isString(id) && isString(source) && (side === null || isString(side)) && isString(texture)
        && isNumber(headWeight) && isNumber(depth) && Array.isArray(vertices) && vertices.every(isNumber)
        && Array.isArray(triangles) && triangles.every(isInt)) {
      return { id, source, side, texture, rect, headWeight, depth, vertices, triangles };
    }
    this.invalid = true;
    return undefined;
  }

  read(value: Json): Rig | ErrorCode {
    if (!(value instanceof Map)) return "E_SCHEMA_TYPE";
    if (value.get("schemaVersion") !== 1) return "E_SCHEMA_VERSION";
    this.object(value, ["schemaVersion", "width", "height", "anchors", "drawOrder", "layers"]);
    const anchors = this.object(value.get("anchors"), ["face", "neck", "mouth", "eyes"]);
    const eyes = anchors && this.object(anchors.get("eyes"), ["L", "R"]);
    const left = eyes && this.eye(eyes.get("L"));
    const right = eyes && this.eye(eyes.get("R"));
    const rawLayers = value.get("layers");
    const layers: Layer[] = [];
    if (Array.isArray(rawLayers)) {
      for (const raw of rawLayers) {
        const layer = this.layer(raw);
        if (layer) layers.push(layer);
      }
    } else this.invalid = true;

    if (this.unknown) return "E_SCHEMA_UNKNOWN_KEY";
    if (this.missing) return "E_SCHEMA_MISSING_KEY";
    const width = value.get("width"), height = value.get("height");
    const face = anchors?.get("face"), neck = anchors?.get("neck"), mouth = anchors?.get("mouth");
    const drawOrder = value.get("drawOrder");
    if (this.invalid || !left || !right || !isInt(width) || !isInt(height)
        || !isPoint(face) || !isPoint(neck) || !isPoint(mouth)
        || !Array.isArray(drawOrder) || !drawOrder.every(isString)) return "E_SCHEMA_TYPE";
    return { width, height, face, neck, mouth, eyes: [left, right], drawOrder, layers };
  }
}

function outside(value: number, min: number, max: number) {
  return value < min || value > max;
}

function permutation(values: string[]) {
  return values.length === ids.size && new Set(values).size === ids.size && values.every((id) => ids.has(id));
}

function degenerate({ triangles, vertices }: Layer): boolean {
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i] * 2, b = triangles[i + 1] * 2, c = triangles[i + 2] * 2;
    if (a === b || b === c || a === c) return true;
    const ax = vertices[a], ay = vertices[a + 1];
    // Each product rounds to binary64 before the subtraction.
    const left = (vertices[b] - ax) * (vertices[c + 1] - ay);
    const right = (vertices[b + 1] - ay) * (vertices[c] - ax);
    if (left - right === 0) return true;
  }
  return false;
}

function semantics(rig: Rig): ErrorCode | undefined {
  const { width, height, face, neck, mouth, eyes, drawOrder, layers } = rig;
  if (width !== 768 || height !== 768) return "E_CANVAS_SIZE";
  if ([face, neck, mouth, ...eyes.map((eye) => eye.lashLine)].some((pt) => pt.some((n) => outside(n, 0, 768)))) return "E_ANCHOR_RANGE";
  if (neck[1] - face[1] < 16) return "E_ANCHOR_NECK_FACE";
  if (eyes.some((eye) => outside(eye.lashDrop, 0, 768))) return "E_ANCHOR_LASH_DROP";
  if (!permutation(drawOrder)) return "E_DRAW_ORDER";
  if (!permutation(layers.map((layer) => layer.id))) return "E_LAYER_SET";
  if (layers.some(({ id, side }) => side !== (id.endsWith("-L") ? "L" : id.endsWith("-R") ? "R" : null))) return "E_LAYER_SIDE";
  if (layers.some(({ id, texture }) => texture !== textureName(id))) return "E_LAYER_TEXTURE";
  if (layers.some(({ source }) => !validSource(source))) return "E_LAYER_SOURCE";
  if (layers.some(({ rect }) => outside(rect.width, 1, 512) || outside(rect.height, 1, 512))) return "E_RECT_SIZE";
  if (layers.some(({ rect }) => rect.x < 0 || rect.y < 0 || rect.x + rect.width > 768 || rect.y + rect.height > 768)) return "E_RECT_BOUNDS";
  if (layers.reduce((sum, { rect }) => sum + rect.width * rect.height, 0) > 1048576) return "E_TEXELS_TOTAL";
  if (layers.some(({ headWeight }) => outside(headWeight, 0, 1))) return "E_LAYER_HEAD_WEIGHT";
  if (layers.some(({ depth }) => outside(depth, 0, 1))) return "E_LAYER_DEPTH";
  if (layers.some(({ vertices }) => vertices.length % 2 !== 0 || outside(vertices.length, 6, 4096))) return "E_VERTEX_COUNT";
  if (layers.reduce((sum, { vertices }) => sum + vertices.length, 0) > 8192 * 2) return "E_VERTEX_TOTAL";
  if (layers.some(({ vertices }) => vertices.some((n) => outside(n, 0, 768)))) return "E_VERTEX_RANGE";
  if (layers.some(({ triangles }) => triangles.length % 3 !== 0 || outside(triangles.length, 3, 6144))) return "E_TRIANGLE_COUNT";
  if (layers.reduce((sum, { triangles }) => sum + triangles.length, 0) > 8192 * 3) return "E_TRIANGLE_TOTAL";
  if (layers.some(({ vertices, triangles }) => triangles.some((n) => outside(n, 0, vertices.length / 2 - 1)))) return "E_TRIANGLE_INDEX";
  if (layers.some(degenerate)) return "E_TRIANGLE_DEGENERATE";
}

function fail(code: ErrorCode): ValidationResult {
  return { ok: false, code };
}

export function validateLayeredRigPackage({ entries, rigJson }: LayeredRigSnapshot): ValidationResult {
  if (entries.some(({ name }) => name === "" || name === "." || name === ".." || /[/\\\x00]/.test(name))) return fail("E_FS_PATH_ESCAPE");
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  if (byName.size !== entries.length || entries.some(({ name }) => !names.has(name))) return fail("E_FS_UNEXPECTED_ENTRY");
  if (entries.some(({ kind }) => kind === "symlink")) return fail("E_FS_SYMLINK");
  if (entries.some(({ kind }) => kind !== "file")) return fail("E_FS_NOT_REGULAR");
  const manifest = byName.get(rigName);
  if (!manifest) return fail("E_FS_MISSING_RIG_JSON");
  if (entries.length !== names.size) return fail("E_FS_MISSING_TEXTURE");

  const pngs = entries.filter(({ name }) => name !== rigName);
  if (manifest.byteLength > 262144) return fail("E_JSON_TOO_LARGE");
  if (pngs.some(({ byteLength }) => byteLength > 524288)) return fail("E_PNG_TOO_LARGE");
  if (pngs.reduce((sum, { byteLength }) => sum + byteLength, 0) > 2097152) return fail("E_PNG_TOTAL_TOO_LARGE");
  if (rigJson === null) return fail("E_FS_MISSING_RIG_JSON");
  if (rigJson[0] === 0xef && rigJson[1] === 0xbb && rigJson[2] === 0xbf) return fail("E_JSON_ENCODING");

  const decoded = decodeUtf8(rigJson);
  if (decoded === undefined) return fail("E_JSON_ENCODING");
  let value: Json;
  try {
    value = new JsonScanner(decoded).parse();
  } catch (error) {
    return fail(error instanceof JsonFailure ? error.code : "E_JSON_SYNTAX");
  }
  const rig = new Schema().read(value);
  if (typeof rig === "string") return fail(rig);
  const violation = semantics(rig);
  if (violation) return fail(violation);

  if (pngs.some(({ head }) => head.length < 33 || pngPrefix.some((byte, i) => head[i] !== byte))) return fail("E_PNG_HEADER");
  for (const { texture, rect } of rig.layers) {
    const head = byName.get(texture)!.head;
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    if (view.getUint32(16) !== rect.width || view.getUint32(20) !== rect.height) return fail("E_PNG_IHDR_MISMATCH");
  }
  return { ok: true };
}
