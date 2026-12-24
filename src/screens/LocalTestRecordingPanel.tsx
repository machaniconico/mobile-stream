import { useId } from "react";
import { createLocalTestRecordingViewModel } from "../domain/localTestRecordingView";
import type { LocalTestRecordingPanelProps } from "../native/useLocalTestRecordingController";

// Revoking an object URL alone does not stop playback of buffered media.
function stopOnDetach(video: HTMLVideoElement | null) {
  if (video) return () => video.pause();
}

export function LocalTestRecordingPanel({ localTestRecording: r, ...options }: LocalTestRecordingPanelProps) {
  const id = useId();
  const url =
    r.runtime.status === "ready" && r.playback?.kind === "object-url" && r.playback.url.startsWith("blob:")
      ? r.playback.url
      : null;
  const vm = createLocalTestRecordingViewModel(r.runtime, { ...r, ...options, hasPlaybackSource: !!url });
  const { clip, mic, progressValue } = vm;
  return (
    <section aria-label={vm.title} className="local-test-recording">
      <h3>{vm.title}</h3>
      <p role="status" data-status={r.runtime.status}>
        {vm.announcement}
      </p>
      {vm.errorText && <p role="alert">{vm.errorText}</p>}
      {vm.stopVisible && (
        <div className="recording-meter">
          <div className="recording-line">
            <strong>{vm.elapsedLabel}</strong>
            <span>{vm.remainingLabel}</span>
          </div>
          <div
            role="progressbar"
            aria-label="録画の経過"
            aria-valuemin={0}
            aria-valuemax={progressValue.max}
            aria-valuenow={progressValue.now}
          >
            <span style={{ width: vm.progress * 100 + "%" }} />
          </div>
        </div>
      )}
      {clip && (
        <>
          {url && (
            <video
              ref={stopOnDetach}
              controls
              playsInline
              preload="metadata"
              aria-label="テスト録画のプレビュー"
              src={url}
            />
          )}
          {vm.playbackUnavailableText && <p>{vm.playbackUnavailableText}</p>}
          <div className="recording-line">
            <strong>{clip.durationLabel}</strong>
            <span>映像あり</span>
            <span>{clip.audioBadge}</span>
          </div>
          <p>{[clip.resolutionLabel, clip.fpsLabel, clip.bitrateLabel, clip.sizeLabel].join(" · ")}</p>
          {vm.audioNoticeText && <p>{vm.audioNoticeText}</p>}
          <div className="recording-line">
            {vm.exportVisible && (
              <button type="button" onClick={() => void r.exportClip()}>
                ダウンロード（任意・ローカルのみ）
              </button>
            )}
            {vm.discardVisible && (
              <button type="button" className="recording-delete" onClick={() => void r.discard()}>
                録画を削除
              </button>
            )}
          </div>
        </>
      )}
      <fieldset disabled={vm.durationDisabled}>
        <legend>録画時間</legend>
        <div className="recording-line">
          {vm.durationOptions.map(({ ms, label, selected }) => (
            <label key={ms}>
              <input
                type="radio"
                name={id + "-duration"}
                value={ms}
                checked={selected}
                onChange={() => r.setDurationMs(ms)}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      {mic.visible && (
        <>
          <label className="recording-mic">
            <input
              type="checkbox"
              checked={mic.checked}
              disabled={mic.disabled}
              aria-describedby={mic.reason ? id + "-mic" : undefined}
              onChange={(event) => r.setIncludeMic(event.target.checked)}
            />
            マイク音声を含める
          </label>
          {mic.reason && <p id={id + "-mic"}>{mic.reason}</p>}
        </>
      )}
      {vm.stopVisible && (
        <button className="recording-stop" type="button" onClick={() => void r.stop()}>
          録画を停止
        </button>
      )}
      {vm.cancelVisible && (
        <button type="button" onClick={() => void r.abort("user")}>
          中止して破棄
        </button>
      )}
      {clip && <p>次の録画を開始すると、現在の録画は削除されます。</p>}
      <button
        className="recording-start"
        type="button"
        aria-disabled={vm.startDisabled}
        aria-describedby={vm.startDisabled ? id : undefined}
        onClick={() => {
          if (!vm.startDisabled) void r.start();
        }}
      >
        テスト録画を開始
      </button>
      {vm.startDisabledReason && <p id={id}>{vm.startDisabledReason}</p>}
      <ul className="recording-notes">
        <li>{vm.privacyNote}</li>
        {vm.fidelityNote && <li>{vm.fidelityNote}</li>}
        {vm.audioScopeNote && <li>{vm.audioScopeNote}</li>}
      </ul>
    </section>
  );
}
