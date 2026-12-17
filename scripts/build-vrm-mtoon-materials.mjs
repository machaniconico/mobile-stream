import { execFileSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  backends,
  filamentVersion,
  manifestPath,
  matcFlags,
  materialAbiVersion,
  outputs,
  repoRoot,
  sha256,
  sourceDigests,
  validateMaterialPackage,
  verifyVrmMtoonMaterials
} from "./verify-vrm-mtoon-materials.mjs";

const archives = {
  linux: {
    name: "filament-v1.71.6-linux.tgz",
    sha256: "46283a1568ca3b0ae4008e348fcb2ac1948d0fa8fddb0c9ea605b182102ec258"
  },
  darwin: {
    name: "filament-v1.71.6-mac.tgz",
    sha256: "47c8183cc725f4ada037d8b76378954e7fd779fd68578c0a34ededc0255ab71c"
  }
};

try {
  await build(parseArgs(process.argv.slice(2)));
} catch (error) {
  console.error(`VRM MToon material build failed: ${error.message}`);
  process.exitCode = 1;
}

function parseArgs(args) {
  let check = false;
  let backend = "all";
  for (const arg of args) {
    if (arg === "--check") {
      check = true;
    } else if (arg === "--backend=all" || backends.some((value) => arg === `--backend=${value}`)) {
      backend = arg.slice("--backend=".length);
    } else {
      throw new Error(`Unknown argument ${arg}. Usage: node scripts/build-vrm-mtoon-materials.mjs [--check] [--backend=opengl|metal|all]`);
    }
  }
  return { check, selectedBackends: backend === "all" ? backends : [backend] };
}

async function build({ check, selectedBackends }) {
  const selected = outputs.filter(({ backend }) => selectedBackends.includes(backend));
  const sources = sourceDigests(repoRoot);
  // For a partial write, protect the other backend from being paired with changed sources.
  const retainedBackends = backends.filter((backend) => !selectedBackends.includes(backend));
  const existing = check
    ? verifyVrmMtoonMaterials({ selectedBackends })
    : retainedBackends.length > 0 && verifyVrmMtoonMaterials({ selectedBackends: retainedBackends });
  const temporary = await mkdtemp(join(tmpdir(), "build-vrm-mtoon-"));
  try {
    const matc = process.env.MATC_BIN ? resolve(process.env.MATC_BIN) : await cachedMatc(temporary);
    const abi = execFileSync(matc, ["--version"], { encoding: "utf8" }).trim();
    if (abi !== String(materialAbiVersion)) {
      throw new Error(`matc --version must report ABI ${materialAbiVersion}, got ${JSON.stringify(abi)}`);
    }

    const compiled = new Map();
    for (const output of selected) {
      const { path, backend, variant } = output;
      const target = join(temporary, `${backend}-${basename(path)}`);
      execFileSync(matc, [...matcFlags[backend], "-o", target, `materials/vrm_mtoon_${variant}.mat`], {
        cwd: repoRoot,
        stdio: "inherit"
      });
      const bytes = await readFile(target);
      validateMaterialPackage(bytes, output);
      compiled.set(path, { ...output, sizeBytes: bytes.length, sha256: sha256(bytes), target });

      if (check && !bytes.equals(await readFile(join(repoRoot, path)))) {
        throw new Error(`${path}: recompiled package differs from the checked-in bytes`);
      }
    }

    const currentSources = sourceDigests(repoRoot);
    const changedSource = Object.keys(sources).find((path) => sources[path] !== currentSources[path]);
    if (changedSource) {
      throw new Error(`${changedSource}: source changed during material compilation; retry the build`);
    }

    if (!check) {
      for (const { path, target } of compiled.values()) {
        const destination = join(repoRoot, path);
        await mkdir(dirname(destination), { recursive: true });
        await copyFile(target, destination);
      }
      const manifest = {
        filamentVersion,
        materialAbiVersion,
        matcFlags,
        sources,
        outputs: outputs.map(({ path }) => {
          const result = compiled.get(path);
          if (!result) {
            return existing.outputs.find((record) => record.path === path);
          }
          const { target, ...record } = result;
          return record;
        })
      };
      await writeFile(join(repoRoot, manifestPath), `${JSON.stringify(manifest, null, 2)}\n`);
      verifyVrmMtoonMaterials();
    }
    console.log(`VRM MToon materials ${check ? "match the rebuilt bytes" : "built"} (${selected.length} packages).`);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

async function cachedMatc(temporary) {
  const archive = archives[process.platform];
  const supported = process.platform === "darwin"
    ? ["arm64", "x64"].includes(process.arch)
    : process.platform === "linux" && process.arch === "x64";
  if (!supported) {
    throw new Error(`No pinned matc archive for ${process.platform}/${process.arch}. Set MATC_BIN to Filament ${filamentVersion} matc.`);
  }

  const cache = join(tmpdir(), `vrm-mtoon-filament-${filamentVersion}-${process.getuid()}`);
  await mkdir(cache, { recursive: true, mode: 0o700 });
  const cached = join(cache, archive.name);
  const verified = join(temporary, archive.name);
  try {
    await copyFile(cached, verified);
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
    const url = `https://github.com/google/filament/releases/download/v${filamentVersion}/${archive.name}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) {
      throw new Error(`Download failed for ${archive.name} (HTTP ${response.status})`);
    }
    await pipeline(Readable.fromWeb(response.body), createWriteStream(verified));
    if (sha256(await readFile(verified)) !== archive.sha256) {
      throw new Error(`${archive.name}: downloaded archive SHA-256 mismatch`);
    }
    // Publish a verified archive atomically so concurrent runs never read a partial download.
    await copyFile(verified, join(temporary, "verified-cache-archive"));
    await rename(join(temporary, "verified-cache-archive"), cached);
  }
  if (sha256(await readFile(verified)) !== archive.sha256) {
    throw new Error(`${cached}: cached archive SHA-256 mismatch`);
  }

  const archiveEntry = "filament/bin/matc";
  execFileSync("tar", ["-xzf", verified, "-C", temporary, archiveEntry], { stdio: "inherit" });
  return join(temporary, archiveEntry);
}
