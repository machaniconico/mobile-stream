import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultStudioProfile, createDestinationFromPreset, defaultAvatarProfile } from "./profiles";
import { createDefaultSceneCollection, createSource } from "./scene";
import {
  applyStudioBackupImport, createStudioBackup, createStudioBackupImportPreview,
  parseStudioBackup, sanitizeStudioBackupServerUrl
} from "./studioBackup";

const streamKey = ["12345", "67890", "-", "secret", "part"].join("");

function state(serverUrl: string) {
  const profile = createDefaultStudioProfile();
  const preset = serverUrl.startsWith("rtmps://") ? "custom-rtmps" : "custom-rtmp";
  profile.destination = { ...createDestinationFromPreset(preset, streamKey), serverUrl };
  return { profile, sceneCollection: createDefaultSceneCollection() };
}

describe("Studio backup S9 on React Native 0.85.3", () => {
  beforeEach(() => {
    const NativeURL = globalThis.URL;
    vi.stubGlobal("URL", class extends NativeURL {
      override get host() {
        return /^rtmps?:$/.test(this.protocol) ? "" : super.host;
      }

      override get pathname() {
        return /^rtmps?:$/.test(this.protocol) ? "/" : super.pathname;
      }
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const credentials = ["user", "pass"].join(":");
  it.each([
    ["rtmp://192.168.1.100:1935/live", "rtmp://192.168.1.100:1935/live"],
    ["rtmps://ingest.example.net/app", "rtmps://ingest.example.net/app"],
    [`rtmp://${credentials}@alias@192.168.1.100:1935/live?auth=xyz#frag`, "rtmp://192.168.1.100:1935/live"]
  ])("round-trips %s as %s", (input, serverUrl) => {
    expect(sanitizeStudioBackupServerUrl(input)).toBe(serverUrl);
    const exported = createStudioBackup({ ...state(input), now: 0 });
    if (!exported.ok) throw new Error(exported.code);
    expect(exported.envelope.profile.destination.serverUrl).toBe(serverUrl);
    expect(exported.envelope.profile.destination.streamKey).toBe("");
    const parsed = parseStudioBackup(exported.json, { secrets: [streamKey] });
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.backup.profile.destination.serverUrl).toBe(serverUrl);
    const result = applyStudioBackupImport(parsed.backup, state(serverUrl));
    expect(result.profile.destination).toMatchObject({ serverUrl, streamKey });
    expect(result.preview.streamKeyPreserved).toBe(true);
  });
});

describe("Studio backup S9", () => {
  it("preserves a remote www avatar URL on export and parse", () => {
    const current = state("rtmp://example.org/live");
    const assetPath = "https://www.example.com/avatar.png";
    current.profile.avatar.assetPath = assetPath;
    const exported = createStudioBackup({ ...current, now: 0 });
    if (!exported.ok) throw new Error(exported.code);
    expect(exported.envelope.profile.avatar.assetPath).toBe(assetPath);
    const parsed = parseStudioBackup(exported.json);
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.backup.profile.avatar.assetPath).toBe(assetPath);
    expect(parsed.backup.strippedLocalAssets).toEqual([]);
  });

  it("strips a remote avatar URL containing the current stream key", () => {
    const current = state("rtmp://example.org/live");
    current.profile.avatar.assetPath = `https://cdn.example.com/${streamKey}/a.png`;
    const exported = createStudioBackup({ ...current, now: 0 });
    if (!exported.ok) throw new Error(exported.code);
    expect(exported.envelope.profile.avatar.assetPath).toBe(defaultAvatarProfile.assetPath);
    expect(exported.envelope.strippedLocalAssets).toEqual([{ type: "avatar" }]);
    expect(exported.json).not.toContain(streamKey);
    const parsed = parseStudioBackup(exported.json, { secrets: [streamKey] });
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.backup.profile).toEqual(exported.envelope.profile);
    expect(parsed.backup.strippedLocalAssets).toEqual(exported.envelope.strippedLocalAssets);
  });

  it("keeps a valid avatar mode when the stream key matches it", () => {
    const current = state("rtmp://example.org/live");
    current.profile.destination.streamKey = "pngtuber";
    current.profile.avatar.mode = "pngtuber";
    const exported = createStudioBackup({ ...current, now: 0 });
    if (!exported.ok) throw new Error(exported.code);
    expect(exported.envelope.profile.avatar.mode).toBe("pngtuber");
    const parsed = parseStudioBackup(exported.json);
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.backup.profile).toEqual(exported.envelope.profile);
  });

  it.each([
    ["A".repeat(70) + "a@b.co", "[email redacted]"],
    ["A".repeat(72) + " a@b.co", "A".repeat(72) + " [email"],
    ["A".repeat(73) + " a@b.co1", "[redacted]"]
  ])("normalizes the redacted avatar name %j before export", (name, redactedName) => {
    const current = state("rtmp://example.org/live");
    current.profile.avatar.name = name;
    const exported = createStudioBackup({ ...current, now: 0 });
    if (!exported.ok) throw new Error(exported.code);
    expect(exported.envelope.profile.avatar.name).toBe(redactedName);
    expect(exported.envelope.profile.avatar.name.length).toBeLessThanOrEqual(80);
    const parsed = parseStudioBackup(exported.json);
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.backup.profile).toEqual(exported.envelope.profile);
  });

  it.each([["", ""], ["rtmp:///app", "https://example.org/live"]])(
    "clears the current key when neither %j nor %j has a usable route", (backupUrl, currentUrl) => {
      const current = state(currentUrl);
      const exported = createStudioBackup({ ...state(backupUrl), now: 0 });
      if (!exported.ok) throw new Error(exported.code);
      const parsed = parseStudioBackup(exported.json, { secrets: [streamKey] });
      if (!parsed.ok) throw new Error(parsed.code);
      // Parsed backups normally have a preset fallback. Exercise the merge guard directly.
      parsed.backup.profile.destination.serverUrl = backupUrl;
      const result = applyStudioBackupImport(parsed.backup, current);
      expect(result.profile.destination.streamKey).toBe("");
      expect(result.preview.streamKeyPreserved).toBe(false);
      expect(result.preview.warnings).toEqual(expect.arrayContaining(["destination-changed", "stream-key-cleared"]));
    }
  );

  it.each(["", "rtmp:/example.org"])("uses an empty preview host for the custom server URL %j", serverUrl => {
    const current = state("");
    const exported = createStudioBackup({ ...current, now: 0 });
    if (!exported.ok) throw new Error(exported.code);
    const parsed = parseStudioBackup(exported.json);
    if (!parsed.ok) throw new Error(parsed.code);
    parsed.backup.profile.destination.serverUrl = serverUrl;
    const result = applyStudioBackupImport(parsed.backup, current);
    expect(result.preview.destinationServerHost).toBe("");
    expect(createStudioBackupImportPreview(parsed.backup, current).destinationServerHost).toBe("");
  });

  it.each([
    "rtmp://192.168.1.100/live",
    "rtmp://203.104.209.71/live",
    "rtmp://192.168.1.100:1935/live",
    "rtmp://203.104.209.71:1935/live",
    "rtmp://[2001:db8::1]:1935/live"
  ])("preserves the same custom route and current key for %s", serverUrl => {
    const current = state(serverUrl);
    const exported = createStudioBackup({ ...current, now: 0 });
    if (!exported.ok) throw new Error(exported.code);
    expect(exported.envelope.profile.destination.serverUrl).toBe(serverUrl);
    const parsed = parseStudioBackup(exported.json, { secrets: [streamKey] });
    if (!parsed.ok) throw new Error(parsed.code);
    const result = applyStudioBackupImport(parsed.backup, current);
    expect(result.profile.destination).toMatchObject({ serverUrl, streamKey });
    expect(result.preview.warnings).not.toContain("destination-changed");
    expect(result.preview.streamKeyPreserved).toBe(true);
  });

  it("drops credentials, query and fragment without losing the IPv4 host", () => {
    const credentials = ["user", "pass"].join(":");
    expect(sanitizeStudioBackupServerUrl(`rtmp://${credentials}@192.168.1.100/live?auth=xyz#frag`))
      .toBe("rtmp://192.168.1.100/live");
  });

  it("removes the whole numeric-prefixed key before phone redaction", () => {
    const current = state("rtmp://example.org/live");
    current.profile.platformPublishing.title = `show ${streamKey} tonight`;
    const exported = createStudioBackup({ ...current, now: 0 });
    if (!exported.ok) throw new Error(exported.code);
    expect(exported.envelope.profile.platformPublishing.title).toBe("show [redacted] tonight");
    expect(exported.json).not.toContain("secretpart");
  });

  it("redacts the stream key before the profile title is truncated", () => {
    const current = state("rtmp://example.org/live");
    const prefix = "x".repeat(80);
    current.profile.platformPublishing.title = prefix + streamKey;
    const exported = createStudioBackup({ ...current, now: 0 });
    if (!exported.ok) throw new Error(exported.code);
    expect(exported.envelope.profile.platformPublishing.title).toBe(prefix + "[redacted]");
    expect(exported.json).not.toContain(streamKey.slice(0, 20));
  });

  it("round-trips 8200 characters of scene text", () => {
    const current = state("rtmp://example.org/live");
    const source = createSource("text");
    if (source.kind !== "text") throw new Error("Expected a text source");
    const text = "text ".repeat(1640);
    current.sceneCollection.scenes[0].sources.push({ ...source, text });
    const exported = createStudioBackup({ ...current, now: 0 });
    if (!exported.ok) throw new Error(exported.code);
    expect(exported.envelope.sceneCollection.scenes[0].sources).toContainEqual(expect.objectContaining({ id: source.id, text }));
    const parsed = parseStudioBackup(exported.json, { secrets: [streamKey] });
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.backup.sceneCollection.scenes[0].sources).toContainEqual(expect.objectContaining({ id: source.id, text }));
  });

  it("rejects known secrets and strips embedded publish keys", () => {
    expect(sanitizeStudioBackupServerUrl(`rtmp://${streamKey}.example/live`, [streamKey])).toBe("");
    expect(sanitizeStudioBackupServerUrl(`rtmp://192.168.1.100/app/${streamKey}`)).toBe("rtmp://192.168.1.100/app");
    expect(sanitizeStudioBackupServerUrl(`rtmp://example.org/path/${streamKey}`, [streamKey])).toBe("");
  });

  it.each([
    "rtmp://999.168.1.100/live",
    "rtmp://[2001:db8:::1]/live",
    "rtmp://example.org:65536/live",
    "rtmp://example.org:abc/live",
    "rtmp://bad host/live",
    "rtmp://example.org/bad path",
    "rtmp://example.org/%20space",
    "rtmp://example.org/%0acontrol",
    "rtmp://example.org/%5Bredacted%5D"
  ])("rejects invalid or unsafe URL %s", serverUrl => {
    expect(sanitizeStudioBackupServerUrl(serverUrl)).toBe("");
  });

  it("rejects an oversized URL before expensive matching", () => {
    const url = "rtmp://example.org/" + "a.".repeat(100000) + "b".repeat(5000);
    const start = performance.now();
    const result = sanitizeStudioBackupServerUrl(url);
    const elapsed = performance.now() - start;
    expect(result).toBe("");
    expect(elapsed).toBeLessThanOrEqual(100);
  });
});
