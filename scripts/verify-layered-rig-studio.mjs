import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, webkit } from "playwright-core";
import { createServer } from "vite";
import { PNG } from "pngjs";
import { writePsd } from "ag-psd";

const fixture = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, hmr: false, watch: null } });
async function inputs() {
  try {
    const { portrait } = await fixture.ssrLoadModule("/src/domain/singleImageLayeredRigFixture.ts");
    const { SEE_THROUGH_PSD_LAYER_ORDER } = await fixture.ssrLoadModule("/src/app/webLayeredRigPsdImporter.ts");
    const { image } = portrait();
    const children = SEE_THROUGH_PSD_LAYER_ORDER.map((name, index) => {
      const top = ({ face: 220, neck: 285, mouth: 260, eyelash: 228 })[name] ?? 230;
      const data = new Uint8ClampedArray(80 * 6 * 4);
      for (let i = 0; i < 480; i++) data.set([index * 10, 90, 140, 255], i * 4);
      return { name, left: 350, top, imageData: { width: 80, height: 6, data } };
    });
    return [
      { name: "portrait.png", mimeType: "image/png", buffer: PNG.sync.write({ ...image, data: Buffer.from(image.data) }) },
      { name: "layers.psd", mimeType: "image/vnd.adobe.photoshop", buffer: Buffer.from(writePsd({ width: 768, height: 768, children })) }
    ];
  } finally {
    await fixture.close();
  }
}

