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
    const missing = portrait({ missingEye: true }).image;
    const children = SEE_THROUGH_PSD_LAYER_ORDER.map((name, index) => {
      const top = ({ face: 220, neck: 285, mouth: 260, eyelash: 228 })[name] ?? 230;
      const data = new Uint8ClampedArray(80 * 6 * 4);
      for (let i = 0; i < 480; i++) data.set([index * 10, 90, 140, 255], i * 4);
      return { name, left: 350, top, imageData: { width: 80, height: 6, data } };
    });
    return [
      { name: "missing.png", mimeType: "image/png", buffer: PNG.sync.write({ ...missing, data: Buffer.from(missing.data) }) },
      { name: "portrait.png", mimeType: "image/png", buffer: PNG.sync.write({ ...image, data: Buffer.from(image.data) }) },
      { name: "layers.psd", mimeType: "image/vnd.adobe.photoshop", buffer: Buffer.from(writePsd({ width: 768, height: 768, children })) }
    ];
  } finally {
    await fixture.close();
  }
}

// A2-05: JPEG stored sideways, with EXIF orientation 6 (90 degrees clockwise).
async function checkOrientation(page) {
  await page.evaluate(async () => {
    const { importSingleImageLayeredRigFile } = await import("/src/app/webSingleImageLayeredRigImporter.ts");
    const { portrait } = await import("/src/domain/singleImageLayeredRigFixture.ts");
    const { image, detectorAnalysis } = portrait({ opaque: true });
    const { leftEye: eyeR, rightEye: eyeL, mouthCenter: mouth } = detectorAnalysis;
    for (const manualAnchors of [{ eyeL }, { eyeL, eyeR, mouth, neck: { x: 0.5, y: 437 / 768 } }]) {
      const worker = new Worker("/src/app/webSingleImageLayeredRigWorker.ts", { type: "module" });
      try {
        const reply = await new Promise((resolve, reject) => {
          worker.onmessage = event => resolve(event.data);
          worker.onerror = reject;
          const data = image.data.slice();
          worker.postMessage({ ...image, data, manualAnchors, includeAnchorEditorData: true }, [data.buffer]);
        });
        if (!reply?.ok || Object.keys(manualAnchors).some(key =>
          reply.diagnostics.anchorEditor.detectedAnchors[key]?.provenance !== "manual")) throw Error("Worker guidance");
      } finally { worker.terminate(); }
    }
    const original = document.createElement("canvas");
    original.width = image.width;
    original.height = image.height;
    original.getContext("2d").putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
    const rotated = document.createElement("canvas");
    rotated.width = image.height;
    rotated.height = image.width;
    const ctx = rotated.getContext("2d");
    ctx.translate(0, image.width);
    ctx.rotate(-Math.PI / 2);
    ctx.drawImage(original, 0, 0);
    const jpeg = await new Promise(resolve => rotated.toBlob(resolve, "image/jpeg", 1));
    const exif = new Uint8Array([255,225,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,
      1,0,18,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0]);
    const file = new File([jpeg.slice(0,2), exif, jpeg.slice(2)], "orientation.jpg", { type: "image/jpeg" });
    const result = await importSingleImageLayeredRigFile(file, { includeAnchorEditorData: true });
    const bitmap = await createImageBitmap(result.sourcePreview.blob);
    try {
      if (bitmap.width !== image.width || bitmap.height !== image.height) throw Error("EXIF dimensions");
      const context = original.getContext("2d");
      context.drawImage(bitmap, 0, 0);
      if (context.getImageData(328,270,1,1).data[0] > 100) throw Error("EXIF iris alignment");
      const eye = result.diagnostics.anchorEditor?.detectedAnchors.eyeL;
      if (!eye || Math.abs(eye.point.x * 512 - 328) > 5 || Math.abs(eye.point.y * 768 - 270) > 6)
        throw Error("EXIF eye alignment");
    } finally { bitmap.close(); }
  });
}

