export function createSceneSourceTopologyFingerprint(sources) {
  const canonical = canonicalize(
    sources.map((source, order) => ({ order, kind: source.kind, visible: source.visible }))
  );
  const json = JSON.stringify(canonical);
  return `scene-topology1-h${hashString(json)}-n${json.length.toString(36)}`;
}

export function sceneCompositionFingerprintBindsSourceTopology(
  sceneFingerprint,
  sourceTopologyFingerprint
) {
  return (
    typeof sceneFingerprint === "string" &&
    typeof sourceTopologyFingerprint === "string" &&
    /^scene2-h[0-9a-f]{8}-n[0-9a-z]+-scene-topology1-h[0-9a-f]{8}-n[0-9a-z]+$/u.test(
      sceneFingerprint
    ) &&
    sceneFingerprint.endsWith(`-${sourceTopologyFingerprint}`)
  );
}

function canonicalize(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nestedValue]) => [key, canonicalize(nestedValue)])
    );
  }
  return null;
}

function hashString(value) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