const files = await inputs();
const browser = process.env.MLC_WEBKIT ? await webkit.launch() : await chromium.launch({
  channel: "chrome", args: ["--enable-unsafe-swiftshader"]
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  const errors = [], requests = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", res => { if (!res.ok()) console.error(res.url(), res.status()); });
  page.on("request", request => requests.push(request.url()));
  page.setDefaultTimeout(10000);
  const target = process.env.MLC_URL ?? "http://127.0.0.1:5173/";
  await page.addInitScript(() => {
    const original = WebGL2RenderingContext.prototype.drawElements;
    WebGL2RenderingContext.prototype.drawElements = function (...args) {
      this.canvas.dataset.draws = String(Number(this.canvas.dataset.draws || 0) + 1);
      return original.apply(this, args);
    };
  });
  await page.goto(target);
  await page.locator(".button-grid button").filter({ hasText: "レイヤーリグ" }).click();
  const panel = page.locator(".layered-rig-inspector");
  const zip = panel.locator('input[accept^=".zip"]');
  const status = panel.getByRole("status");
  const pose = name => panel.getByRole("button", { name, exact: true });
  const stage = page.locator(".program-source.selected canvas[data-ready=true]");
  const save = async () => {
    const pending = page.waitForEvent("download");
    await panel.getByText("v1 パッケージ ZIP を保存").click();
    return readFile(await (await pending).path());
  };
  const zipRequested = () => requests.some(url => url.includes("webLayeredRigZipImporter"));
  const holdZipRead = async file => {
    await page.evaluate(name => {
      const read = File.prototype.arrayBuffer;
      File.prototype.arrayBuffer = function () {
        if (this.name !== name) return read.call(this);
        delete File.prototype.arrayBuffer;
        return new Promise(resolve => {
          window.releaseRigZipRead = () => resolve(read.call(this));
        });
      };
    }, file.name);
    await zip.setInputFiles(file);
    await page.waitForFunction(() => typeof window.releaseRigZipRead === "function");
    return () => page.evaluate(() => {
      window.releaseRigZipRead();
      delete window.releaseRigZipRead;
    });
  };
  for (const file of files) {
    const illustration = file.name.endsWith(".png");
    await panel.locator(illustration ? 'input[accept^=".png"]' : 'input[accept^=".psd"]').setInputFiles(file);
    await stage.waitFor().catch(async error => { console.error(file.name, errors, await panel.innerText()); throw error; });
    assert.equal(await panel.locator("details").getAttribute("open"), null);
    assert.equal(await panel.locator(".rig-part-list li").count(), 20);
    assert.equal((await panel.locator("summary").innerText()).includes("分離を確認"), illustration);
    await panel.locator("summary").click();
    assert.equal((await panel.locator("details").innerText()).includes("確度"), illustration);
    for (const width of [320, 390, 720, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert.ok(await panel.locator("button,summary,input[type=file]").evaluateAll(els =>
        els.every(el => el.offsetHeight >= 44 && el.offsetWidth >= 44)));
    }
    await panel.locator("summary").click();
    const group = panel.getByRole("group", { name: "表情・姿勢を確認" });
    assert.equal(await group.locator("button").count(), 5);
    await pose("通常").focus();
    await page.keyboard.press("Tab");
    assert.equal(await pose("まばたき").evaluate(el => document.activeElement === el), true);
    await page.keyboard.press("Shift+Tab");
    assert.equal(await pose("通常").evaluate(el => document.activeElement === el), true);
    const original = await stage.elementHandle();
    const images = new Set();
    for (const name of ["通常", "まばたき", "開口", "左振り向き", "右振り向き"]) {
      await pose(name).press(name === "まばたき" ? "Space" : "Enter");
      await group.locator('[aria-pressed="true"]').filter({ hasText: name }).waitFor();
      assert.ok(await original.evaluate(canvas => canvas.isConnected));
      images.add((await stage.screenshot()).toString("base64"));
    }
    if (illustration) assert.equal(images.size, 5);
    await pose("通常").click();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const start = Number(await stage.getAttribute("data-draws"));
    await page.waitForFunction(n => Number(document.querySelector(".program-source.selected canvas")?.dataset.draws) > n + 40, start);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const stable = await stage.evaluate(async canvas => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      await frame();
      await frame();
      const before = canvas.dataset.draws;
      await frame();
      await frame();
      return before === canvas.dataset.draws;
    });
    assert.ok(stable, "Reduced motion must stop breathing frames");
    await pose("右振り向き").click();
    if (illustration) assert.equal(zipRequested(), false);
    const buffer = await save();
    const stored = { name: "保存したパッケージ.zip", mimeType: "application/zip", buffer };
    await zip.setInputFiles({ ...stored, buffer: buffer.subarray(0, 128) });
    await status.getByText(/ZIP を読み込めません/).waitFor();
    assert.equal(await pose("右振り向き").getAttribute("aria-pressed"), "true");
    assert.ok(zipRequested());
    await panel.screenshot({ path: ".artifacts/rig-error.png" });
    const releaseCancelledRead = await holdZipRead(stored);
    await pose("キャンセル").click();
    await releaseCancelledRead();
    await status.filter({ hasText: "中止" }).waitFor();
    assert.ok(await zip.evaluate(el => document.activeElement === el));
    assert.equal(await pose("右振り向き").getAttribute("aria-pressed"), "true");
    const tool = name => page.getByRole("button", { name, exact: true });
    await tool("ソースをロック").click();
    assert.ok(await pose("通常").isDisabled());
    assert.ok(await zip.isDisabled());
    assert.equal(await pose("通常").getAttribute("aria-pressed"), "true");
    await tool("ソースのロックを解除").click();
    await pose("開口").click();
    await tool("ソースを非表示").click();
    assert.ok(await pose("開口").isDisabled());
    await tool("ソースを表示").click();
    await stage.waitFor();
    await pose("まばたき").click();
    const releaseSwitchedRead = await holdZipRead(stored);
    const active = await page.locator(".source-row").evaluateAll(rows => rows.findIndex(row => row.classList.contains("selected")));
    await page.locator(".source-row:not(.selected)").first().click();
    await page.locator(".source-row").nth(active).click();
    await releaseSwitchedRead();
    assert.ok(await zip.isEnabled());
    assert.equal(await pose("通常").getAttribute("aria-pressed"), "true");
    assert.equal((await panel.locator("summary").innerText()).includes("分離を確認"), illustration);
    if (illustration) {
      await page.locator(".button-grid button").filter({ hasText: "レイヤーリグ" }).click();
      await zip.setInputFiles(stored);
      await stage.waitFor();
      assert.equal((await panel.locator("details").textContent()).includes("確度"), false);
      await pose("開口").click();
      await page.locator(".source-row").filter({ hasText: "レイヤーリグ" }).nth(1).click();
      assert.ok((await panel.locator("summary").innerText()).includes("分離を確認"));
      assert.equal(await pose("通常").getAttribute("aria-pressed"), "true");
    }
    await pose("パッケージ解除").click();
    await zip.setInputFiles(stored);
    await status.filter({ hasText: "検証して適用しました" }).waitFor();
    await stage.waitFor().catch(async error => { console.error(file.name, errors, await panel.innerText()); throw error; });
    assert.equal(await pose("通常").getAttribute("aria-pressed"), "true");
    assert.equal((await panel.locator("details").textContent()).includes("確度"), false);
    assert.ok(buffer.equals(await save()));
    await panel.screenshot({ path: ".artifacts/rig-success.png" });
    if (illustration) {
      for (const failure of ["chunk", "context"]) {
        const fallback = await browser.newPage();
        try {
          if (failure === "chunk") {
            await fallback.route(/LayeredRigWebGlPreview[^/]*$/, route => route.abort());
          } else {
            await fallback.addInitScript(() => {
              const get = HTMLCanvasElement.prototype.getContext;
              HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
                return kind === "webgl2" ? null : get.call(this, kind, ...rest);
              };
            });
          }
          await fallback.goto(target);
          await fallback.locator(".button-grid button").filter({ hasText: "レイヤーリグ" }).click();
          await fallback.locator('.layered-rig-inspector input[accept^=".zip"]').setInputFiles(stored);
          await fallback.getByText(/WebGL2 を利用できない/).waitFor({ timeout: 10000 });
          await fallback.locator(".program-source.selected img.layered-rig-stage-image").waitFor();
          assert.ok(await fallback.getByRole("button", { name: "まばたき", exact: true }).isDisabled());
        } finally {
          await fallback.close();
        }
      }
    }
    await pose("まばたき").click();
    await zip.setInputFiles(stored);
    await pose("通常").and(panel.locator('[aria-pressed="true"]:enabled')).waitFor();
    await stage.evaluate(canvas => canvas.getContext("webgl2").getExtension("WEBGL_lose_context").loseContext());
    await panel.getByText(/WebGL2 を利用できない/).waitFor();
    await page.locator(".program-source.selected img.layered-rig-stage-image").waitFor();
    assert.ok(await pose("開口").isDisabled());
    assert.ok(buffer.equals(await save()));
    await pose("パッケージ解除").click();
  }
  assert.deepEqual(errors, []);
  console.log("LayeredRig Studio checks passed");
} finally {
  await browser.close();
}
