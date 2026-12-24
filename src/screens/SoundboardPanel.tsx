import { useId, useRef, useState, type KeyboardEvent } from "react";
import { createSoundboardViewModel } from "../domain/soundboardView";
import type { SoundboardPanelProps } from "../native/useSoundboardController";

export function SoundboardPanel({ soundboard: s, ...options }: SoundboardPanelProps) {
  const uid = useId();
  const editSummary = useRef<HTMLElement>(null);
  const [focus, setFocus] = useState(0);
  const { profile: p, runtime: r } = s;
  const vm = createSoundboardViewModel(p, r, options);
  const { bgm: b, se, pads, structural, transportDisabledReason } = vm;
  if (!r.capability.supported) return <p role="status">{transportDisabledReason}</p>;
  const reasons = [
    ...new Set([structural.reason, transportDisabledReason, b.playReason, ...pads.map((pad) => pad.disabledReason)])
  ];
  const reasonId = (i: number) => uid + "-reason-" + i;
  const disabled = (reason: string | null) =>
    reason ? { "aria-disabled": true, "aria-describedby": reasonId(reasons.indexOf(reason)) } : {};
  const locked = disabled(structural.reason);
  const transport = disabled(transportDisabledReason);
  const activePads = pads.filter((pad) => pad.active).map((pad) => pad.label);
  const status = "BGM · " + b.status + (activePads.length ? " · SE 再生中: " + activePads.join("、") : "");
  function transportAction(action: () => unknown) {
    return () => {
      if (transportDisabledReason) return;
      void action();
    };
  }
  function move(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const grid = e.currentTarget.parentElement!;
    const cols = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
    const delta: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -cols, ArrowDown: cols };
    if (!(e.key in delta)) return;
    e.preventDefault();
    const next = (index + delta[e.key] + pads.length) % pads.length;
    (grid.children[next] as HTMLButtonElement).focus();
  }
  function slider(label: string, value: number, change: (v: number) => void, fade = false) {
    const shown = fade ? value : Math.round(value * 100);
    return (
      <label className="slider-field">
        <span>
          {label}
          <strong>
            {shown}
            {fade ? " ms" : "%"}
          </strong>
        </span>
        <input
          type="range"
          min={0}
          max={fade ? 5000 : 100}
          step={1}
          value={shown}
          aria-valuetext={shown + (fade ? " ミリ秒" : " パーセント")}
          {...(fade ? { ...locked, disabled: options.setupLocked } : {})}
          onChange={(e) => change(e.target.valueAsNumber / (fade ? 1 : 100))}
        />
      </label>
    );
  }
  function master(bus: "bgm" | "se") {
    const name = bus === "bgm" ? "BGM" : "効果音";
    return (
      <div className="sb-line">
        {slider(name + " 音量", p[bus].volume, (v) => s.setVolume(bus, v))}
        <button
          type="button"
          aria-pressed={p[bus].muted}
          aria-label={name + (p[bus].muted ? " ミュート解除" : " ミュート")}
          onClick={() => s.toggleMute(bus)}
        >
          {p[bus].muted ? "ミュート解除" : "ミュート"}
        </button>
      </div>
    );
  }
  const mic = s.micConnected;
  // Same precedence as the view model's ducking label.
  const duck = !r.ducking.enabled
    ? "off"
    : ["unsupported", "mic-unavailable", "mic-muted"].includes(r.ducking.sidechainStatus)
      ? "warn"
      : r.ducking.active
        ? "active"
        : "on";
  return (
    <section className="soundboard" aria-label="サウンドボード">
      <div className="sb-line">
        <strong>サウンドボード</strong>
        <small>配信中も操作できます</small>
      </div>
      <div className="sb-bgm">
        <div className="sb-line">
          <label>
            BGM{" "}
            <select value={b.selectedTrackId} onChange={(e) => void s.selectBgmTrack(e.target.value)}>
              {b.tracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <span className="sb-clock">{b.time}</span>
        </div>
        <div className="sb-line sb-transport">
          <button
            type="button"
            className="sb-play"
            {...disabled(b.playReason)}
            onClick={() => {
              if (b.playReason) return;
              void (b.playing ? s.pauseBgm() : b.paused ? s.resumeBgm() : s.playBgm(b.selectedTrackId));
            }}
          >
            {b.playLabel}
          </button>
          <button type="button" {...transport} onClick={transportAction(s.stopBgm)}>
            停止
          </button>
          <button type="button" className="sb-loop" aria-pressed={b.loop} {...transport} onClick={transportAction(s.toggleLoop)}>
            <span aria-hidden="true" />
            ループ
          </button>
        </div>
        {master("bgm")}
        <div role="status" className="sb-status">
          {vm.noticeMessage ?? status}
        </div>
      </div>
      <div className="sb-duck">
        <div className="sb-line">
          <span className="sb-badge" data-state={duck}>
            <span aria-hidden="true">{{ off: "○", on: "●", active: "↘", warn: "!" }[duck]}</span>
            ダッキング · {vm.ducking.label}
          </span>
          <label className="sb-check">
            <input type="checkbox" checked={p.duckBgm} onChange={() => s.toggleDuck()} /> BGM も下げる
          </label>
        </div>
        {r.capability.sidechain === "mic-analyser" && (
          <button type="button" onClick={() => (mic ? s.disableMicSidechain() : void s.enableMicSidechain())}>
            {mic ? "マイク連動を解除" : "マイク連動を有効化"}
          </button>
        )}
        <small>検出の設定はマイクエフェクトで変更できます。</small>
      </div>
      {master("se")}
      <div role="group" aria-label="効果音パッド" className="sb-pads">
        {pads.map((pad, i) => (
          <button
            type="button"
            key={pad.id}
            aria-label={pad.accessibilityLabel}
            data-active={pad.active}
            tabIndex={Math.min(focus, pads.length - 1) === i ? 0 : -1}
            onFocus={() => setFocus(i)}
            onKeyDown={(e) => move(e, i)}
            aria-disabled={pad.disabled}
            aria-describedby={pad.disabledReason ? reasonId(reasons.indexOf(pad.disabledReason)) : undefined}
            onClick={() => {
              if (pad.disabled) return;
              void s.triggerPad(pad.id);
            }}
          >
            <span aria-hidden="true">{pad.active ? "▶" : String(i + 1).padStart(2, "0")}</span>
            {pad.label}
          </button>
        ))}
      </div>
      <button className="sb-stop" type="button" {...transport} onClick={transportAction(s.stopAllSe)}>
        {se.stopAll.label}
      </button>
      {vm.errorMessage && <div role="alert">{vm.errorMessage}</div>}
      {reasons.map(
        (reason, i) =>
          reason && (
            <small id={reasonId(i)} key={reason}>
              {reason}
            </small>
          )
      )}
      <details>
        <summary ref={editSummary}>音源・フェード・パッド音量を編集</summary>
        <div className="sb-edit">
          {slider("フェードイン", b.fadeInMs, (v) => s.setFade("fadeInMs", v), true)}
          {slider("フェードアウト", b.fadeOutMs, (v) => s.setFade("fadeOutMs", v), true)}
          {r.capability.userImport && (
            <>
              <small>WAV のみ。再読み込み後は音源の再取り込みが必要です。</small>
              <div className="sb-line">
                {(["bgm", "se"] as const).map((bus) => (
                  <button key={bus} type="button" {...locked} onClick={() => {
                    if (structural.importDisabled) return;
                    void s.importClip(bus);
                  }}>
                    {bus === "bgm" ? "BGM" : "効果音"}を取り込む
                  </button>
                ))}
              </div>
            </>
          )}
          {b.userTracks.map((t) => (
            <button
              type="button"
              key={t.id}
              {...locked}
              onClick={() => {
                if (structural.deleteDisabled || !window.confirm("この BGM を削除しますか？")) return;
                void s.removeUserTrack(t.id);
                editSummary.current?.focus();
              }}
            >
              {t.label} を削除
            </button>
          ))}
          {pads.map((pad) => (
            <div key={pad.id}>
              {slider(pad.label, pad.volume, (v) => s.setPadVolume(pad.id, v))}
              {pad.source.kind === "user" && (
                <div className="sb-line">
                  <button
                    type="button"
                    {...locked}
                    onClick={() => {
                      if (structural.renameDisabled) return;
                      const value = window.prompt("効果音の名前", pad.label);
                      if (value !== null) void s.renamePad(pad.id, value);
                    }}
                  >
                    名前を変更
                  </button>
                  <button
                    type="button"
                    {...locked}
                    onClick={() => {
                      if (structural.deleteDisabled || !window.confirm("この効果音を削除しますか？")) return;
                      void s.removeUserPad(pad.id);
                      editSummary.current?.focus();
                    }}
                  >
                    削除
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}
