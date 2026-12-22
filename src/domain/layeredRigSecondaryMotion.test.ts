import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/layered-rig-secondary-motion.json";
import {
  advanceLayeredRigSecondaryMotion as advance,
  computeLayeredRigLayerSway as uniform,
  createLayeredRigSecondaryMotion as create,
  type LayeredRigSecondaryMotion,
  type LayeredRigSway
} from "./layeredRigSecondaryMotion";

const pose = (headYaw = 0, headPitch = 0, headRoll = 0) => ({ headYaw, headPitch, headRoll });
const rest = () => advance(create(), pose(), 0);
const moving = () => advance(rest(), pose(1, -1), 0);

function expectClose(actual: LayeredRigSway, expected: readonly number[]) {
  for (const [axis, value] of actual.entries()) expect(Math.abs(value - expected[axis])).toBeLessThanOrEqual(1e-9);
}

function expectPositiveZero(state: LayeredRigSecondaryMotion) {
  expect(state.settled).toBe(true);
  expect(state.sway).toStrictEqual([0, 0]);
  expect(state.velocity).toStrictEqual([0, 0]);
  expect(state.remainder).toBe(0);
}

function float32Bits(values: readonly number[]) {
  const buffer = new DataView(new ArrayBuffer(4));
  return values.map((value) => {
    buffer.setFloat32(0, value, false);
    return buffer.getUint32(0, false);
  });
}

