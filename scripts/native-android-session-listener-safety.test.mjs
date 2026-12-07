import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const registry = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/AndroidSessionListenerRegistry.kt",
  "utf8"
);
const session = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/LiveCasterModule.kt",
  "utf8"
);

describe("Android session listener safety contract", () => {
  it("keeps generation-scoped registrations in a concurrent registry", () => {
    const dispatch = kotlinBlock(registry, "fun <Snapshot> dispatch(");

    expect(registry).toContain("ConcurrentHashMap<Listener, Registration<Listener>>()");
    expect(registry).toContain("registrations.put(listener, registration)");
    expect(registry).toContain("previousRegistration?.let(::deactivate)");
    expect(registry).toContain("registrations[registration.listener] === registration");
    expect(registry).toContain("registrations.remove(registration.listener, registration)");
    expect(registry).toContain("catch (_: Throwable)");
    expect(registry).toContain("synchronized(registration)");
    expect(registry).toContain("!registration.active || !isCurrent(registration)");
    expect(registry).toContain("registrations.remove(listener)?.let(::deactivate)");
    expect(dispatch).toContain("val registrationSnapshot = registrations.values.toList()");
    expect(dispatch.match(/if \(!isCurrent\(registration\)\)/g)).toHaveLength(1);
    expect(registry).not.toContain("mutableSetOf");
  });

  it("routes initial and copied broadcast snapshots through the registry", () => {
    const addListener = kotlinBlock(session, "fun addListener(");
    const emit = kotlinBlock(session, "private fun emit()");

    expect(session).toContain(
      "private val listeners = AndroidSessionListenerRegistry<(WritableMap) -> Unit>()"
    );
    expect(addListener).toContain("listeners.add(");
    expect(addListener).toContain("snapshotFactory = ::snapshot");
    expect(emit).toContain("val snapshot = snapshot()");
    expect(emit).toContain("listeners.dispatch(");
    expect(emit).toContain("snapshotFactory = { snapshot.copy() }");
    expect(session).not.toContain("mutableSetOf");
  });
});

function kotlinBlock(kotlinText, signature) {
  const signatureIndex = kotlinText.indexOf(signature);
  expect(signatureIndex).toBeGreaterThanOrEqual(0);
  const openingBraceIndex = kotlinText.indexOf("{", signatureIndex + signature.length);
  expect(openingBraceIndex).toBeGreaterThanOrEqual(0);

  let depth = 0;
  for (let index = openingBraceIndex; index < kotlinText.length; index += 1) {
    if (kotlinText[index] === "{") {
      depth += 1;
    } else if (kotlinText[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        return kotlinText.slice(signatureIndex, index + 1);
      }
    }
  }
  throw new Error(`unterminated Kotlin block ${signature}`);
}
