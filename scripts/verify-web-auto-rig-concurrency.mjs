#!/usr/bin/env node
// Browser acceptance: stale Web PNGTuber auto-rig commits (red B1-B9, controls C1-C6).
// Run standalone: node scripts/verify-web-auto-rig-concurrency.mjs  (MLC_URL overrides the app URL).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const APP_URL = process.env.MLC_URL ?? 'http://127.0.0.1:4372/';
const KEY = 'mobile-live-caster.scene';
const BROKEN = new URL('/__auto-rig-broken-still.png', APP_URL).href; // intercepted and aborted locally
let browser;
before(async () => {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
});
after(() => browser?.close());

// In-page fixture: deferred FaceDetector, image load/error probe, render barrier.
function init() {
  const fd = (window.__fd = { calls: 0, waiters: [], release(i, cfg) { this.waiters[i](cfg); } });
  window.FaceDetector = class FaceDetector {
    async detect(src) {
      const i = fd.calls++;
      const cfg = await new Promise((r) => { fd.waiters[i] = r; });
      if (cfg === 'none') return []; // valid image, aspect-only evidence
      const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
      const p = (x, y) => ({ x: x * w, y: y * h });
      return [{ boundingBox: new DOMRectReadOnly(0.08 * w, 0.05 * h, 0.84 * w, 0.9 * h), landmarks: [
        { type: 'eye', locations: [p(cfg.lx, 0.4)] }, { type: 'eye', locations: [p(0.66, 0.4)] },
        { type: 'nose', locations: [p(0.5, 0.56)] },
        { type: 'mouth', locations: [p(0.4, 0.72), p(0.5, 0.76), p(0.6, 0.72)] }] }];
    }
  };
  const img = (window.__img = { failNext: null, err: {} });
  const d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', { ...d, set(v) {
    const key = String(v);
    if (!this.isConnected) this.addEventListener('error', () => { img.err[key] = (img.err[key] ?? 0) + 1; }, { once: true });
    if (img.failNext === key && !this.isConnected) { img.failNext = null; return d.set.call(this, 'data:image/png;base64,AAAA'); }
    return d.set.call(this, v);
  } });
  window.__barrier = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0);
  })));
}

function drawPng(color) {
  const c = Object.assign(document.createElement('canvas'), { width: 100, height: 100 }), g = c.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, 100, 100); g.fillStyle = '#222';
  for (const [x, y, r] of [[34, 40, 5], [66, 40, 5], [50, 74, 7]]) { g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI); g.fill(); }
  return c.toDataURL('image/png');
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const srcRow = (p, n) => p.locator('.source-row').filter({ has: p.locator('.source-name', { hasText: new RegExp(`^\\s*${esc(n)}\\s*$`) }) });
const sceneRow = (p, n) => p.locator('.scene-row').filter({ has: p.getByText(n, { exact: true }) });
const btn = (p, n) => p.getByRole('button', { name: n, exact: true });
const rail = (p) => p.locator('.right-rail');
const uriBox = (p) => p.getByRole('textbox', { name: 'Still image URI' });
const nameBox = (p) => rail(p).getByRole('textbox', { name: 'Name', exact: true });
const leftEyeX = (p) => p.getByRole('slider', { name: /^Left eye X/ }).first();
const barrier = (p) => p.evaluate(() => window.__barrier());
const act = async (p, fn) => { await fn(); await barrier(p); };
const scene = (p, n) => act(p, () => sceneRow(p, n).getByText(n, { exact: true }).click());
const select = (p, n) => act(p, () => srcRow(p, n).locator('.source-name').click());
const fillBlur = (p, box, v) => act(p, async () => { await box.fill(v); await box.blur(); });
const clickRig = (p) => rail(p).getByRole('button', { name: 'Auto rig', exact: true }).click();
const start = async (p, n) => { await clickRig(p); await p.waitForFunction((n) => window.__fd.calls >= n, n); };
const release = (p, i, cfg) => p.evaluate(async ([i, cfg]) => { window.__fd.release(i, cfg); await window.__barrier(); }, [i, cfg]);
const ui = (p) => p.evaluate(() => {
  const transform = document.querySelector('.right-rail .control-panel')?.innerText;
  if (!transform) throw Error('Transform panel must be present in the silent-failure probe');
  return {
    alerts: document.querySelectorAll('[role=alert],[aria-live=assertive]').length,
    messages: [...document.querySelectorAll('.right-rail :is([role=alert],[aria-live=assertive])')].map((node) => node.innerText),
    banner: document.querySelector('.operation-banner')?.innerText ?? null,
    transform,
  };
});

