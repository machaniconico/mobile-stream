import { authorMuteAction, useChatPronunciation, type ChatControlProps } from "../app/useChatPronunciation";

export function ChatPronunciationControls(props: ChatControlProps) {
  const { authors, dictionary, authorLabel, count, summary, hint } = useChatPronunciation(props);
  return (
    <div className="chat-pronunciation-controls">
      <label className="field chat-muted-users">
        <span>{authorLabel} <b>{count}</b></span>
        <textarea aria-label={authorLabel} rows={2} placeholder={"viewer_a\nSmith, John"}
          value={authors.value} onBlur={authors.blur}
          onChange={event => authors.change(event.target.value)} />
        <span>フォーカスを外すと反映されます。</span>
      </label>
      <details className="chat-pronunciation-details">
        <summary>{summary}</summary>
        <label className="field">
          <span>{hint}</span>
          <textarea aria-label="読み仮名辞書" rows={4} placeholder={"w=わら\n888=ぱちぱち"}
            value={dictionary.value} onBlur={dictionary.blur} onChange={event => dictionary.change(event.target.value)} />
        </label>
      </details>
    </div>
  );
}

export function ChatAuthorMuteButton(props: ChatControlProps & { author: string }) {
  const action = authorMuteAction(props);
  return (
    <button type="button" className="chat-pin-button" aria-label={action.accessibleLabel}
      aria-pressed={action.muted} disabled={action.disabled} onClick={action.toggle}>
      {action.label}
    </button>
  );
}
