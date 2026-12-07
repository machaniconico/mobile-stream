import { describe, expect, it } from "vitest";
import { createAudioMonitorSafetyStatus, describeAudioMonitorRoute, normalizeAudioRouteState } from "./audioRoute";
import { createDefaultStudioProfile } from "./profiles";

describe("audio route", () => {
  it("passes headphones-only monitoring when headphones are connected", () => {
    const profile = {
      ...createDefaultStudioProfile().micEffects,
      monitorEnabled: true,
      monitorVolume: 0.5,
      monitorHeadphonesOnly: true
    };
    const route = normalizeAudioRouteState({
      route: "bluetooth-a2dp",
      outputName: "AirPods",
      checkedAt: "2026-06-23T00:00:00.000Z",
      stale: false
    });

    const safety = createAudioMonitorSafetyStatus(profile, route);

    expect(safety.status).toBe("pass");
    expect(safety.headphonesConnected).toBe(true);
    expect(safety.outputName).toBe("AirPods");
  });

  it("fails headphones-only monitoring when output is speaker", () => {
    const profile = {
      ...createDefaultStudioProfile().micEffects,
      monitorEnabled: true,
      monitorVolume: 0.5,
      monitorHeadphonesOnly: true
    };
    const route = normalizeAudioRouteState({
      route: "speaker",
      outputName: "Speaker",
      headphonesConnected: false,
      checkedAt: "2026-06-23T00:00:00.000Z",
      stale: false
    });

    const safety = createAudioMonitorSafetyStatus(profile, route);

    expect(safety.status).toBe("fail");
    expect(safety.summary).toContain("Speaker");
  });

  it("warns when monitoring is on but route detection is stale", () => {
    const profile = {
      ...createDefaultStudioProfile().micEffects,
      monitorEnabled: true,
      monitorVolume: 0.5,
      monitorHeadphonesOnly: true
    };

    const safety = createAudioMonitorSafetyStatus(
      profile,
      normalizeAudioRouteState({
        route: "unknown",
        checkedAt: null,
        stale: true
      })
    );

    expect(safety.status).toBe("warn");
    expect(safety.recommendation).toContain("Refresh route detection");
  });
});

describe("audio monitor operator readout", () => {
  const configured = { monitorEnabled: true, monitorHeadphonesOnly: true, monitorVolume: 0.5 };
  const speaker = normalizeAudioRouteState({ route: "speaker", checkedAt: "2026-06-23T00:00:00.000Z" });
  const headphones = normalizeAudioRouteState({ route: "wired-headset", checkedAt: speaker.checkedAt });
  const readout = (settings: typeof configured, route = speaker) =>
    describeAudioMonitorRoute(settings, createAudioMonitorSafetyStatus(settings, route));

  it("explains the loss and return of a confirmed headphone route without claiming playback", () => {
    expect(readout(configured, headphones).label).toBe("Headphones connected");
    const absent = readout(configured, speaker);
    expect(absent).toMatchObject({ label: "Headphones required", tone: "fail" });
    expect(absent.detail).toContain("Speaker");
    expect(readout(configured, headphones).detail).toMatch(/playback is not confirmed/i);
  });

  it("does not carry forward a stale headphones-connected indication", () => {
    const stale = readout(configured, { ...headphones, stale: true });
    expect(stale).toMatchObject({ label: "Output not confirmed", tone: "warn" });
    expect(stale.detail).not.toContain(headphones.outputName);
  });

  it("distinguishes disabled, zero gain, and unrestricted monitoring", () => {
    expect(readout({ ...configured, monitorEnabled: false }).label).toBe("Off");
    expect(readout({ ...configured, monitorVolume: 0 }).label).toBe("Volume at zero");
    expect(readout({ ...configured, monitorHeadphonesOnly: false })).toMatchObject({
      label: "Speaker output allowed", tone: "warn"
    });
  });
});
