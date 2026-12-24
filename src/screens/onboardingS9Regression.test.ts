import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";

let server: ViteDevServer;
let browser: Browser;
let page: Page;
const action = (id: string) => page.locator(`[data-onboarding-action="${id}"]`);
const dialog = () => page.getByRole("dialog");

beforeAll(async () => {
  server = await createServer({ server: { host: "127.0.0.1", port: 0, hmr: false } });
  await server.listen();
  browser = await chromium.launch({ channel: "chrome" });
});
afterAll(async () => {
  await browser?.close();
  if (server?.httpServer && "closeAllConnections" in server.httpServer) server.httpServer.closeAllConnections();
  await server?.close();
});
beforeEach(async () => {
  page = await browser.newPage();
  page.setDefaultTimeout(5000);
  // Hold manual diagnosis in the running phase even on fast machines.
  await page.route("**/deviceQualityDiagnosisRunner.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `export const runDeviceQualityDiagnosis = async (_, { trigger }) =>
      trigger === "manual" ? new Promise(() => {}) : { status: "failed", failure: "capabilities-unavailable" };`
  }));
  await page.goto(server.resolvedUrls!.local[0]);
  await action("banner-start").waitFor();
}, 30000);
afterEach(async () => { await page?.close(); });

it("keeps Studio mounted on chunk failure and fetches again on reopen and retry", async () => {
  const studio = await page.locator("main.studio-shell").elementHandle();
  if (!studio) throw new Error("Studio missing");
  let attempts = 0;
  await page.route(/\/OnboardingWizardModal\.tsx(\?|$)/, route =>
    ++attempts <= 3 ? route.fulfill({ status: 404 }) : route.continue());
  const retry = page.getByRole("button", { name: "再試行" });
  for (const close of ["button", "Escape", "retry"]) {
    await action("banner-start").click();
    await retry.waitFor();
    expect(await dialog().getAttribute("aria-modal")).toBe("true");
    expect(await studio.evaluate(node => node.isConnected)).toBe(true);
    if (close === "retry") {
      await retry.click();
      break;
    }
    if (close === "Escape") await page.keyboard.press("Escape");
    else await dialog().getByRole("button", { name: "閉じる" }).click();
    await dialog().waitFor({ state: "detached" });
  }
  await action("wizard-close").waitFor();
  expect(attempts).toBe(4);
  expect(await studio.evaluate(node => node.isConnected)).toBe(true);
});

async function blurToBody() {
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
}

it("traps both Tab directions from body and closes from outside the dialog", async () => {
  await action("banner-start").click();
  await action("wizard-close").focus();
  await page.mouse.click(5, 5);
  expect(await action("wizard-close").evaluate(node => node.matches(":focus"))).toBe(true);
  for (const reverse of [false, true]) {
    await blurToBody();
    await page.keyboard.press(reverse ? "Shift+Tab" : "Tab");
    expect(await action(reverse ? "nav-next" : "wizard-close").evaluate(node => node.matches(":focus"))).toBe(true);
    await page.keyboard.press(reverse ? "Tab" : "Shift+Tab");
    expect(await action(reverse ? "wizard-close" : "nav-next").evaluate(node => node.matches(":focus"))).toBe(true);
  }
  await blurToBody();
  await page.keyboard.press("Escape");
  await dialog().waitFor({ state: "detached" });
  await page.locator('[data-onboarding-action="banner-start"]:focus').waitFor();
});

it("recovers keyboard control when Enter disables the diagnosis button", async () => {
  await action("banner-start").click();
  await action("nav-next").click();
  const run = action("diagnosis-run");
  await run.focus();
  await page.keyboard.press("Enter");
  await page.locator('[data-onboarding-action="diagnosis-run"]:disabled').waitFor();
  await page.waitForFunction(() => document.activeElement === document.body);
  await page.keyboard.press("Tab");
  expect(await action("wizard-close").evaluate(node => node.matches(":focus"))).toBe(true);
  await blurToBody();
  await page.keyboard.press("Escape");
  await dialog().waitFor({ state: "detached" });
});
