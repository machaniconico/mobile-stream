import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  anchorKeys, clampAnchorAxis, validateManualAnchors, type AnchorEditorDiagnostics,
  type SingleImageManualAnchors, type SingleImageManualAnchorKey as Key, type SingleImageSourcePoint as Point
} from "../domain/singleImageManualAnchors";
import { rigPercent } from "./LayeredRigControls";

export type LayeredRigAnchorEditorProps = {
  preview: { url: string; width: number; height: number };
  automaticAnchors: SingleImageManualAnchors;
  value: SingleImageManualAnchors;
  pending: boolean;
  locked: boolean;
  issues?: AnchorEditorDiagnostics["issues"];
  onChange: (value: SingleImageManualAnchors) => void;
  onRegenerate: () => void;
};

const names = { eyeL: "左目", eyeR: "右目", mouth: "口", neck: "顎と首の境界" };
const defaults = {
  eyeL: { x: 0.62, y: 0.36 }, eyeR: { x: 0.38, y: 0.36 },
  mouth: { x: 0.5, y: 0.5 }, neck: { x: 0.5, y: 0.64 }
};
const messages = {
  "invalid-point": "画像内に配置してください。",
  "eye-order": "左目を画面右、右目を画面左に置いてください。",
  "mouth-order": "口を両目より下に置いてください。",
  "neck-order": "首を口より下に置いてください。",
  unsupported: "位置を確認してください。"
};
const badges = { eyeL: "L", eyeR: "R", mouth: "口", neck: "首" };
const coords = ({ x, y }: Point) => rigPercent.format(x) + " / " + rigPercent.format(y);
const fixedPercent = new Intl.NumberFormat("ja-JP", {
  style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1
});
type Drag = { id: number; key: Key; offset: Point; origin: Point; moved: boolean; target: HTMLButtonElement };