async function coll(p) {
  const raw = await p.evaluate((k) => localStorage.getItem(k), KEY);
  assert.ok(raw, `localStorage ${KEY} persisted`);
  const j = JSON.parse(raw);
  return Array.isArray(j.scenes) ? j : Object.values(j).find((v) => Array.isArray(v?.scenes));
}
const find = (c, t) => c.scenes.find((s) => s.id === t.sceneId)?.sources.find((s) => s.id === t.sourceId);
const ids = (c, t) => c.scenes.find((s) => s.id === t.sceneId).sources.map((s) => s.id);
async function target(p, name, sceneName = 'Main Scene') {
  const c = await coll(p), s = c.scenes.find((x) => x.name === sceneName), src = s?.sources.find((x) => x.name === name);
  assert.ok(src, `${sceneName}/${name} persisted`);
  return { sceneId: s.id, sourceId: src.id };
}
const strip = (c, ts) => { const x = structuredClone(c); for (const t of ts) { const s = find(x, t); if (s) delete s.illustrationRig; } return x; };
function outcome(mid, fin, ts, commit) {
  if (!commit) return assert.deepStrictEqual(fin, mid, 'scene collection unchanged');
  for (const t of ts) {
    assert.ok(find(fin, t), 'target survives');
    assert.notDeepStrictEqual(find(fin, t).illustrationRig, find(mid, t).illustrationRig, 'rig applied to target');
  }
  assert.deepStrictEqual(strip(fin, ts), strip(mid, ts), 'everything except target rig kept');
}

async function open(tc) {
  const ctx = await browser.newContext();
  tc.after(() => ctx.close());
  ctx.setDefaultTimeout(5000);
  await ctx.addInitScript(init);
  const aborts = [];
  await ctx.route(BROKEN, (r) => { aborts.splice(0).forEach((f) => f()); return r.abort(); });
  const p = await ctx.newPage();
  await p.goto(APP_URL);
  const png = await p.evaluate(drawPng, 'hsl(30 80% 70%)');
  await scene(p, 'Main Scene');
  if ((await srcRow(p, 'PNGTuber').count()) === 0) await act(p, () => btn(p, 'PNGTuber').click());
  await select(p, 'PNGTuber');
  await fillBlur(p, uriBox(p), png);
  const t = await target(p, 'PNGTuber');
  assert.equal(find(await coll(p), t).imageUri, png, 'start URI persisted');
  return { p, png, t, nextAbort: () => new Promise((r) => aborts.push(r)) };
}
const it = (name, fn) => test(name, { timeout: 60_000 }, fn);

it('C1 uninterrupted run applies rig', async (tc) => {
  const { p, t } = await open(tc);
  const mid = await coll(p), slider = await leftEyeX(p).inputValue();
  await start(p, 1); await release(p, 0, { lx: 0.34 });
  outcome(mid, await coll(p), [t], true);
  assert.notEqual(await leftEyeX(p).inputValue(), slider, 'Left eye X renders committed rig');
});

