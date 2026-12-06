import { describe, expect, it } from 'vitest';
import { createDefaultScene, type SceneDocument } from '../domain/scene';
import { applyCurrentWebAvatarRig } from './webAvatarAutoRig';

type Request = Parameters<typeof applyCurrentWebAvatarRig>[1];
type Input = Parameters<typeof applyCurrentWebAvatarRig>[2];
type State = Parameters<typeof applyCurrentWebAvatarRig>[3];
type Rig = Request['expectedRig'];
type Source = SceneDocument['sources'][number];
type Png = Extract<Source, { kind: 'pngtuber' }>;
type Fixture = { scene: SceneDocument; rig: Rig; sourceId: string };

const SCENE_ID = 'scene-web-auto-rig';
const URI = 'blob:web-avatar-a';
const OTHER_URI = 'blob:web-avatar-b';
const ticket = { label: 'current' };
const input = { imageAspectRatio: 0.4 } as Input;
const open: State = { setupLocked: false, latestTicket: ticket };

const isPng = (s: Source): s is Png => s.kind === 'pngtuber';
const targetOf = (scene: SceneDocument, id: string) =>
  scene.sources.find((s) => s.id === id) as Png | undefined;

function fixture(): Fixture {
  const base = createDefaultScene();
  const png = base.sources.find(isPng);
  if (!png) throw new Error('default scene must contain a pngtuber source');
  const rig = Object.freeze({ ...png.illustrationRig, leftEyeX: 0.07 }) as Rig;
  const target = { ...png, imageUri: URI, illustrationRig: rig, locked: false, name: 'Edited avatar' } as Png;
  const sources = base.sources.map((s) => (s.id === png.id ? target : s));
  return { scene: { ...base, id: SCENE_ID, sources } as SceneDocument, rig, sourceId: png.id };
}

function request(f: Fixture, over: Partial<Request> = {}): Request {
  return { sceneId: SCENE_ID, sourceId: f.sourceId, uri: URI, expectedRig: f.rig, ticket, ...over };
}

function withTarget(f: Fixture, patch: Record<string, unknown>, scene = f.scene): SceneDocument {
  const sources = scene.sources.map((s) => (s.id === f.sourceId ? { ...s, ...patch } : s));
  return { ...scene, sources } as SceneDocument;
}

function expectRejected(current: SceneDocument, r: Request, i: Input = input, state: State = open) {
  expect(applyCurrentWebAvatarRig(current, r, i, state)).toBe(current);
}

function expectApplied(f: Fixture, current: SceneDocument, r: Request): SceneDocument {
  const before = structuredClone({ ...f.rig });
  const previousRig = targetOf(current, f.sourceId)!.illustrationRig;
  const next = applyCurrentWebAvatarRig(current, r, input, open);
  expect(next).not.toBe(current);
  expect(next.id).toBe(SCENE_ID);
  const t = targetOf(next, f.sourceId)!;
  expect(t).toMatchObject({ kind: 'pngtuber', imageUri: URI, locked: false, name: 'Edited avatar' });
  expect(t.illustrationRig).toBeDefined();
  expect(t.illustrationRig).not.toEqual(f.rig);
  expect({ ...f.rig }).toEqual(before);
  expect(targetOf(current, f.sourceId)!.illustrationRig).toBe(previousRig);
  for (const s of next.sources.filter((s) => s.id !== f.sourceId)) {
    expect(s).toBe(current.sources.find((o) => o.id === s.id));
  }
  return next;
}

describe('applyCurrentWebAvatarRig stale-commit guards', () => {
  it('applies a computed rig to the current target, preserving other edits without mutation', () => {
    const f = fixture();
    expectApplied(f, f.scene, request(f));
  });

  it('is a no-op when the target is missing or retyped', () => {
    const f = fixture();
    expectRejected(f.scene, request(f, { sourceId: 'missing-source' }));
    expectRejected(withTarget(f, { kind: 'image' }), request(f));
  });

  it('is a no-op when setup is locked or the source is locked', () => {
    const f = fixture();
    expectRejected(f.scene, request(f), input, { setupLocked: true, latestTicket: ticket });
    expectRejected(withTarget(f, { locked: true }), request(f));
  });

  it('leaves a duplicate source with identical URI and rig untouched', () => {
    const f = fixture();
    const duplicate = { ...targetOf(f.scene, f.sourceId)!, id: 'duplicate-avatar', name: 'Duplicate' } as Png;
    const current = { ...f.scene, sources: [...f.scene.sources, duplicate] } as SceneDocument;
    const next = expectApplied(f, current, request(f));
    const dup = targetOf(next, 'duplicate-avatar')!;
    expect(dup).toBe(duplicate);
    expect(dup.illustrationRig).toBe(f.rig);
  });

  it('rejects after the URI changed and applies once it matches again', () => {
    const f = fixture();
    const changed = withTarget(f, { imageUri: OTHER_URI });
    expectRejected(changed, request(f));
    const restored = withTarget(f, { imageUri: URI }, changed);
    expectApplied(f, restored, request(f));
  });

  it('rejects a changed rig but accepts a value-equal rig object', () => {
    const f = fixture();
    const edited = Object.freeze({ ...f.rig, leftEyeX: 0.08 }) as Rig;
    expectRejected(withTarget(f, { illustrationRig: edited }), request(f));
    expectApplied(f, f.scene, request(f, { expectedRig: structuredClone({ ...f.rig }) as Rig }));
  });

  it('rejects missing inference evidence', () => {
    const f = fixture();
    expectRejected(f.scene, request(f), {} as Input);
  });

  it('rejects a superseded ticket after a failed attempt', () => {
    const f = fixture();
    const failedTicket = { label: 'failed' };
    expectRejected(f.scene, request(f, { ticket: failedTicket }), input, open);
    expectRejected(f.scene, request(f), input, { setupLocked: false, latestTicket: { label: 'newer' } });
  });

  it('rejects a request for a different scene id', () => {
    const f = fixture();
    expectRejected(f.scene, request(f, { sceneId: 'other-scene' }));
  });
});
