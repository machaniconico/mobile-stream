/**
 * R3 pre-implementation acceptance: deferred-quality profile writes, both MobileLiveCaster shells.
 *
 * Scope: updater-only characterization of the real `onApplyNextTarget` callbacks. This is not a UI test.
 * Traceability (per requester): H07/H14 and the base portions of A01-A04.
 * The rest of the frozen hook suite (scripts/acceptance/quality-automation-ownership.acceptance.ts) is untouched.
 *
 * Structure:
 *   1. REPLACEABLE BINDING FIXTURE: binds the shell's selected callback to the contract
 *        bindShell(authorizedUnder).enqueue(target) -> queued functional updater
 *      When production moves to a shared owner-aware functional writer / constructor adapter,
 *      replace only this section. Nothing below it depends on the inline lambda.
 *   2. INDEPENDENT ASSERTIONS: run the queued updater outside AST/VM evaluation against latest-state fixtures.
 *
 * Credentials: every destination value is a fake sentinel on the reserved `.invalid` TLD.
 * Network is stubbed and logs are scanned so the sentinel is never sent or logged.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyStreamQualityAdvisorTarget } from '../../src/domain/streamQualityAdvisor';
import { createDefaultStudioProfile, type StudioProfile } from '../../src/domain/profiles';
import {
  createQualityProfileOwnerState,
  reduceQualityProfileOwner,
  type QualityProfileWriteReceipt,
} from '../../src/domain/streamQualityProfileOwner';

type Target = NonNullable<Parameters<typeof applyStreamQualityAdvisorTarget>[1]>;
type Updater = (latest: StudioProfile) => StudioProfile;

// 1. REPLACEABLE BINDING FIXTURE

const SHELLS: ReadonlyArray<readonly [string, URL]> = [
  ['web shell (src/app/App.tsx)', new URL('../../src/app/App.tsx', import.meta.url)],
  ['native shell (src/mobile/MobileApp.tsx)', new URL('../../src/mobile/MobileApp.tsx', import.meta.url)],
];

/** Read-only AST extraction of exactly the matching callback initializer, and nothing else. */
function extractCallbackSource(file: URL): string {
  const path = fileURLToPath(file);
  const sf = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let hookCalls = 0;
  let ownerWriterBindings = 0;
  const found: ts.Expression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) &&
        node.initializer && ts.isCallExpression(node.initializer) && ts.isIdentifier(node.initializer.expression) &&
        node.initializer.expression.text === 'useQualityProfileOwner' &&
        node.name.elements.some((el) => !el.propertyName && ts.isIdentifier(el.name) && el.name.text === 'commitDeferredQuality')) {
      ownerWriterBindings += 1;
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'useStreamQualityAutomation') {
      hookCalls += 1;
      const [arg] = node.arguments;
      if (node.arguments.length === 1 && arg && ts.isObjectLiteralExpression(arg)) {
        for (const p of arg.properties) {
          if (
            ts.isPropertyAssignment(p) &&
            ts.isIdentifier(p.name) &&
            p.name.text === 'onApplyNextTarget' &&
            ts.isIdentifier(p.initializer) && p.initializer.text === 'commitDeferredQuality'
          ) {
            found.push(p.initializer);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (hookCalls !== 1 || found.length !== 1 || ownerWriterBindings !== 1) {
    throw new Error(
      `binding fixture: expected one owner-backed onApplyNextTarget in ${path}; ` +
        `found ${hookCalls} call(s), ${found.length} callback(s), ${ownerWriterBindings} owner(s).`,
    );
  }
  return found[0].getText(sf);
}

function compileCallback(source: string): vm.Script {
  const { outputText } = ts.transpileModule(`(${source});`, {
    fileName: 'onApplyNextTarget.ts',
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  });
  return new vm.Script(outputText, { filename: 'onApplyNextTarget.vm.js' });
}

interface BoundShell {
  enqueue(target: Target): Updater;
  readonly logCalls: unknown[][];
  readonly fetchCalls: unknown[][];
}

/** Simulates the callback as created during a render where profile === authorizedUnder. */
function bindShell(script: vm.Script, authorizedUnder: StudioProfile): BoundShell {
  const writes: unknown[] = [];
  const logCalls: unknown[][] = [];
  const fetchCalls: unknown[][] = [];
  const log = (...args: unknown[]): void => void logCalls.push(args);
  const started = reduceQualityProfileOwner(createQualityProfileOwnerState(authorizedUnder), {
    type: 'begin-session', operatorRevision: 0,
  });
  const owner = started.owner;
  if (!owner) throw new Error('binding fixture: no stream owner');
  const context = vm.createContext({
    commitDeferredQuality: (write: QualityProfileWriteReceipt) => {
      writes.push((latest: StudioProfile) => {
        const changed = reduceQualityProfileOwner(started, { type: 'operator-update', update: latest });
        return reduceQualityProfileOwner(changed, { type: 'apply-deferred', ...write }).profile;
      });
    },
    console: { log, info: log, warn: log, error: log, debug: log },
    fetch: (...args: unknown[]) => (fetchCalls.push(args), Promise.reject(new Error('network disabled'))),
  });
  const callback = script.runInContext(context) as (write: QualityProfileWriteReceipt) => void;
  return {
    logCalls,
    fetchCalls,
    enqueue(target) {
      const before = writes.length;
      callback({ owner, decision: {
        command: 'apply-next-target', key: 'acceptance', severity: 'warn', title: 'Apply B',
        summary: 'Acceptance target', reason: 'Acceptance fixture', action: 'Apply B',
        currentTarget: target, suggestedTarget: target,
      } });
      const queued = writes.slice(before);
      if (queued.length !== 1 || typeof queued[0] !== 'function') {
        throw new Error(`binding fixture: expected exactly one queued functional updater, got ${queued.length} write(s)`);
      }
      return queued[0] as Updater; // stored callable, executed later outside VM evaluation
    },
  };
}

// 2. INDEPENDENT ASSERTIONS

const SENTINEL = 'ACCEPTANCE-FAKE-NOT-A-CREDENTIAL';
const LEAK = /ACCEPTANCE-FAKE|acceptance\.invalid/;
const B_NUMBERS = { width: 1280, height: 720, fps: 30, videoBitrateKbps: 3500, audioBitrateKbps: 128 } as const;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function fixtures() {
  const base = createDefaultStudioProfile();
  const A: StudioProfile = deepFreeze({
    ...base,
    destination: {
      ...base.destination,
      id: 'acceptance-dest-a',
      name: 'Acceptance A',
      serverUrl: 'rtmp://a.acceptance.invalid/live',
      streamKey: `${SENTINEL}-A`,
    },
    quality: { ...base.quality, id: 'acceptance-q-a', name: 'A 1080p60', width: 1920, height: 1080, fps: 60, videoBitrateKbps: 6000, audioBitrateKbps: 160 },
    broadcastMixer: {
      ...base.broadcastMixer,
      mic: { volume: 0.8, muted: false },
      appAudio: { volume: 0.6, muted: false },
      chatReadout: { volume: 0.4, muted: true },
    },
  });
  const B: Target = deepFreeze({
    profileId: null,
    profileName: 'B 720p30',
    ...B_NUMBERS,
    estimatedUploadKbps: Math.round((B_NUMBERS.videoBitrateKbps + B_NUMBERS.audioBitrateKbps) * 1.25),
  });
  const C: StudioProfile = deepFreeze({
    ...A,
    quality: { ...A.quality, id: 'acceptance-q-c', name: 'C 540p24', width: 960, height: 540, fps: 24, videoBitrateKbps: 900, audioBitrateKbps: 64 },
  });
  const D2: StudioProfile = deepFreeze({
    ...A,
    destination: {
      ...A.destination,
      id: 'acceptance-dest-d2',
      name: 'Acceptance D2',
      serverUrl: 'rtmp://d2.acceptance.invalid/live',
      streamKey: `${SENTINEL}-D2`,
    },
  });
  return { A, B, C, D2 };
}

let hostConsoleCalls: unknown[][];
let hostFetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  hostConsoleCalls = [];
  for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void hostConsoleCalls.push(args));
  }
  hostFetch = vi.fn(() => Promise.reject(new Error('network disabled')));
  vi.stubGlobal('fetch', hostFetch);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const asText = (v: unknown): string => {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
};
function expectNoCredentialEgress(bound: BoundShell): void {
  expect(bound.fetchCalls).toHaveLength(0);
  expect(hostFetch).not.toHaveBeenCalled();
  const logged = [...bound.logCalls, ...hostConsoleCalls].flat().map(asText);
  expect(logged.filter((s) => LEAK.test(s))).toEqual([]);
}

describe('fixture precondition: production transform accepts the B target shape', () => {
  it('applyStreamQualityAdvisorTarget(A, B) yields B quality and keeps destination/broadcastMixer', () => {
    const { A, B } = fixtures();
    const applied = applyStreamQualityAdvisorTarget(A, B);
    expect(applied.quality).toMatchObject(B_NUMBERS);
    expect(applied.destination).toEqual(A.destination);
    expect(applied.broadcastMixer).toEqual(A.broadcastMixer);
  });
});

describe.each(SHELLS)('%s: deferred automation write (B authorized under A)', (_label, file) => {
  let script: vm.Script;
  beforeAll(() => {
    script = compileCallback(extractCallbackSource(file));
  });

  it('operator quality update C landed ahead of queued B: result is latest C by identity', () => {
    const { A, B, C } = fixtures();
    const bound = bindShell(script, A);
    const updater = bound.enqueue(B);
    const updated = updater(C);
    expectNoCredentialEgress(bound);
    expect(updated === C).toBe(true);
  });

  it('destination-only operator update D2: D2 wins, latest profile identity preserved', () => {
    const { A, B, D2 } = fixtures();
    const bound = bindShell(script, A);
    const updater = bound.enqueue(B);
    const updated = updater(D2);
    expectNoCredentialEgress(bound);
    expect(updated === D2).toBe(true);
  });

  const applyCases: ReadonlyArray<readonly [string, (A: StudioProfile) => StudioProfile]> = [
    ['no change (latest is A itself)', (A) => A],
    ['same-values object copy of A', (A) => deepFreeze(structuredClone(A))],
    ['broadcastMixer-only operator update', (A) => deepFreeze({ ...A, broadcastMixer: { ...A.broadcastMixer, mic: { volume: 0.3, muted: true } } })],
  ];

  it.each(applyCases)('%s: applies B and preserves latest ancillary settings', (_case, makeLatest) => {
    const { A, B } = fixtures();
    const bound = bindShell(script, A);
    const updater = bound.enqueue(B);
    const latest = makeLatest(A);
    const result = updater(latest);
    expect(result).toEqual(applyStreamQualityAdvisorTarget(latest, B));
    expect(result.quality).toMatchObject(B_NUMBERS);
    expect(result.destination).toEqual(latest.destination);
    expect(result.broadcastMixer).toEqual(latest.broadcastMixer);
    expectNoCredentialEgress(bound);
  });
});
