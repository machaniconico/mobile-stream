import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const target = process.env.MLC_URL ?? "http://127.0.0.1:5173/";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const failures = [];

try {
  for (const action of ["Read Off", "Clear", "Shield"]) {
    const page = await browser.newPage();
    try {
      await verifyCancelledSpeech(page, action);
      console.log(`PASS: ${action} ignores a delayed completion from cancelled speech`);
    } catch (error) {
      failures.push(error);
      console.error(`FAIL: ${action}: ${error.message}`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}

if (failures.length) process.exitCode = 1;

async function verifyCancelledSpeech(page, action) {
  await page.addInitScript(() => {
    let active = null;
    let cancelled = null;
    window.testChatSpeech = {
      started: 0,
      hasCancelled: () => cancelled !== null,
      finishCancelled: () => {
        const previous = cancelled;
        cancelled = null;
        previous.onend();
      },
      finishActive: () => {
        const current = active;
        active = null;
        current.onend();
      }
    };
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: class {
        constructor(text) { this.text = text; }
      }
    });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        speak(utterance) {
          active = utterance;
          window.testChatSpeech.started += 1;
        },
        cancel() {
          if (!active) return;
          cancelled = active;
          active = null;
        }
      }
    });
  });
  if (action === "Clear") page.on("dialog", (dialog) => dialog.accept());
  await page.goto(target);
  const panel = page.locator("section.control-panel").filter({ has: page.getByText("Chat Reader", { exact: true }) });
  const comment = panel.getByRole("textbox", { name: "Comment", exact: true });
  const add = async (text) => {
    await comment.fill(text);
    await panel.getByRole("button", { name: "Test Read", exact: true }).click();
  };
  const spokenLogs = page.getByText("Chat speech spoken", { exact: true });

  await add("cancelled utterance for validation");
  await page.waitForFunction(() => window.testChatSpeech.started === 1, null, { timeout: 5000 });
  if (action === "Read Off") {
    await panel.getByRole("button", { name: "Read On", exact: true }).click();
    await panel.getByRole("button", { name: "Read Off", exact: true }).click();
  } else if (action === "Clear") {
    await panel.getByRole("button", { name: "Clear", exact: true }).click();
  } else {
    await page.getByRole("button", { name: "Shield", exact: true }).click();
  }
  await page.waitForFunction(() => window.testChatSpeech.hasCancelled(), null, { timeout: 5000 });
  if (action === "Read Off") await add("new utterance for validation");

  await page.evaluate(async () => {
    window.testChatSpeech.finishCancelled();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal(await spokenLogs.count(), 0, "cancelled speech emitted success evidence");

  if (action === "Read Off") {
    await page.waitForFunction(() => window.testChatSpeech.started === 2, null, { timeout: 5000 });
    await page.evaluate(() => window.testChatSpeech.finishActive());
    await spokenLogs.waitFor({ state: "attached", timeout: 5000 });
    assert.equal(await spokenLogs.count(), 1, "only the completed new utterance earns success evidence");
  }
}
