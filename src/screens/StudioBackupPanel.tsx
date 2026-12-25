import { studioBackupLimits } from "../domain/studioBackup";
import {
  createStudioBackupViewModel, studioBackupCopy as copy, type StudioBackupPanelProps
} from "../native/useStudioBackupController";

export interface StudioBackupWebTransfer {
  download(json: string, fileName: string): void;
  copy(json: string): Promise<void>;
}

export const browserStudioBackupTransfer: StudioBackupWebTransfer = {
  download(json, fileName) {
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    try {
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
    } finally {
      URL.revokeObjectURL(url);
    }
  },
  async copy(json) {
    await navigator.clipboard.writeText(json);
  }
};

export function StudioBackupPanel({
  studioBackup: binding, transfer = browserStudioBackupTransfer
}: StudioBackupPanelProps & { transfer?: StudioBackupWebTransfer }) {
  const vm = createStudioBackupViewModel(binding);
  const button = (id: string, label: string, disabled: boolean, action: () => void) => (
    <button type="button" className={"studio-backup-button-" + id} data-testid={"studio-backup-" + id}
      disabled={disabled} aria-disabled={disabled} onClick={() => { if (!disabled) return action(); }}>
      {label}
    </button>
  );
  function download() {
    const result = binding.onExport();
    if (!result.ok) return;
    try {
      transfer.download(result.json, result.fileName);
      binding.onTransferReport("downloaded");
    } catch {
      binding.onTransferReport("download-failed");
    }
  }
  async function copyJson() {
    const result = binding.onExport();
    if (!result.ok) return;
    try {
      await transfer.copy(result.json);
      binding.onTransferReport("copied");
    } catch {
      binding.onTransferReport("copy-failed");
    }
  }
  async function readFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file || vm.inputDisabled) return;
    try {
      if (file.size > studioBackupLimits.maxChars * 4) binding.onRejectFile("too-large");
      else binding.onDraftTextChange(await file.text());
    } catch {
      binding.onRejectFile("file-read-failed");
    } finally {
      input.value = "";
    }
  }

  return (
    <section className="studio-backup-panel" aria-label={copy.title}>
      <h3 className="studio-backup-title">{copy.title}</h3>
      <p className="studio-backup-description">{copy.description}</p>
      <ul className="studio-backup-notes"><li>{copy.privacyNote}</li><li>{copy.assetNote}</li></ul>
      {vm.lockText && <p role="status" className="studio-backup-lock">{vm.lockText}</p>}
      <div className="studio-backup-actions">
        {button("download", copy.download, vm.exportDisabled, download)}
        {button("copy", copy.copy, vm.exportDisabled, copyJson)}
      </div>
      {vm.exportNote && <p className="studio-backup-export-note">{vm.exportNote}</p>}
      <label className="studio-backup-field">{copy.inputLabel}
        <textarea className="studio-backup-input" data-testid="studio-backup-input" rows={6}
          spellCheck={false} autoComplete="off" disabled={vm.inputDisabled} value={binding.state.draftText}
          onChange={event => binding.onDraftTextChange(event.target.value)} />
      </label>
      <label className="studio-backup-file-label">{copy.fileLabel}
        <input className="studio-backup-file" type="file" accept=".json,application/json" data-testid="studio-backup-file"
          disabled={vm.inputDisabled} onChange={event => readFile(event.target)} />
      </label>
      {button("preview", copy.preview, vm.previewDisabled, binding.onPreview)}
      {vm.previewVisible && (
        <div className="studio-backup-preview">
          <h4>{copy.previewTitle}</h4>
          <dl className="studio-backup-summary">
            {vm.summaryRows.map(row => <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}
          </dl>
          {vm.warningTexts.length > 0 && <ul className="studio-backup-warnings">
            {vm.warningTexts.map(text => <li key={text}>{text}</li>)}
          </ul>}
          <p className="studio-backup-keep-note">{vm.keepNote}</p>
          {button("apply", copy.applyWeb, vm.applyDisabled, binding.onApply)}
          {button("cancel", copy.cancel, vm.locked, binding.onCancelPreview)}
        </div>
      )}
      {vm.statusText && <p className="studio-backup-status" role="status">{vm.statusText}</p>}
      {vm.errorText && <p className="studio-backup-error" role="alert">{vm.errorText}</p>}
      {vm.undoVisible && <div className="studio-backup-recovery">
        {button("undo", copy.undo, vm.undoDisabled, binding.onUndo)}
        <p className="studio-backup-undo-hint">{copy.undoHint}</p>
      </div>}
    </section>
  );
}
