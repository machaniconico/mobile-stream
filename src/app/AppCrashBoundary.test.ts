import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AppCrashBoundary } from "./AppCrashBoundary";

describe("application crash recovery boundary", () => {
  it("switches to recovery UI without exposing the caught error", () => {
    const source = readFileSync(new URL("./AppCrashBoundary.tsx", import.meta.url), "utf8");

    expect(AppCrashBoundary.getDerivedStateFromError()).toEqual({ failed: true });
    expect(source).toContain("createUiCrashIncident(this.props.surface, this.attempt)");
    expect(source).toContain("this.props.onIncident?.(incident)");
    expect(source).not.toContain("_error.message");
    expect(source).not.toContain("_info.componentStack");
  });

  it("routes both application entry points through recovery roots", () => {
    const webEntry = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
    const nativeEntry = readFileSync(new URL("../../index.js", import.meta.url), "utf8");
    const webRoot = readFileSync(new URL("./WebAppRoot.tsx", import.meta.url), "utf8");
    const mobileRoot = readFileSync(new URL("../mobile/MobileAppRoot.tsx", import.meta.url), "utf8");
    const mobileApp = readFileSync(new URL("../mobile/MobileApp.tsx", import.meta.url), "utf8");

    expect(webEntry).toContain("<WebAppRoot />");
    expect(nativeEntry).toContain("AppRegistry.registerComponent(appName, () => MobileAppRoot)");
    expect(webRoot).toContain('surface="web"');
    expect(mobileRoot).toContain('surface="mobile"');
    expect(mobileRoot).toContain("const engine = useMemo(() => createMobileLiveCaster(), [])");
    expect(mobileRoot).toContain("await stopNativeStreamWithConfirmation(engine)");
    expect(mobileRoot).toContain("<MobileApp engine={engine} />");
    expect(mobileApp).toContain("suppliedEngine ?? createMobileLiveCaster()");
  });

  it("keeps recovery copy privacy-safe and provides explicit mobile stop confirmation", () => {
    const webRoot = readFileSync(new URL("./WebAppRoot.tsx", import.meta.url), "utf8");
    const mobileRoot = readFileSync(new URL("../mobile/MobileAppRoot.tsx", import.meta.url), "utf8");

    expect(webRoot).toContain("No error details or credentials are shown here.");
    expect(mobileRoot).toContain("Error details and credentials are not displayed.");
    expect(mobileRoot).toContain('setStopStatus("stopped")');
    expect(mobileRoot).toContain('setStopStatus("failed")');
    expect(mobileRoot).toContain('const showStopControls = streamMayBeActive || stopStatus !== "idle"');
    expect(mobileRoot).toContain("{showStopControls ? (");
    expect(webRoot).not.toContain("error.message");
    expect(mobileRoot).not.toContain("error.message");
  });
});
