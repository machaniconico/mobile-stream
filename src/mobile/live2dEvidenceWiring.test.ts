// D-PR6a 受け入れテスト (C1-C2)。ソース文字列検査。
// 仮定: ../domain/live2dRendererEvidence が class Live2DRendererEvidenceTracker を export し、
// 2 つの adapter が受理点で tracker.accept(runtime, Date.now()) を呼ぶ。
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const sourceRoot = fileURLToPath(new URL("..", import.meta.url));
const adapters = ["mobile/AndroidLiveCaster.ts", "mobile/IOSLiveCaster.ts"];
const read = (path: string): string => readFileSync(join(sourceRoot, path), "utf8");

const productionSources = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return productionSources(path);
    }
    return /\.(?:[cm]?[jt]sx?)$/u.test(entry.name) && !/\.test\.[cm]?[jt]sx?$/u.test(entry.name)
      ? [relative(sourceRoot, path).split(sep).join("/")]
      : [];
  });

// 名前を持つ関数 (メソッド・関数宣言・アロー関数の変数/プロパティ) なら名前と本体を返す
const namedFunction = (node: ts.Node): { name: string; body: string } | null => {
  if (ts.isConstructorDeclaration(node) && node.body) {
    return { name: "constructor", body: node.body.getText() };
  }
  if ((ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name && node.body) {
    return { name: node.name.getText(), body: node.body.getText() };
  }
  if (
    (ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) &&
    node.initializer &&
    (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
  ) {
    return { name: node.name.getText(), body: node.initializer.body.getText() };
  }
  return null;
};

const inspect = (path: string, source: string) => {
  const functions = new Map<string, string>();
  // this.snapshot への代入ごとに、それを囲む名前付き関数
  const assigning: Array<{ name: string; body: string }> = [];
  const visit = (node: ts.Node, enclosing: { name: string; body: string }) => {
    const current = namedFunction(node);
    if (current) {
      functions.set(current.name, current.body);
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      node.left.getText() === "this.snapshot"
    ) {
      assigning.push(enclosing);
    }
    ts.forEachChild(node, (child) => visit(child, current ?? enclosing));
  };
  visit(ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true), { name: "(top level)", body: "" });
  return { functions, assigning };
};

describe("live2d evidence tracker wiring", () => {
  it("routes every native snapshot through the live2d evidence tracker", () => {
    for (const adapter of adapters) {
      const source = read(adapter);

      expect(source, adapter).toMatch(
        /import\s*\{[^}]*\bLive2DRendererEvidenceTracker\b[^}]*\}\s*from\s*["']\.\.\/domain\/live2dRendererEvidence["']/u
      );
      expect(source, adapter).toMatch(/new Live2DRendererEvidenceTracker\(/u);

      // this.snapshot へ代入する関数はすべて、本体か、そこから呼ぶヘルパー経由で .accept( に到達する
      const { functions, assigning } = inspect(adapter, source);
      const reachesAccept = (code: string, seen: Set<string>): boolean => {
        if (code.includes(".accept(")) {
          return true;
        }
        return [...functions].some(([name, body]) => {
          if (seen.has(name) || !new RegExp(`\\b${name}\\(`, "u").test(code)) {
            return false;
          }
          seen.add(name);
          return reachesAccept(body, seen);
        });
      };

      expect(assigning.length, adapter).toBeGreaterThan(0);
      for (const { name, body } of assigning) {
        expect(reachesAccept(body, new Set([name])), `${adapter}: ${name}`).toBe(true);
      }
    }
  });

  it("keeps the tracker out of ui and hook modules", () => {
    const referencing = productionSources(sourceRoot)
      .filter((path) => /\bLive2DRendererEvidenceTracker\b/u.test(read(path)))
      .sort();

    expect(referencing).toEqual(["domain/live2dRendererEvidence.ts", ...adapters]);
  });
});

describe("live2d adapter fail-closed counts", () => {
  it.each(adapters)("%s preserves omitted Live2D failure and missing-pose counts instead of defaulting to 0", (path) => {
    const source = read(path);
    for (const field of ["live2dRenderFailureCount", "live2dMissingPoseCount"]) {
      expect(source).toContain(`${field}: runtime.composition?.${field},`);
      expect(source).not.toMatch(new RegExp(`${field}: runtime\\.composition\\?\\.${field} \\?\\?`, "u"));
    }
  });
});

