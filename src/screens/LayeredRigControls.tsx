import { useId } from "react";
import type { LayeredRigPreviewAsset } from "../app/webLayeredRigPreviewAsset";
import type { SingleImageLayeredRigDiagnostics } from "../app/webSingleImageLayeredRigImporter";
import type { LayeredRigPreviewPose } from "./LayeredRigWebGlPreview";

const labels = {
  normal: "通常", blink: "まばたき", mouthOpen: "開口", turnLeft: "左振り向き", turnRight: "右振り向き"
};
export type RigPreset = keyof typeof labels;
export function rigPresetPose(id: RigPreset): LayeredRigPreviewPose | undefined {
  if (id === "normal") return undefined;
  return {
    headYaw: id === "turnLeft" ? -0.75 : id === "turnRight" ? 0.75 : 0,
    headPitch: 0, headRoll: 0, blinkL: Number(id === "blink"), blinkR: Number(id === "blink"),
    mouthOpen: Number(id === "mouthOpen"), breathingAmplitude: 0
  };
}

export function RigPresets({ value, reason, onChange }: {
  value: RigPreset; reason?: string; onChange: (preset: RigPreset) => void;
}) {
  const heading = useId();
  return <>
    <strong id={heading}>表情・姿勢を確認</strong>
    <div className="rig-presets" role="group" aria-labelledby={heading}>
      {(Object.keys(labels) as RigPreset[]).map(id => (
        <button key={id} type="button" disabled={!!reason} aria-pressed={value === id}
          onClick={() => onChange(id)}>{labels[id]}</button>
      ))}
    </div>
    <p className="layered-rig-hint">{reason || "このプレビューだけに反映されます。左右は画面を基準にしています。"}</p>
  </>;
}

type Summary = LayeredRigPreviewAsset["summary"];
const partNames: Record<Summary["parts"][number]["id"], string> = {
  "back-hair": "後ろ髪", legwear: "脚部の衣装", objects: "小物", bottomwear: "下半身の衣装",
  topwear: "上半身の衣装", neck: "首", handwear: "手の装飾", ears: "耳", face: "顔", nose: "鼻", mouth: "口",
  "eyewhite-L": "左の白目", "eyewhite-R": "右の白目", "irides-L": "左の虹彩", "irides-R": "右の虹彩",
  "eyebrow-L": "左眉", "eyebrow-R": "右眉", "eyelash-L": "左まつ毛", "eyelash-R": "右まつ毛", "front-hair": "前髪"
};
export const rigPercent = new Intl.NumberFormat("ja-JP", { style: "percent", maximumFractionDigits: 1 });
const count = (value: number) => value.toLocaleString("ja-JP");

export function LayeredRigDiagnosticsList({ diagnostics, summary }: {
  diagnostics?: SingleImageLayeredRigDiagnostics; summary?: Summary;
}) {
  const { parts, medianRgbError, p95RgbError, reconstructedPixelsTotal, downfitAttempts, warnings } = diagnostics ?? {};
  const rows = summary?.parts ?? parts;
  const alerts = warnings?.length ? <ul className="layered-rig-warnings">
    {warnings.map(warning => <li key={warning}>{warning}</li>)}
  </ul> : null;
  if (!rows) return alerts;
  const structure = summary && `${summary.parts.length} パーツ · ${summary.width} × ${summary.height} px · 頂点 ${count(summary.vertices)}`;
  return <details className="rig-parts">
    <summary>{parts ? `分離を確認 ${parts.filter(p => p.observedPixels > 0).length} / ${parts.length}` : structure}</summary>
    <dl className="layered-rig-diagnostics">
      {structure && <div><dt>パッケージ構成</dt><dd>{structure}</dd></div>}
      {medianRgbError !== undefined && <div><dt>再現誤差（中央値・95%）</dt><dd>{medianRgbError}・{p95RgbError}</dd></div>}
      {reconstructedPixelsTotal !== undefined && <div><dt>補完（各パーツの合計）</dt><dd>{count(reconstructedPixelsTotal)} px</dd></div>}
      {downfitAttempts !== undefined && downfitAttempts > 0 && <div><dt>上限に合わせた縮小</dt><dd>{downfitAttempts} 回</dd></div>}
    </dl>
    {alerts}
    <p className="layered-rig-hint">左右はキャラクター基準です。{parts && "確度は画像内のパーツ判別指標です。"}</p>
    <ul className="rig-part-list">
      {rows.map(({ id }) => {
        const part = parts?.find(row => row.id === id);
        const layer = summary?.parts.find(row => row.id === id);
        return <li key={id}>
          <span>{partNames[id]}<bdi>{id}</bdi></span>
          <div>
            {layer && <div>{layer.width} × {layer.height} px · 頂点 {count(layer.vertices)}</div>}
            {part && <>
              <div>{part.observedPixels > 0 ? "分離を確認" : part.absentOptional ? "元画像に見つからない任意パーツ" : "画素の割り当てなし"}</div>
              <div>観測 {count(part.observedPixels)} px</div>
              {!part.absentOptional && <div>確度 {rigPercent.format(part.confidence)}</div>}
              {part.reconstructedPixels !== undefined && <div>補完 {count(part.reconstructedPixels)} px</div>}
            </>}
          </div>
        </li>;
      })}
    </ul>
  </details>;
}
