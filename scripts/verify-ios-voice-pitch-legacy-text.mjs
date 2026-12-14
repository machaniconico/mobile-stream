import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FLAG = "LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED";
const HANDLER_PATH = "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift";
const ALLOWED_DECLARATIONS = ["BroadcastMicEffectsConfiguration", "BroadcastAudioEncoderStats"];
const directivePattern = /^\s*#(if|elseif|else|endif)\b(.*)$/;

// Removes `#if FLAG` branches and the flag directive lines; the `#else` branch is kept verbatim.
export function stripFlagRegions(source) {
  const lines = source.split("\n");
  const output = [];
  const stack = [];
  // A `#if` / `#endif` inside a comment or a string literal is text, not a directive.
  const mask = swiftCodeMask(source);
  let lineStart = 0;
  const visible = () => stack.every((entry) => entry.kind !== "flag" || entry.phase === "else");
  lines.forEach((line, index) => {
    const startOfLine = lineStart;
    lineStart += line.length + 1;
    const match = directivePattern.exec(line);
    const hashIndex = match ? startOfLine + line.indexOf("#") : -1;
    if (!match || mask[hashIndex] !== 1) {
      if (visible()) output.push(line);
      return;
    }
    const [, directive, rest] = match;
    const where = `line ${index + 1}`;
    if (directive === "if") {
      if (rest.includes(FLAG)) {
        if (rest.trim() !== FLAG) throw new Error(`Unsupported flag condition at ${where}: ${line.trim()}`);
        stack.push({ kind: "flag", phase: "if" });
        return;
      }
      stack.push({ kind: "other" });
    } else if (directive === "elseif") {
      if (rest.includes(FLAG) || stack.length === 0 || stack[stack.length - 1].kind === "flag") {
        throw new Error(`Unsupported #elseif for the flag at ${where}: ${line.trim()}`);
      }
    } else if (directive === "else") {
      const top = stack[stack.length - 1];
      if (!top) throw new Error(`Unbalanced #else at ${where}`);
      if (top.kind === "flag") {
        if (top.phase === "else") throw new Error(`Duplicate #else at ${where}`);
        top.phase = "else";
        return;
      }
    } else {
      const top = stack.pop();
      if (!top) throw new Error(`Unbalanced #endif at ${where}`);
      if (top.kind === "flag") return;
    }
    if (visible()) output.push(line);
  });
  if (stack.length > 0) throw new Error("Unterminated conditional directive.");
  return output.join("\n");
}

// Marks every character that is Swift code (1) as opposed to a comment or the text of a string literal (0).
// Handles nested block comments, line comments, single-line, multi-line, and raw (`#"…"#`) strings, and string
// interpolation `\(…)` / `\#(…)`, whose contents are code again. Throws on unterminated literals or comments.
export function swiftCodeMask(source) {
  const mask = new Uint8Array(source.length);
  const stack = [{ kind: "code", interpolation: false, parens: 0 }];
  let index = 0;
  while (index < source.length) {
    const top = stack[stack.length - 1];
    const character = source[index];
    if (top.kind === "code") {
      if (character === "/" && source[index + 1] === "/") {
        while (index < source.length && source[index] !== "\n") index += 1;
        continue;
      }
      if (character === "/" && source[index + 1] === "*") {
        stack.push({ kind: "comment", depth: 1 });
        index += 2;
        continue;
      }
      let quote = index;
      while (source[quote] === "#") quote += 1;
      if (source[quote] === '"') {
        const multiline = source.startsWith('"""', quote);
        stack.push({ kind: "string", hashes: "#".repeat(quote - index), multiline });
        index = quote + (multiline ? 3 : 1);
        continue;
      }
      if (top.interpolation) {
        if (character === "(") {
          top.parens += 1;
        } else if (character === ")") {
          if (top.parens === 0) {
            stack.pop();
            index += 1;
            continue;
          }
          top.parens -= 1;
        }
      }
      mask[index] = 1;
      index += 1;
      continue;
    }
    if (top.kind === "comment") {
      if (character === "/" && source[index + 1] === "*") {
        top.depth += 1;
        index += 2;
      } else if (character === "*" && source[index + 1] === "/") {
        top.depth -= 1;
        index += 2;
        if (top.depth === 0) stack.pop();
      } else {
        index += 1;
      }
      continue;
    }
    if (character === "\\" && source.startsWith(top.hashes, index + 1)) {
      const escaped = index + 1 + top.hashes.length;
      if (source[escaped] === "(") {
        stack.push({ kind: "code", interpolation: true, parens: 0 });
        index = escaped + 1;
      } else {
        index = escaped + 1;
      }
      continue;
    }
    const closer = `${top.multiline ? '"""' : '"'}${top.hashes}`;
    if (source.startsWith(closer, index)) {
      stack.pop();
      index += closer.length;
      continue;
    }
    if (!top.multiline && character === "\n") throw new Error(`Unterminated string literal at offset ${index}.`);
    index += 1;
  }
  if (stack.length !== 1) throw new Error("Unterminated string literal, interpolation, or block comment.");
  return mask;
}

