import { useEffect, useId, useState } from "react";
import { MARKER_CATEGORIES, type MarkerCategory } from "../domain/streamMarkers";
import { useStreamMarkers } from "../native/useStreamMarkers";

type MarkerProps = Parameters<typeof useStreamMarkers>[0];
type MarkerEditorProps = Pick<ReturnType<typeof useStreamMarkers>, "canAdd" | "add" | "chapters" | "warnings"> & {
  count: number;
};

export function StreamMarkersPanel({ modalOpen, ...stream }: MarkerProps & { modalOpen?: boolean }) {
  const { markers, canAdd, add, chapters, warnings, sessionId, feedback } = useStreamMarkers(stream);
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();

  useEffect(() => {
    if (!canAdd || typeof window === "undefined") return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || !event.altKey ||
          event.ctrlKey || event.metaKey || event.shiftKey ||
          (event.code !== "KeyK" && event.key.toLowerCase() !== "k")) return;
      const target = event.target as HTMLElement | null;
      const editable = target?.closest?.("[contenteditable]")?.getAttribute("contenteditable");
      if (target?.isContentEditable || /^(?:true|plaintext-only|)$/i.test(editable ?? "false") ||
          target?.closest?.("input, textarea, select") || modalOpen ||
          document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      add();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [add, canAdd, modalOpen]);

  return (
    <section className="stream-markers" aria-label="配信マーカー">
      <div className="stream-markers-row">
        <button type="button" disabled={!canAdd} onClick={() => add()} aria-label="見どころを追加"
          aria-keyshortcuts="Alt+K">見どころ<kbd aria-hidden="true">Alt+K</kbd></button>
        <span>マーカー {markers.length}件</span>
        <button type="button" aria-expanded={expanded} aria-controls={detailsId}
          onClick={() => setExpanded(value => !value)}>マーカー詳細</button>
      </div>
      <div role="status" aria-live="polite">{feedback}</div>
      <div id={detailsId} className="stream-markers-details" hidden={!expanded}>
        {expanded && <MarkerEditor key={sessionId} count={markers.length} canAdd={canAdd} add={add}
          chapters={chapters} warnings={warnings} />}
      </div>
    </section>
  );
}

function MarkerEditor({ count, canAdd, add, chapters, warnings }: MarkerEditorProps) {
  const [category, setCategory] = useState<MarkerCategory>(MARKER_CATEGORIES[0]);
  const [label, setLabel] = useState("");
  return (
    <>
      <div className="stream-markers-row" role="group" aria-label="マーカーの種類">
        {MARKER_CATEGORIES.map(preset => (
          <button key={preset} type="button" aria-pressed={preset === category}
            onClick={() => setCategory(preset)}>{preset}</button>
        ))}
      </div>
      <label className="field">
        <span>ラベル（任意）</span>
        <input value={label} onChange={event => setLabel(event.target.value)} />
      </label>
      <div className="stream-markers-row">
        <button type="button" disabled={!canAdd} onClick={() => add(category, label)}>マーカーを追加</button>
      </div>
      <ChapterExport count={count} chapters={chapters} warnings={warnings} />
    </>
  );
}

function ChapterExport({ count, chapters, warnings }: Pick<MarkerEditorProps, "count" | "chapters" | "warnings">) {
  const [transfer, setTransfer] = useState<{ count: number; pending: boolean; message: string } | null>(null);
  const current = transfer?.count === count ? transfer : null;

  async function copy() {
    if (!chapters || current?.pending) return;
    const fallback = "コピーできませんでした。プレビューからテキストを選択してコピーしてください。";
    if (!navigator.clipboard?.writeText) {
      setTransfer({ count, pending: false, message: fallback });
      return;
    }
    const attempt = { count, pending: true, message: "" };
    setTransfer(attempt);
    let message = "チャプターをコピーしました。";
    try {
      await navigator.clipboard.writeText(chapters);
    } catch {
      message = fallback;
    }
    setTransfer(value => value === attempt ? { count, pending: false, message } : value);
  }

  return (
    <>
      <label className="field">
        <span>チャプタープレビュー</span>
        <textarea readOnly rows={4} value={chapters} />
      </label>
      {!chapters && <p>マーカーはありません。</p>}
      {warnings.length > 0 && (
        <ul className="stream-markers-warnings">{warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
      )}
      <div className="stream-markers-row">
        <button type="button" disabled={!chapters || current?.pending} onClick={copy}>チャプターをコピー</button>
      </div>
      <div role="status" aria-live="polite">{current?.message}</div>
    </>
  );
}
