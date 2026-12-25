import { useRef, useState } from "react";
import type { ChatReaderSettings } from "../domain/chatReader";
import {
  formatMutedAuthorsInput, formatPronunciationDictionaryInput, isAuthorMuted, MAX_MUTED_AUTHORS,
  normalizeMutedAuthors, normalizeMutedAuthorsInput, parsePronunciationDictionaryInput, toggleMutedAuthor
} from "../domain/chatPronunciation";

export interface ChatControlProps {
  settings: ChatReaderSettings;
  onSettingsChange(update: Partial<ChatReaderSettings>): void;
}

export function authorMuteAction({ settings, onSettingsChange, author }: ChatControlProps & { author: string }) {
  const muted = isAuthorMuted(author, settings.mutedAuthors);
  const label = muted ? "ミュート解除" : "ミュート";
  return {
    muted, label, accessibleLabel: `${author}を${label}`,
    disabled: !muted && (settings.mutedAuthors?.length ?? 0) >= MAX_MUTED_AUTHORS,
    toggle: () => onSettingsChange({ mutedAuthors: toggleMutedAuthor(settings.mutedAuthors, author) })
  };
}

// Keep separators and unfinished lines while typing. External changes (e.g. history buttons)
// take precedence whenever the draft no longer describes the current settings.
function useDraft<T>(value: T[], format: (items: T[]) => string, parse: (raw: string) => T[], commit: (items: T[]) => void) {
  const [draft, setDraft] = useState<{ raw: string; canonical: string }>();
  const canonical = format(value);
  return {
    value: draft?.canonical === canonical ? draft.raw : canonical,
    change(raw: string) {
      const items = parse(raw);
      setDraft({ raw, canonical: format(items) });
      commit(items);
    },
    blur: () => setDraft(undefined)
  };
}

function useMutedAuthorsDraft({ settings, onSettingsChange }: ChatControlProps) {
  const canonical = formatMutedAuthorsInput(settings.mutedAuthors);
  const pending = useRef<{ raw: string; base: string } | undefined>(undefined);
  const [draft, setDraft] = useState<string>();

  return {
    value: draft ?? canonical,
    dirty: draft !== undefined,
    change(raw: string) {
      pending.current = { raw, base: pending.current?.base ?? canonical };
      setDraft(raw);
    },
    blur() {
      const edit = pending.current;
      if (!edit) return;
      pending.current = undefined;
      setDraft(undefined);

      let mutedAuthors = normalizeMutedAuthorsInput(edit.raw);
      if (edit.base !== canonical) {
        // Keep external changes to names whose membership the draft did not change.
        const base = new Set(normalizeMutedAuthorsInput(edit.base));
        const current = new Set(normalizeMutedAuthorsInput(canonical));
        mutedAuthors = normalizeMutedAuthors([
          ...mutedAuthors.filter(author => !base.has(author) || current.has(author)),
          ...[...current].filter(author => !base.has(author))
        ]);
      }
      if (formatMutedAuthorsInput(mutedAuthors) !== canonical) onSettingsChange({ mutedAuthors });
    }
  };
}

export function useChatPronunciation(props: ChatControlProps) {
  const { settings, onSettingsChange } = props;
  const authors = useMutedAuthorsDraft(props);
  const dictionary = useDraft(settings.pronunciationDictionary ?? [], formatPronunciationDictionaryInput,
    parsePronunciationDictionaryInput, pronunciationDictionary => onSettingsChange({ pronunciationDictionary }));
  return {
    authors, dictionary,
    authorLabel: "ミュートユーザー（1行1名）",
    count: `${settings.mutedAuthors?.length ?? 0}/${MAX_MUTED_AUTHORS}`,
    summary: `読み仮名辞書（${settings.pronunciationDictionary?.length ?? 0}件）`,
    hint: "1行に「表記=読み」を入力（最大32件）。読みが空なら省略します。"
  };
}