it('C2 aspect-only evidence infers normal geometry', async (tc) => {
  const { p, t } = await open(tc);
  const tall = await p.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 160 });
    return canvas.toDataURL('image/png');
  });
  await fillBlur(p, uriBox(p), tall);
  const mid = await coll(p);
  await start(p, 1);
  await p.evaluate(() => { CanvasRenderingContext2D.prototype.getImageData = () => { throw Error('fixture readback blocked'); }; });
  await release(p, 0, 'none');
  const fin = await coll(p);
  outcome(mid, fin, [t], true);
  const nums = (o) => (o && typeof o === 'object' ? Object.values(o).flatMap(nums) : typeof o === 'number' ? [o] : []);
  const n = nums(find(fin, t).illustrationRig);
  assert.ok(n.length > 0 && n.every(Number.isFinite), 'finite geometry');
});

it('C3 failed image leaves scene silently unchanged', async (tc) => {
  const { p, nextAbort } = await open(tc);
  await fillBlur(p, uriBox(p), BROKEN);
  await act(p, () => leftEyeX(p).press('Home'));
  const mid = await coll(p), ui0 = await ui(p), hit = nextAbort();
  await clickRig(p); await hit; await barrier(p);
  assert.equal(await p.evaluate(() => window.__fd.calls), 0, 'detector not reached');
  assert.deepStrictEqual(await coll(p), mid);
  assert.deepStrictEqual(await ui(p), ui0, 'no error surface');
});

it('C4 scene away and back before resolve commits', async (tc) => {
  const { p, t } = await open(tc);
  await start(p, 1); await scene(p, 'Starting Soon'); await scene(p, 'Main Scene');
  const mid = await coll(p);
  assert.equal(mid.activeSceneId, t.sceneId);
  await release(p, 0, { lx: 0.34 });
  outcome(mid, await coll(p), [t], true);
});

it('C5 two targets pending concurrently both commit', async (tc) => {
  const { p, png, t } = await open(tc);
  await act(p, () => btn(p, 'PNGTuber').click());
  await fillBlur(p, nameBox(p), 'PNGTuber 2');
  await fillBlur(p, uriBox(p), png);
  const t2 = await target(p, 'PNGTuber 2');
  await select(p, 'PNGTuber'); await start(p, 1);
  await select(p, 'PNGTuber 2'); await start(p, 2);
  const mid = await coll(p);
  await release(p, 0, { lx: 0.34 }); await release(p, 1, { lx: 0.39 });
  outcome(mid, await coll(p), [t, t2], true);
});

it('C6 URI changed and restored before resolve commits', async (tc) => {
  const { p, png, t } = await open(tc);
  const png2 = await p.evaluate(drawPng, 'hsl(200 80% 70%)');
  await start(p, 1); await fillBlur(p, uriBox(p), png2); await fillBlur(p, uriBox(p), png);
  const mid = await coll(p);
  await release(p, 0, { lx: 0.34 });
  outcome(mid, await coll(p), [t], true);
});

it('B1 rename during pending keeps rename and applies rig', async (tc) => {
  const { p, t } = await open(tc);
  const slider = await leftEyeX(p).inputValue();
  await start(p, 1); await fillBlur(p, nameBox(p), 'Host');
  const mid = await coll(p);
  assert.equal(find(mid, t).name, 'Host');
  await release(p, 0, { lx: 0.34 });
  outcome(mid, await coll(p), [t], true);
  assert.equal(await srcRow(p, 'Host').count(), 1, 'renamed row rendered');
  assert.equal(await srcRow(p, 'PNGTuber').count(), 0, 'old name not rendered');
  assert.notEqual(await leftEyeX(p).inputValue(), slider, 'rig rendered');
});

it('B2 hide, add and reorder during pending are kept and rig applied', async (tc) => {
  const { p, t } = await open(tc);
  const base = await coll(p);
  await start(p, 1);
  await act(p, () => btn(p, 'hide source').click());
  await act(p, () => btn(p, 'Image').click());
  const added = await coll(p);
  assert.equal(ids(added, t).length, ids(base, t).length + 1, 'source added');
  await act(p, () => btn(p, 'move source down').click());
  const mid = await coll(p);
  assert.notDeepStrictEqual(ids(mid, t), ids(added, t), 'reordered');
  assert.equal(find(mid, t).visible, false, 'hidden');
  await release(p, 0, { lx: 0.34 });
  outcome(mid, await coll(p), [t], true);
});