describe("layered rig secondary motion", () => {
  it("starts at rest and records Float32 input with bounded yaw, pitch and roll", () => {
    const first = advance(create(), pose(0.123456789, 2, -0.456789012), 0);
    expectPositiveZero(first);
    expect(first.lastTimestampUs).toBe(0);
    expect(first.input).toEqual([Math.fround(0.123456789) + 0.25 * Math.fround(-0.456789012), 1]);
    expect(advance(create(), pose(2, -2, 2), 0).input).toEqual([1, -1]);
    expect(advance(create(), pose(-2, 2, -2), 0).input).toEqual([-1, 1]);
    expect(advance(create(), pose(Number.NaN, -Infinity, Infinity), 0).input).toEqual([0, 0]);
  });

  it.each([-1, NaN, Infinity, -Infinity, 0.5])("ignores an invalid timestamp %s", (now) => {
    const uninitialized = create();
    expect(advance(uninitialized, pose(-1), now)).toBe(uninitialized);
    const active = moving();
    expect(advance(active, pose(-1), now)).toBe(active);
  });

  it("ignores backwards timestamps and accepts input at duplicate timestamps without integrating", () => {
    const initial = advance(create(), pose(), 100);
    expect(advance(initial, pose(1), 99)).toBe(initial);
    const changed = advance(initial, pose(1, -1), 100);
    expect(changed.steps).toBe(0);
    expect(changed.sway).toEqual([0, 0]);
    expect(changed.velocity).toEqual([-12, 12]);
    expect(advance(changed, pose(1, -1), 100)).toStrictEqual(changed);
    expect(advance(changed, pose(-1, 1), 99)).toBe(changed);
  });

  it("uses the first integral microsecond across the step boundary and integrates before the impulse", () => {
    const active = moving();
    const before = advance(active, pose(1, -1), 8_333);
    expect(before.sway).toEqual([0, 0]);
    expect(before.velocity).toEqual([-12, 12]);
    expect(before.steps).toBe(0);
    expect(before.remainder).toBe(999_960);
    const after = advance(before, pose(0), 8_334);
    expectClose(after.sway, [-0.08666666666666667, 0.08666666666666667]);
    expectClose(after.velocity, [1.6, -1.6]);
    expect(after.steps).toBe(1);
    expect(after.remainder).toBe(80);
    expect(after).toStrictEqual(advance(active, pose(0), 8_334));
  });

  it.each([
    [249_999, 29, 999_880],
    [250_000, 30, 0],
    [250_001, 30, 0],
    [999_999, 30, 0]
  ])("caps active elapsed time at 250 ms for %i µs", (elapsedUs, steps, remainder) => {
    const after = advance(moving(), pose(1, -1), elapsedUs);
    expect(after.lastTimestampUs).toBe(elapsedUs);
    expect(after.steps).toBe(steps);
    expect(after.remainder).toBe(remainder);
    expect(after.settled).toBe(false);
    if (elapsedUs > 250_000) {
      const atCap = advance(moving(), pose(1, -1), 250_000);
      expect(after.sway).toEqual(atCap.sway);
      expect(after.velocity).toEqual(atCap.velocity);
    }
  });

  it.each([1_000_000, 1_000_001])("resets active motion at a pause of %i µs", (elapsedUs) => {
    const after = advance(moving(), pose(-1, 1), elapsedUs);
    expectPositiveZero(after);
    expect(after.steps).toBe(0);
    expect(after.input).toEqual([-1, 1]);
    expect(after.lastTimestampUs).toBe(elapsedUs);
  });

  it("keeps the latest accepted clock while settled and wakes without integrating idle time", () => {
    const idle = advance(rest(), pose(), 3_000_000);
    expectPositiveZero(idle);
    expect(idle.steps).toBe(0);
    expect(advance(idle, pose(1), 2_999_999)).toBe(idle);
    const after = advance(idle, pose(1), 8_000_000);
    expect(after.sway).toEqual([0, 0]);
    expect(after.velocity).toEqual([-12, 0]);
    expect(after.remainder).toBe(0);
    expect(after.steps).toBe(0);
    expect(after.settled).toBe(false);
  });

  it.each([
    { sway: [NaN, 0] as const },
    { velocity: [0, Infinity] as const },
    { input: [-Infinity, 0] as const },
    { lastTimestampUs: Infinity },
    { remainder: NaN }
  ])("resets non-finite internal state %j at the accepted pose", (invalid) => {
    const after = advance({ ...moving(), ...invalid }, pose(-1, 1), 8_334);
    expectPositiveZero(after);
    expect(after.input).toEqual([-1, 1]);
    expect(after.lastTimestampUs).toBe(8_334);
    expect(after.steps).toBe(0);
  });

  it("clamps both signs of the impulse velocity", () => {
    const initial = advance(create(), pose(1, -1), 0);
    const after = advance(initial, pose(-1, 1), 0);
    expect(after.velocity).toEqual([18, -18]);
    expect(advance(initial, pose(), 0).velocity).toEqual([12, -12]);
    const opposite = advance(create(), pose(-1, 1), 0);
    expect(advance(opposite, pose(1, -1), 0).velocity).toEqual([-18, 18]);
  });

  it("stops outward velocity at both displacement limits and preserves inward velocity", () => {
    const outward = advance({ ...moving(), sway: [0.99, -0.99], velocity: [18, -18] }, pose(1, -1), 8_334);
    expect(outward.sway).toEqual([1, -1]);
    expect(outward.velocity).toEqual([0, 0]);
    const inward = advance({ ...outward, velocity: [-1, 1] }, pose(1, -1), 16_667);
    expectClose(inward.velocity, [-2.066666666666667, 2.066666666666667]);
    expectClose(inward.sway, [0.9827777777777778, -0.9827777777777778]);
  });

  it.each([
    [0.00009999999, 0.00099999999, true],
    [0.0001, 0.001, true],
    [0.00010000001, 0.001, false],
    [0.0001, 0.00100000001, false]
  ])("snaps both axes independently at position %s and speed %s", (position, speed, settled) => {
    const h = 1 / 120;
    // Reverse one integration step to probe the post-step thresholds on both signs.
    const prePosition = position - speed * h;
    const preSpeed = (speed + 144 * prePosition * h) / (1 - 16 * h);
    const state = { ...rest(), settled: false, sway: [prePosition, -prePosition] as const,
      velocity: [preSpeed, -preSpeed] as const };
    const after = advance(state, pose(), 8_334);
    expect(after.settled).toBe(settled);
    if (settled) {
      expectPositiveZero(after);
    } else {
      expect(after.sway).toEqual([position, -position]);
      expect(after.velocity).toEqual([speed, -speed]);
    }
    const mixed = advance({ ...state, sway: [prePosition, 0.5], velocity: [preSpeed, 1] }, pose(), 8_334);
    expect(mixed.settled).toBe(false);
    expect(mixed.sway[0]).toBe(settled ? 0 : position);
    expect(mixed.velocity[0]).toBe(settled ? 0 : speed);
  });

  it("converges to positive zero within two seconds at a steady nonzero head pose", () => {
    const fixed = pose(1, -1, 1);
    let state = advance(advance(create(), pose(-1, 1, -1), 0), fixed, 0);
    const firstStep = advance(state, fixed, 8_334);
    expect(firstStep.sway[0]).toBeLessThan(0);
    expect(firstStep.sway[1]).toBeGreaterThan(0);

    for (let frame = 1; frame <= 240 && !state.settled; frame++) {
      state = advance(state, fixed, Math.ceil(frame * 1_000_000 / 120));
    }
    expectPositiveZero(state);
    expect(state.lastTimestampUs).toBeLessThanOrEqual(2_000_000);
    for (const [index, expression] of [
      { blinkL: 1, blinkR: 0 },
      { blinkL: 0, blinkR: 1 },
      { mouthOpen: 1 },
      { breathingAmplitude: 1 }
    ].entries()) {
      const withExpression = { ...fixed, ...expression };
      state = advance(state, withExpression, 3_000_000 + index * 133_000);
      expectPositiveZero(state);
      expect(state.steps).toBe(0);
    }
  });

  it("agrees at common times across 30/60/120 Hz and 66/133 ms intermediate redraws", () => {
    const inputs = new Map([
      [0, pose(-0.4, 0.3)],
      [222_222, pose(0.7, -0.35, 0.1)],
      [355_556, pose(-0.9, -0.35, 0.8)],
      [588_889, pose(0.4, 0.1, -0.6)]
    ]);
    const checkpoints = Array.from({ length: 21 }, (_, index) => index * 100_000);
    const common = new Set([...inputs.keys(), ...checkpoints]);
    const play = (intermediateUs: number) => {
      const schedule = new Set(common);
      for (let step = 1; step * intermediateUs < 2_000_000; step++) {
        schedule.add(Math.floor(step * intermediateUs));
      }
      let state = create();
      let head = pose();
      let steps = 0;
      const snapshots = [];
      for (const nowUs of [...schedule].sort((a, b) => a - b)) {
        head = inputs.get(nowUs) ?? head;
        state = advance(state, head, nowUs);
        steps += state.steps;
        if (common.has(nowUs)) snapshots.push({ ...state, steps });
      }
      return snapshots;
    };
    const expected = play(1_000_000 / 120);
    for (const intervalUs of [1_000_000 / 60, 1_000_000 / 30, 66_000, 133_000]) {
      expect(play(intervalUs)).toStrictEqual(expected);
    }
  });
});

