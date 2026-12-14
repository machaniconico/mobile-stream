import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  const warnings = [];
  page.on("console", (message) => {
    if (message.type() === "warning" && message.text().startsWith("Chat speech stop failed")) {
      warnings.push(message.text());
    }
  });
  await page.addInitScript(() => {
    const probe = { active: null, late: null, stops: 0 };
    window.speechStopRetryProbe = probe;
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: class { constructor(text) { this.text = text; } }
    });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        speak(utterance) { probe.active = utterance; },
        cancel() {
          if (!probe.active) return;
          probe.stops += 1;
          if (probe.stops === 1) throw new Error("private synthetic stop error details");
          probe.late = probe.active;
          probe.active = null;
        }
      }
    });
  });
  await page.goto(process.env.MLC_URL ?? "http://127.0.0.1:4372/");
  const panel = page.locator("section.control-panel").filter({ has: page.getByText("コメント読み上げ", { exact: true }) });
  await panel.getByRole("textbox", { name: "コメント", exact: true }).fill("test stop retry");
  await panel.getByRole("button", { name: "テスト読み上げ", exact: true }).click();
  await page.waitForFunction(() => Boolean(window.speechStopRetryProbe.active), null, { timeout: 5000 });
  const shield = page.getByRole("button", { name: "プライバシー保護", exact: true });
  await shield.click();
  await page.waitForFunction(() => window.speechStopRetryProbe.stops === 1, null, { timeout: 5000 });
  await settleApp(page);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /details omitted/i);

  await shield.click();
  await settleApp(page);
  const result = await page.evaluate(() => ({
    attempts: window.speechStopRetryProbe.stops,
    stillActive: Boolean(window.speechStopRetryProbe.active)
  }));
  assert.deepEqual(result, { attempts: 2, stillActive: false }, "second プライバシー保護 must retry the failed speech stop");
  await page.evaluate(() => window.speechStopRetryProbe.late.onend());
  await settleApp(page);
  assert.equal(await page.getByText("Chat speech spoken", { exact: true }).count(), 0);
  assert.equal(warnings.length, 1);
  console.log("PASS: second プライバシー保護 retries failed speech stop without counting the cancelled utterance");
} finally {
  await browser.close();
}

async function settleApp(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