it('B3 lock during pending keeps lock and leaves rig unchanged', async (tc) => {
  const { p, t } = await open(tc);
  await start(p, 1); await act(p, () => btn(p, 'lock source').click());
  const mid = await coll(p);
  assert.equal(find(mid, t).locked, true);
  await release(p, 0, { lx: 0.34 });
  outcome(mid, await coll(p), [t], false);
});

it('B4 switch scene and stay away mutates neither scene', async (tc) => {
  const { p, t } = await open(tc);
  await start(p, 1); await scene(p, 'Starting Soon');
  const mid = await coll(p);
  assert.notEqual(mid.activeSceneId, t.sceneId);
  await release(p, 0, { lx: 0.34 });
  outcome(mid, await coll(p), [t], false);
});

it('B5 two starts on same target, older resolves last: newer result stands', async (tc) => {
  const { p, t } = await open(tc);
  await start(p, 1); await start(p, 2);
  const mid = await coll(p);
  await release(p, 1, { lx: 0.39 });
  const won = await coll(p), slider = await leftEyeX(p).inputValue();
  outcome(mid, won, [t], true);
  await release(p, 0, { lx: 0.34 });
  assert.deepStrictEqual(await coll(p), won, 'older result discarded');
  assert.equal(await leftEyeX(p).inputValue(), slider, 'rendered rig is newer result');
});

// B6: newer start's image failure is driven by a one-shot HTMLImageElement.src shim. If the app loads
// the still another way (fetch/cached bitmap) this cannot be driven here; the superseded-run-after-failure
// guard is then covered by the Vitest boundary test (B5 + C3 still cover ordering and silent failure).
it('B6 newer start fails, older resolves afterwards: unchanged and silent', async (tc) => {
  const { p, png } = await open(tc);
  const mid = await coll(p), ui0 = await ui(p);
  await start(p, 1);
  await p.evaluate((u) => { window.__img.failNext = u; }, png);
  await clickRig(p);
  await p.waitForFunction((u) => (window.__img.err[u] ?? 0) > 0 && window.__img.failNext === null, png);
  await barrier(p);
  assert.equal(await p.evaluate(() => window.__fd.calls), 1, 'failed newer start never reached detector');
  await release(p, 0, { lx: 0.34 });
  assert.deepStrictEqual(await coll(p), mid);
  assert.deepStrictEqual(await ui(p), ui0, 'no error surface');
});

it('B7 duplicate scene during pending: copy keeps pre-rig state', async (tc) => {
  const { p, t } = await open(tc);
  const base = await coll(p);
  await start(p, 1); await act(p, () => btn(p, 'Duplicate').click());
  const mid = await coll(p);
  assert.equal(mid.scenes.length, base.scenes.length + 1, 'scene duplicated');
  await release(p, 0, { lx: 0.34 });
  outcome(mid, await coll(p), [t], mid.activeSceneId === t.sceneId);
});

it('B8 URI changed and kept during pending: no commit', async (tc) => {
  const { p, t } = await open(tc);
  const png2 = await p.evaluate(drawPng, 'hsl(200 80% 70%)');
  await start(p, 1); await fillBlur(p, uriBox(p), png2);
  const mid = await coll(p);
  assert.equal(find(mid, t).imageUri, png2);
  await release(p, 0, { lx: 0.34 });
  outcome(mid, await coll(p), [t], false);
});

it('B9 rig slider edited during pending: no commit', async (tc) => {
  const { p, t } = await open(tc);
  const base = await coll(p);
  await start(p, 1); await act(p, () => leftEyeX(p).press('Home'));
  const mid = await coll(p);
  assert.notDeepStrictEqual(find(mid, t).illustrationRig, find(base, t).illustrationRig, 'manual rig edit persisted');
  await release(p, 0, { lx: 0.34 });
  outcome(mid, await coll(p), [t], false);
});
