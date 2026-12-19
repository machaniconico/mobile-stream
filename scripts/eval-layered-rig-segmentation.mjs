import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { compileFunction } from "node:vm";
import ts from "typescript";

const usage = "Usage: npm run eval:layered-rig -- [--json] [--report-json <path>] [--fail-on-no-go]";

// Use the same in-memory loading approach as import-layered-rig-image.mjs.
function loadEvaluation() {
  const cache = new Map();
  function load(filename) {
    if (cache.has(filename)) return cache.get(filename);
    const exports = {};
    cache.set(filename, exports);
    const require = createRequire(filename);
    const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
    });
    const evaluate = compileFunction(outputText, ["exports", "require"], { filename });
    evaluate(exports, specifier => specifier.startsWith(".")
      ? load(resolve(dirname(filename), specifier + ".ts")) : require(specifier));
    return exports;
  }
  return load(fileURLToPath(new URL("../src/domain/singleImageLayeredRigEvaluation.ts", import.meta.url)));
}

const comparisons = [
  { mode: "foreground-hybrid", baseline: "rules+landmarks", candidate: "oracle-fg-prior" },
  { mode: "part-model", baseline: "oracle-fg-prior", candidate: "oracle-part-prior" }
];

const format = value => typeof value === "number" ? Number(value.toFixed(4)) : value ?? "—";

function printTable({ strategies, goNoGo }) {
  console.log("Single-image layered rig evaluation");
  console.table(strategies.map(({ id, summary }) => ({
    Strategy: id,
    Accepts: summary.acceptCount,
    Ready: summary.readyCount,
    Review: summary.reviewCount,
    Blocked: summary.blockedCount,
    "Package generation": format(summary.packageGenerationRate),
    "Foreground IoU": format(summary.meanForegroundIoU),
    "Boundary F1": format(summary.meanBoundaryF1),
    "Major face IoU": format(summary.meanMajorFaceMeanIoU),
    "Anchor error (px)": format(summary.meanAnchorMeanErrorPx),
    "Reject false-ready": summary.rejectFalseReadyCount,
    "Reject false-package": summary.rejectFalsePackageCount
  })));

  for (const { mode, baseline, candidate, verdict, checks } of goNoGo) {
    console.log(`\nGo/No-Go for ${mode} (${baseline} → ${candidate}) ${verdict}`);
    console.table(checks.map(({ id, passed, actual, threshold }) => ({
      Check: id, Result: passed ? "PASS" : "FAIL", Actual: format(actual), Threshold: format(threshold)
    })));
  }
}

async function main(args) {
  const { values } = parseArgs({ args, options: {
    help: { type: "boolean" }, json: { type: "boolean" }, "report-json": { type: "string" },
    "fail-on-no-go": { type: "boolean" }
  } });
  if (values.help) return console.log(usage);
  if (values["report-json"] === "") throw new Error("--report-json requires a path");

  const { createDefaultSingleImageEvaluationSuite, createDefaultEvaluationStrategies,
    evaluateSingleImageLayeredRigSuite, evaluatePhase0GoNoGo } = loadEvaluation();
  const strategies = await evaluateSingleImageLayeredRigSuite(
    createDefaultSingleImageEvaluationSuite(), createDefaultEvaluationStrategies());
  const summaries = new Map(strategies.map(({ id, summary }) => [id, summary]));
  const goNoGo = comparisons.map(comparison => ({
    ...comparison,
    ...evaluatePhase0GoNoGo(summaries.get(comparison.baseline), summaries.get(comparison.candidate), comparison.mode)
  }));
  const report = { strategies, goNoGo };
  const json = JSON.stringify(report, null, 2) + "\n";
  if (values["report-json"]) writeFileSync(values["report-json"], json);
  if (values.json) process.stdout.write(json);
  else printTable(report);
  if (values["fail-on-no-go"] && goNoGo.some(({ verdict }) => verdict === "FAIL")) process.exitCode = 1;
}

main(process.argv.slice(2)).catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