// Finds `struct <name>` at the start of a code line and the exact character that closes its body, by tracking the
// brace depth over code characters only. `closeColumn` is the column just past that closing brace.
function findDeclaration(lines, name) {
  const source = lines.join("\n");
  const mask = swiftCodeMask(source);
  const lineStarts = [];
  let offset = 0;
  for (const line of lines) {
    lineStarts.push(offset);
    offset += line.length + 1;
  }
  const pattern = new RegExp(`^([ \\t]*)struct[ \\t]+${name}\\b`);
  const start = lines.findIndex((line, lineIndex) => {
    const match = pattern.exec(line);
    return match !== null && mask[lineStarts[lineIndex] + match[1].length] === 1;
  });
  if (start < 0) return null;
  let depth = 0;
  let line = start;
  for (let index = lineStarts[start]; index < source.length; index += 1) {
    while (line + 1 < lineStarts.length && lineStarts[line + 1] <= index) line += 1;
    if (mask[index] !== 1) continue;
    if (source[index] === "{") {
      depth += 1;
    } else if (source[index] === "}") {
      depth -= 1;
      if (depth < 0) return null;
      if (depth === 0) return { start, end: line, closeColumn: index - lineStarts[line] + 1 };
    }
  }
  return null;
}

// Replaces each allowed declaration by a placeholder and returns the bodies separately. Anything after the closing
// brace on its line stays outside the declaration, next to the placeholder, so it is compared with the base text.
function split(lines, label, errors) {
  const bodies = new Map();
  let rest = lines;
  for (const name of ALLOWED_DECLARATIONS) {
    let found;
    try {
      found = findDeclaration(rest, name);
    } catch (error) {
      errors.push(`${label}: ${error.message}`);
      return { rest, bodies };
    }
    if (!found) {
      errors.push(`${label}: declaration of ${name} is missing or unterminated.`);
      continue;
    }
    const closingLine = rest[found.end];
    bodies.set(name, [...rest.slice(found.start, found.end), closingLine.slice(0, found.closeColumn)]);
    rest = [...rest.slice(0, found.start), `<<${name}>>${closingLine.slice(found.closeColumn)}`, ...rest.slice(found.end + 1)];
  }
  return { rest, bodies };
}

export function compareLegacyText(baseSource, currentSource) {
  const errors = [];
  let stripped;
  try {
    stripped = stripFlagRegions(currentSource);
  } catch (error) {
    return { ok: false, errors: [error.message] };
  }
  const base = split(baseSource.split("\n"), "base", errors);
  const current = split(stripped.split("\n"), "current", errors);
  if (errors.length > 0) return { ok: false, errors };

  const length = Math.max(base.rest.length, current.rest.length);
  for (let index = 0; index < length; index += 1) {
    if (base.rest[index] !== current.rest[index]) {
      errors.push(
        `Legacy text differs outside the allowed declarations near line ${index + 1}: base ${JSON.stringify(base.rest[index])} vs current ${JSON.stringify(current.rest[index])}`
      );
      break;
    }
  }
  for (const name of ALLOWED_DECLARATIONS) {
    const currentBody = current.bodies.get(name);
    let cursor = 0;
    for (const line of base.bodies.get(name)) {
      while (cursor < currentBody.length && currentBody[cursor] !== line) cursor += 1;
      if (cursor === currentBody.length) {
        errors.push(`${name}: base line was edited, removed, or reordered: ${JSON.stringify(line)}`);
        break;
      }
      cursor += 1;
    }
  }
  return { ok: errors.length === 0, errors };
}

function main(args) {
  const baseIndex = args.indexOf("--base");
  const baseRef = baseIndex >= 0 ? args[baseIndex + 1] : undefined;
  if (!baseRef) throw new Error("Usage: node scripts/verify-ios-voice-pitch-legacy-text.mjs --base <git ref>");
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
  const base = execFileSync("git", ["show", `${baseRef}:${HANDLER_PATH}`], { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const current = readFileSync(join(repoRoot, HANDLER_PATH), "utf8");
  const result = compareLegacyText(base, current);
  if (!result.ok) {
    for (const error of result.errors) console.error(error);
    process.exitCode = 1;
    return;
  }
  console.log(`Verified legacy SampleHandler text against ${baseRef}.`);
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