export function LayeredRigAnchorEditor({ preview, automaticAnchors, value, pending, locked, issues,
  onChange, onRegenerate }: LayeredRigAnchorEditorProps) {
  const id = useId();
  const image = useRef<HTMLImageElement>(null);
  const regenerate = useRef<HTMLButtonElement>(null);
  const drag = useRef<Drag | null>(null);
  const tap = useRef<number | null>(null);
  const [moving, setMoving] = useState<{ key: Key; point: Point }>();
  const [placing, setPlacing] = useState<Key>();
  const [active, setActive] = useState<Key>();
  const [notice, setNotice] = useState("");
  const disabled = pending || locked;
  const editing = !!placing || !!moving;
  const validation = validateManualAnchors(value);
  const errors = validation.issues.length ? validation.issues : issues ?? [];
  const position = (key: Key) => value[key] ?? automaticAnchors[key] ?? defaults[key];

  function cancel() {
    const previous = drag.current;
    drag.current = null;
    tap.current = null;
    if (previous?.target.hasPointerCapture(previous.id)) previous.target.releasePointerCapture(previous.id);
    setMoving(undefined);
    setPlacing(undefined);
  }
  const wasPending = useRef(false);
  useLayoutEffect(() => {
    if (disabled) cancel();
    const button = regenerate.current;
    if (wasPending.current && !disabled && button && !button.disabled) {
      const doc = button.ownerDocument;
      const focused = doc.activeElement;
      if (!focused || focused === doc.body || !focused.isConnected || focused.matches(':disabled, [aria-disabled="true"]')) {
        button.focus();
      }
    }
    wasPending.current = pending;
  }, [disabled, pending]);
  useLayoutEffect(() => {
    if (!editing) return;
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [editing]);
  useLayoutEffect(() => {
    if (!placing || disabled) return;
    const clearTap = (event: globalThis.PointerEvent) => {
      if (tap.current === event.pointerId) tap.current = null;
    };
    const releaseOutside = (event: globalThis.PointerEvent) => {
      // The image handler needs its own release to finish the placement.
      if (event.target !== image.current) clearTap(event);
    };
    window.addEventListener("pointerup", releaseOutside, true);
    window.addEventListener("pointercancel", clearTap, true);
    return () => {
      window.removeEventListener("pointerup", releaseOutside, true);
      window.removeEventListener("pointercancel", clearTap, true);
      tap.current = null;
    };
  }, [placing, disabled]);

  function commit(key: Key, point: Point) {
    cancel();
    setActive(key);
    onChange({ ...value, [key]: point });
    const pixelX = Math.min(preview.width, Math.max(0, Math.round(point.x * preview.width + 1e-6)));
    const pixelY = Math.min(preview.height, Math.max(0, Math.round(point.y * preview.height + 1e-6)));
    setNotice(`${names[key]} ${fixedPercent.format(point.x)} / ${fixedPercent.format(point.y)} (${pixelX}, ${pixelY} px)`);
  }
  function pointer(e: PointerEvent) {
    const rect = image.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
  }
  function move(e: PointerEvent, finish: boolean) {
    const start = drag.current;
    if (disabled || !start || start.id !== e.pointerId) return;
    if (!finish && (e.clientX !== start.origin.x || e.clientY !== start.origin.y)) start.moved = true;
    if (!start.moved) {
      if (finish) cancel();
      return;
    }
    const p = pointer(e);
    const point = { x: clampAnchorAxis(p.x - start.offset.x), y: clampAnchorAxis(p.y - start.offset.y) };
    if (finish) commit(start.key, point);
    else setMoving({ key: start.key, point });
  }
  function adjust(e: KeyboardEvent, key: Key) {
    if (disabled || drag.current || e.metaKey || e.ctrlKey || e.altKey) return;
    const dx = Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft");
    const dy = Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp");
    if (!dx && !dy) return;
    e.preventDefault();
    const p = position(key), step = e.shiftKey ? 5 : 1;
    commit(key, { x: clampAnchorAxis(p.x + dx * step / preview.width),
      y: clampAnchorAxis(p.y + dy * step / preview.height) });
  }
  function control(key: Key) {
    const invalid = errors.some(issue => issue.keys.includes(key));
    return {
      disabled, "aria-invalid": invalid || undefined, "aria-describedby": invalid ? id + "-errors" : undefined,
      onKeyDown: (event: KeyboardEvent) => adjust(event, key), onFocus: () => setActive(key)
    };
  }
  return <div className="rig-editor" aria-busy={pending}>
    <p className="layered-rig-hint" id={id}>左右はキャラクター基準です。部位を選んで画像をタップ、または矢印で1px、Shift併用で5px移動します。</p>
    <div className="rig-presets" role="group" aria-label="調整する部位" aria-describedby={id}>
      {anchorKeys.map(key => <button type="button" key={key} {...control(key)} aria-pressed={placing === key}
        onClick={() => { cancel(); setActive(key); setPlacing(placing === key ? undefined : key); }}>
        {names[key]}<small data-state={value[key] ? "manual" : automaticAnchors[key] ? "auto" : "missing"}>
          {value[key] ? "手動" : automaticAnchors[key] ? "自動" : "未検出"}</small>
        <bdi><span>{fixedPercent.format(position(key).x)} /</span> <span>{fixedPercent.format(position(key).y)}</span></bdi>
      </button>)}
    </div>
    <div className="rig-anchor-frame">
      <div className="rig-anchor-image" data-placing={!!placing}
        style={{ width: 55 * preview.width / preview.height + "vh" }}>
        <img ref={image} draggable={false} src={preview.url} width={preview.width} height={preview.height}
          alt="アンカー調整用の元画像"
          onPointerDown={e => {
            if (placing && !disabled && e.isPrimary && e.button === 0) tap.current = e.pointerId;
          }}
          onPointerUp={e => {
            if (tap.current !== e.pointerId) return;
            tap.current = null;
            if (!placing || disabled || e.button !== 0) return;
            const p = pointer(e);
            if (p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) commit(placing, p);
          }} />
        {anchorKeys.map(key => {
          const p = moving?.key === key ? moving.point : position(key);
          return <button type="button" key={key} {...control(key)} className="rig-anchor-pin" data-part={key}
            aria-label={names[key] + "のピン " + coords(position(key))} data-active={active === key}
            data-placeholder={!value[key] && !automaticAnchors[key]}
            style={{ left: p.x * 100 + "%", top: p.y * 100 + "%" }}
            onPointerDown={e => {
              if (disabled || placing || drag.current || !e.isPrimary || e.button !== 0) return;
              const at = pointer(e);
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { id: e.pointerId, key, target: e.currentTarget,
                origin: { x: e.clientX, y: e.clientY }, moved: false, offset: { x: at.x - p.x, y: at.y - p.y } };
              setActive(key);
              setMoving({ key, point: p });
            }}
            onPointerMove={e => move(e, false)} onPointerUp={e => move(e, true)}
            onPointerCancel={e => { if (drag.current?.id === e.pointerId) cancel(); }}
            onLostPointerCapture={e => { if (drag.current?.id === e.pointerId) cancel(); }}
          ><span className="rig-anchor-badge" aria-hidden="true">{badges[key]}</span></button>;
        })}
      </div>
    </div>
    <span className="rig-anchor-live" aria-live="polite">{notice}</span>
    {!!errors.length && <div id={id + "-errors"} className="layered-rig-error rig-anchor-issues" role="alert">
      {errors.map((error, i) => <div key={i}>{error.keys.map(k => names[k]).join("・")}：{messages[error.reason]}</div>)}
    </div>}
    <div className="rig-anchor-actions">
      <button className="tool-button rig-anchor-reset" type="button" disabled={disabled}
        onClick={() => { cancel(); onChange({}); setNotice("自動検出に戻しました"); }}>リセット</button>
      <button className="tool-button rig-anchor-regenerate" type="button" ref={regenerate} disabled={disabled || !!validation.issues.length}
        onClick={onRegenerate}>この位置で再生成</button>
    </div>
  </div>;
}
