import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";

const baseline = process.argv.includes("--baseline");
const output = process.env.MLC_SCREENSHOTS ?? ".artifacts/chat-readout-stop-ui";
const url = process.env.MLC_URL ?? "http://127.0.0.1:4372/";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    try {
      await page.addInitScript(() => {
        const probe = { active: null, stopCalls: 0 };
        window.speechUiProbe = probe;
        Object.defineProperty(window, "SpeechSynthesisUtterance", {
          value: class { constructor(text) { this.text = text; } }
        });
        Object.defineProperty(window, "speechSynthesis", { value: {
          speak(utterance) { probe.active = utterance; },
          cancel() {
            if (!probe.active) return;
            probe.stopCalls += 1;
            if (probe.stopCalls <= 2) throw new Error("private mock details");
            probe.active = null;
          }
        } });
      });
      page.on("dialog", (dialog) => dialog.accept());
      await page.goto(url);
      const panel = page.locator("section.control-panel").filter({ has: page.getByText("コメント読み上げ", { exact: true }) });
      await panel.getByRole("button", { name: "読み上げON", exact: true }).waitFor({ timeout: 5000 });
      const retry = panel.getByRole("button", { name: "停止を再試行", exact: true });
      const warning = panel.getByRole("status").filter({ hasText: "読み上げ停止を確認できません" });
      assert.equal(await retry.count(), 0, "healthy readout must not show retry");
      if (!baseline) {
        assert.equal(await panel.getByRole("status").count(), 1, "live region must exist before the first stop failure");
      }
      await panel.getByRole("textbox", { name: "コメント", exact: true }).fill("test stop alert");
      await panel.getByRole("button", { name: "テスト読み上げ", exact: true }).click();
      await page.waitForFunction(() => Boolean(window.speechUiProbe.active), null, { timeout: 5000 });
      const clear = panel.getByRole("button", { name: "クリア", exact: true });
      await clear.click();
      await page.waitForFunction(() => window.speechUiProbe.stopCalls === 1, null, { timeout: 5000 });
      await clear.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${output}/${baseline ? "before" : "unconfirmed"}-${width}.png` });
      assert.equal(await clear.isDisabled(), true);
      if (baseline) {
        assert.equal(await warning.count(), 0, "baseline no longer reproduces missing status");
        console.log(`${width}: baseline has no stop-failure status and Clear is disabled`);
        continue;
      }
      await warning.waitFor({ state: "attached", timeout: 5000 });
      assert.equal(await retry.isEnabled(), true);
      const visibleWarning = panel.locator(".chat-readout-recovery").getByText("読み上げ停止を確認できません", { exact: true });
      const [panelBox, retryBox, warningBox] = await Promise.all([panel.boundingBox(), retry.boundingBox(), visibleWarning.boundingBox()]);
      assert(panelBox && retryBox && warningBox);
      assert(retryBox.x >= panelBox.x && retryBox.x + retryBox.width <= panelBox.x + panelBox.width);
      assert(warningBox.x + warningBox.width <= retryBox.x || warningBox.y + warningBox.height <= retryBox.y);
      await retry.focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => window.speechUiProbe.stopCalls === 2, null, { timeout: 5000 });
      await warning.waitFor({ state: "attached", timeout: 5000 });
      assert.equal(await retry.evaluate((element) => document.activeElement === element), true);
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => window.speechUiProbe.stopCalls === 3 && !window.speechUiProbe.active, null, { timeout: 5000 });
      await retry.waitFor({ state: "detached", timeout: 5000 });
      const readOff = panel.getByRole("button", { name: "読み上げOFF", exact: true });
      assert.equal(await readOff.evaluate((element) => document.activeElement === element), true,
        "successful retry must return keyboard focus to the readout control");
      assert.equal(await panel.getByText("private mock details").count(), 0);
      await page.screenshot({ path: `${output}/recovered-${width}.png` });
      console.log(`${width}: failure status and keyboard retry, repeated rejection, and successful recovery PASS`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