async function checkEditor(page, panel, stage, file, failure) {
  const button = name => panel.getByRole("button", { name, exact: true });
  const input = panel.locator('input[accept^=".png"]');
  const toggle = button("アンカー位置を調整");
  const editor = panel.locator(".rig-editor");
  const shot = state => panel.screenshot({ path: ".artifacts/rig-anchors-" + state + ".png" });
  const regenerate = button("この位置で再生成");
  const reset = button("リセット");
  const image = editor.locator("img");
  const chip = name => editor.locator(".rig-presets button").filter({ hasText: name });
  const pin = name => editor.locator('button[aria-label^="' + name + 'のピン"]');
  const position = name => pin(name).evaluate(el => [parseFloat(el.style.left), parseFloat(el.style.top)]);
  const original = await stage.elementHandle();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await shot("closed");
  await toggle.press("Enter");
  await image.waitFor();
  const url = await image.getAttribute("src");
  for (const width of [320, 390, 720, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.ok(await editor.locator("button").evaluateAll(nodes => nodes.length === 10 &&
      nodes.every(node => node.offsetWidth >= 44 && node.offsetHeight >= 44)));
  }
  // Reduced motion still gives width a 0.01ms transition. Measure the final content box synchronously.
  const originalStyle = await panel.getAttribute("style");
  for (const width of [239, 240, 359, 360]) {
    const contentWidth = await panel.evaluate((el, width) => {
      el.style.setProperty("transition", "none", "important");
      Object.assign(el.style, { boxSizing: "content-box", width: width + "px", maxWidth: "none" });
      return getComputedStyle(el).width;
    }, width);
    assert.equal(contentWidth, width + "px");
    assert.equal(await editor.locator(".rig-presets").evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length),
      width < 240 ? 1 : width < 360 ? 2 : 4);
    assert.ok(await editor.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  }
  await panel.evaluate((el, style) => {
    if (style === null) el.removeAttribute("style");
    else el.setAttribute("style", style);
  }, originalStyle);
  await shot("open");
  const auto = await position("口");
  await pin("口").click();
  assert.equal(await chip("口").locator("small").textContent(), "自動");
  await chip("口").press("ArrowRight");
  await pin("口").press("Shift+ArrowDown");
  assert.ok(await pin("口").evaluate(el => el.matches(":focus-visible") && getComputedStyle(el).outlineStyle !== "none"));
  const moved = await position("口");
  assert.ok(Math.abs(moved[0] - auto[0] - 100 / 512) < 0.001);
  assert.ok(Math.abs(moved[1] - auto[1] - 500 / 768) < 0.001);
  await reset.press("Enter");
  assert.deepEqual(await position("口"), auto);
  await chip("左目").tap();
  await editor.locator(".rig-anchor-frame").tap({ position: { x: 4, y: 4 } });
  assert.equal(await chip("左目").getAttribute("aria-pressed"), "true");
  const box = await image.boundingBox();
  await image.tap({ position: { x: box.width * 0.25, y: box.height * 0.35 } });
  await chip("右目").click();
  await image.click({ position: { x: box.width * 0.75, y: box.height * 0.35 } });
  assert.ok(await regenerate.isDisabled());
  assert.ok(await chip("右目").evaluate(el => el.getAttribute("aria-invalid") === "true" &&
    !!document.getElementById(el.getAttribute("aria-describedby"))));
  await shot("error");
  await reset.click();
  for (const name of ["左目", "右目"]) {
    await chip(name).click();
    await image.click({ position: { x: box.width / 2, y: box.height / 2 } });
  }
  assert.deepEqual(await position("左目"), await position("右目"));
  await reset.click();
  for (const action of ["Escape", "pointercancel", "commit"]) {
    await pin("口").focus();
    await pin("口").scrollIntoViewIfNeeded();
    const b = await pin("口").boundingBox();
    await page.mouse.move(b.x + 25, b.y + 22);
    await pin("口").evaluate(el => el.addEventListener("pointerdown", e => { el.dataset.pointer = e.pointerId; }, { once: true }));
    await page.mouse.down();
    await page.mouse.move(b.x - 500, b.y + 22);
    assert.equal((await position("口"))[0], 0);
    if (action === "Escape") await page.keyboard.press("Escape");
    if (action === "pointercancel") await pin("口").dispatchEvent("pointercancel", { pointerId: Number(await pin("口").getAttribute("data-pointer")), isPrimary: true });
    await page.mouse.up();
    assert.deepEqual(await position("口"), action === "commit" ? [0, auto[1]] : auto);
  }
  assert.ok(await original.evaluate(canvas => canvas.isConnected));
  await regenerate.click();
  await panel.locator(".layered-rig-status .layered-rig-error").waitFor();
  assert.equal((await position("口"))[0], 0);
  assert.ok(await original.evaluate(canvas => canvas.isConnected));
  await reset.click();
  await regenerate.press("Enter");
  await page.waitForFunction(() => document.activeElement?.textContent === "この位置で再生成" &&
    !document.querySelector(".layered-rig-status .layered-rig-error"));
  assert.equal(await image.getAttribute("src"), url);
  await stage.waitFor();
  await page.getByRole("button", { name: "ソースをロック", exact: true }).click();
  assert.equal(await editor.locator("button:enabled").count(), 0);
  await page.getByRole("button", { name: "ソースのロックを解除", exact: true }).click();

  // Hold a real re-read so pending, cancel and stale completion are deterministic.
  const hold = async () => {
    await page.evaluate(() => {
      const read = File.prototype.arrayBuffer;
      window.anchorReads = 0;
      File.prototype.arrayBuffer = function () {
        window.anchorReads++;
        return new Promise(resolve => {
          window.releaseAnchor = () => {
            File.prototype.arrayBuffer = read;
            resolve(read.call(this));
            delete window.releaseAnchor;
          };
        });
      };
    });
    await regenerate.click();
    await page.waitForFunction(() => typeof window.releaseAnchor === "function");
    assert.equal(await editor.locator("button:enabled").count(), 0);
    assert.ok(await button("キャンセル").evaluate(el => document.activeElement === el));
    assert.equal(await page.evaluate(() => window.anchorReads), 1);
  };
  await chip("口").press("ArrowRight");
  const draft = await position("口");
  await hold();
  await page.getByRole("button", { name: "ソースをロック", exact: true }).click();
  await page.evaluate(() => window.releaseAnchor());
  assert.equal(await editor.locator("button:enabled").count(), 0);
  await page.getByRole("button", { name: "ソースのロックを解除", exact: true }).click();
  assert.deepEqual(await position("口"), draft);
  await hold();
  await shot("pending");
  await button("キャンセル").click();
  assert.equal(await toggle.count(), 0);
  assert.ok(await input.evaluate(el => document.activeElement === el));
  await page.evaluate(() => window.releaseAnchor());
  await input.setInputFiles(failure);
  await image.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  const placeholder = pin("顎と首の境界");
  assert.equal(await placeholder.getAttribute("data-placeholder"), "true");
  await placeholder.tap();
  assert.equal(await chip("顎と首の境界").locator("small").textContent(), "未検出");
  await hold();
  const active = await page.locator(".source-row").evaluateAll(rows => rows.findIndex(row => row.classList.contains("selected")));
  await page.locator(".source-row:not(.selected)").first().click();
  await page.locator(".source-row").nth(active).click();
  assert.equal(await toggle.count(), 0);
  await page.evaluate(() => window.releaseAnchor());
  await input.setInputFiles(file);
  await toggle.waitFor();
  await button("パッケージ解除").click();
  assert.equal(await toggle.count(), 0);
  await input.setInputFiles(file);
  await toggle.waitFor();
  await stage.waitFor();
}

const [failureImage, ...files] = await inputs();
const browser = process.env.MLC_WEBKIT ? await webkit.launch() : await chromium.launch({
  channel: "chrome", args: ["--enable-unsafe-swiftshader"]
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, hasTouch: true, reducedMotion: "reduce" });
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
    if (!illustration) {
      await panel.locator('input[accept^=".png"]').setInputFiles(failureImage);
      await panel.locator(".rig-editor").waitFor();
    }
    await panel.locator(illustration ? 'input[accept^=".png"]' : 'input[accept^=".psd"]').setInputFiles(file);
    await stage.waitFor().catch(async error => { console.error(file.name, errors, await panel.innerText()); throw error; });
    if (!illustration) assert.equal(await pose("アンカー位置を調整").count(), 0);
    if (illustration) {
      await checkOrientation(page);
      await checkEditor(page, panel, stage, file, failureImage);
    }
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
    await page.evaluate(() => window.scrollTo(0, 0));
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
    assert.equal(await pose("アンカー位置を調整").count(), 0);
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
