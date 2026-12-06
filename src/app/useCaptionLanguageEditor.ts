import { useState } from "react";
import { parseLiveCaptionLanguage } from "../domain/liveCaption";

export const useCaptionLanguageEditor = (appliedLanguage: string, onApply: (language: string) => void) => {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const value = draft ?? appliedLanguage;

  return {
    value,
    invalid,
    changed: value !== appliedLanguage,
    edit(text: string) {
      setDraft(text);
      setInvalid(false);
    },
    apply(text = value) {
      const language = parseLiveCaptionLanguage(text);
      if (language === null) {
        setInvalid(true);
        return;
      }
      setDraft(null);
      setInvalid(false);
      if (language.toLowerCase() !== appliedLanguage.toLowerCase()) {
        onApply(language);
      }
    }
  };
};
