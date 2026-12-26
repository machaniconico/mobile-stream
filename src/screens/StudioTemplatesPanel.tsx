import { useId, useState } from "react";
import { builtInStreamTemplates } from "../domain/streamTemplates";
import type { StreamTemplatesBinding } from "../native/useStreamTemplates";

export function StudioTemplatesPanel({ streamTemplates: binding }: { streamTemplates: StreamTemplatesBinding }) {
  const detailsId = useId();
  const [expanded, setExpanded] = useState(false);
  const [name, setName] = useState("");
  const canSave = name.trim().length > 0;

  function save() {
    if (canSave && binding.save(name)) setName("");
  }

  return (
    <section className="studio-templates-panel" aria-label="配信テンプレート">
      <button type="button" className="studio-templates-disclosure" aria-expanded={expanded} aria-controls={detailsId}
        onClick={() => setExpanded(!expanded)}>
        配信テンプレート
      </button>
      <div id={detailsId} className="studio-templates-details" hidden={!expanded}>
        {expanded && (
          <>
            <ul className="studio-templates-list">
              {[...builtInStreamTemplates, ...binding.custom].map((template, index) => (
                <li className="studio-templates-row" key={template.id}>
                  <span>{template.name}</span>
                  <div className="studio-templates-actions">
                    <button type="button" aria-label={`${template.name}を適用`} disabled={binding.locked}
                      onClick={() => { if (!binding.locked) binding.apply(template.id); }}>
                      適用
                    </button>
                    {index >= builtInStreamTemplates.length && (
                      <button type="button" aria-label={`${template.name}を削除`} onClick={() => binding.remove(template.id)}>
                        削除
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <p className="studio-templates-note">カスタムはこのセッション中のみ、最大8件保存できます。</p>
            <form className="studio-templates-form" onSubmit={(event) => { event.preventDefault(); save(); }}>
              <label className="studio-templates-field">
                テンプレート名
                <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="off"
                  placeholder="例：週末雑談枠" />
              </label>
              <button type="submit" disabled={!canSave}>保存</button>
            </form>
            {binding.canUndo && (
              <button type="button" disabled={binding.locked} onClick={() => { if (!binding.locked) binding.undo(); }}>
                テンプレートの適用を取り消す
              </button>
            )}
            {binding.locked && <p className="studio-templates-lock">配信や設定の処理中、プライバシーシールド作動中は適用と取り消しができません。</p>}
            <p className="studio-templates-status" role="status" aria-live="polite">{binding.message}</p>
          </>
        )}
      </div>
    </section>
  );
}