describe("layered rig sway uniform", () => {
  const anchors = { neck: [160, 120] as const };
  const rect = { x: 100, y: 100, width: 160, height: 80 };

  it("computes signed parallax across clamped depths and applies per-axis displacement caps", () => {
    const front = { id: "front-hair", depth: -1, rect };
    const back = { id: "back-hair", depth: -1, rect };
    expect(uniform(front, anchors, [0.5, 0.5])).toEqual([4, 2.25, 100, Math.fround(1 / 80)]);
    expect(uniform(back, anchors, [0.5, 0.5])).toEqual([-2.5, -1.125, 100, Math.fround(1 / 80)]);
    expect(uniform({ ...front, depth: 2 }, anchors, [0.5, 0.5])).toEqual([4.5, 2.5, 100, Math.fround(1 / 80)]);
    expect(uniform({ ...back, depth: 2 }, anchors, [0.5, 0.5])).toEqual([-4, -2, 100, Math.fround(1 / 80)]);
    expect(uniform({ ...front, depth: 1 }, anchors, [1, -1]).slice(0, 2)).toEqual([8, -4.5]);
    expect(uniform({ ...back, depth: 1 }, anchors, [-1, 1]).slice(0, 2)).toEqual([7, -4]);
    const topwear = { id: "topwear", depth: 1, rect };
    expect(uniform(topwear, anchors, [-1, 1])).toEqual([-2.5, 1.75, 120, Math.fround(1 / 60)]);
  });

  it("sets topwear's root at or below its top edge and bounds the inverse span", () => {
    const shortTopwear = { id: "topwear", depth: 1, rect: { ...rect, height: 15 } };
    expect(uniform(shortTopwear, anchors, [0.25, 0])).toEqual([0.75, 0, 120, 1 / 32]);
    expect(uniform(shortTopwear, { neck: [0, 80] }, [0.25, 0])).toEqual([0.75, 0, 100, 1 / 32]);
    expect(uniform({ ...shortTopwear, id: "front-hair" }, anchors, [0.25, 0])).toEqual([2.25, 0, 100, 1 / 32]);
  });

  it("returns positive zeros for untargeted layers and invalid or signed-zero sway", () => {
    const face = { id: "face", depth: 0.5, rect };
    const hair = { ...face, id: "back-hair" };
    expect(uniform(face, anchors, [1, 1])).toStrictEqual([0, 0, 0, 0]);
    for (const invalid of [[0, -0], [NaN, 1], [-1, Infinity], [-Infinity, 0]] as const) {
      expect(uniform(hair, anchors, invalid)).toStrictEqual([0, 0, 0, 0]);
    }
  });
});

describe("shared secondary motion vectors", () => {
  it.each(fixture.sequences)("matches Double state and Float32 layer bits for $name", ({ frames }) => {
    let state = create();
    const anchors = { neck: [fixture.neck[0], fixture.neck[1]] as const };
    for (const { nowUs, pose: [yaw, pitch, roll], expected } of frames) {
      state = advance(state, pose(yaw, pitch, roll), nowUs);
      const context = `time ${nowUs} μs, pose (${yaw}, ${pitch}, ${roll})`;
      expectClose(state.sway, expected.sway);
      expectClose(state.velocity, expected.velocity);
      expectClose(state.input, expected.input);
      expect(state.steps, context).toBe(expected.steps);
      expect(state.remainder, context).toBe(expected.remainder);
      expect(state.lastTimestampUs, context).toBe(expected.lastTimestampUs);
      expect(state.settled, context).toBe(expected.settled);
      if (expected.settled) expectPositiveZero(state);
      for (const layer of fixture.layers) {
        expect(float32Bits(uniform(layer, anchors, state.sway)), `${context}, layer ${layer.id}`)
          .toEqual(expected.uniformBits[layer.id as keyof typeof expected.uniformBits]);
      }
    }
  });
});
