import { useEffect, useRef, useState, type ComponentRef, type Ref } from "react";
import { AccessibilityInfo, Image, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import {
  anchorNames, canMove, directions, moveAnchor, normalizeImageTap, placeAnchor, resetAnchors,
  selectAnchor, setStep, toggleEditor, type AnchorEditor, type Direction, type anchorEditorView
} from "./layeredRigAnchorEditorModel";

type EditorView = ReturnType<typeof anchorEditorView>;
export interface EditorHandlers {
  onEdit(update: (state: AnchorEditor) => AnchorEditor): void;
  onRegenerate(): void;
  onCancel(): void;
}
type ButtonRef = ComponentRef<typeof View>;
interface ButtonProps {
  label: string;
  hint: string;
  spoken?: string;
  selected?: boolean;
  expanded?: boolean;
  disabled: boolean;
  busy?: boolean;
  primary?: boolean;
  buttonRef?: Ref<ButtonRef>;
  onPress(): void;
}

function Button({ label, hint, spoken, selected, expanded, disabled, busy = false, primary, buttonRef, onPress }: ButtonProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.boundary}>
      <Pressable ref={buttonRef} hitSlop={8} accessibilityRole="button" accessibilityLabel={spoken ?? label}
        accessibilityHint={hint} accessibilityState={{ disabled, selected, expanded, busy }} disabled={disabled}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={onPress}
        style={({ pressed }) => [styles.button, selected && styles.selected, primary && styles.primary,
          focused && styles.focus, (pressed || disabled) && styles.dim]}>
        <Text style={[styles.text, selected && styles.active, primary && styles.primaryText]}>{label}</Text>
      </Pressable>
    </View>
  );
}

const badges = { eyeL: "L", eyeR: "R", mouth: "口", neck: "首" };
type EditorProps = EditorHandlers & { view: EditorView };
function Preview({ view, onEdit }: Pick<EditorProps, "view" | "onEdit">) {
  const { session: { preview }, selected } = view.state;
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [width, setWidth] = useState(0);
  const layout = useRef<{ width: number; height: number } | null>(null);
  const touch = useRef<{ x: number; y: number; state: AnchorEditor } | null>(null);
  const ratio = preview.width / preview.height;
  const frameWidth = Math.min(width, 384 * ratio);
  const tooSmall = width > 0 && (frameWidth < 44 || frameWidth / ratio < 46);
  const disabled = !loaded || view.disabled || tooSmall;
  if (failed) return <Text accessibilityRole="alert" style={styles.warning}>画像を表示できません。座標と矢印で調整してください。</Text>;
  return (
    <View style={styles.frame} onLayout={event => {
      if (width !== event.nativeEvent.layout.width) {
        setLoaded(false);
        layout.current = null;
      }
      touch.current = null;
      setWidth(event.nativeEvent.layout.width);
    }}>
      {width > 0 && <Pressable key={width} hitSlop={8} accessibilityRole="image" accessibilityLabel="アンカー位置のプレビュー"
        accessibilityHint={tooSmall ? "矢印で位置を調整します" : anchorNames[selected] + "の位置を画像上で指定します。矢印でも調整できます。"}
        accessibilityState={{ disabled, busy: !loaded }} disabled={disabled}
        style={{ width: frameWidth, aspectRatio: ratio }}
        onLayout={event => { layout.current = event.nativeEvent.layout; touch.current = null; }}
        onTouchStart={({ nativeEvent: e }) => {
          touch.current = e.touches.length === 1 ? { x: e.pageX, y: e.pageY, state: view.state } : null;
        }}
        onTouchMove={({ nativeEvent: e }) => {
          const start = touch.current;
          if (start && Math.hypot(e.pageX - start.x, e.pageY - start.y) > 8) touch.current = null;
        }}
        onTouchCancel={() => { touch.current = null; }}
        onPress={({ nativeEvent: e }) => {
          const start = touch.current;
          touch.current = null;
          if (disabled || !start || start.state !== view.state || !e.changedTouches?.length ||
              Math.hypot(e.pageX - start.x, e.pageY - start.y) > 8) return;
          const point = normalizeImageTap(e, layout.current);
          if (point) onEdit(s => placeAnchor(s, point));
        }}>
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Image accessible={false} style={StyleSheet.absoluteFill} resizeMode="stretch"
          source={{ uri: preview.uri }} onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
        </View>
        {view.pins.map(pin => (
          <View pointerEvents="none" key={pin.key} style={[styles.halo, {
            left: `${pin.point.x * 100}%`, top: `${pin.point.y * 100}%`, zIndex: pin.selected ? 2 : 1
          }]}>
            <View style={[styles.pin, pin.selected && styles.selectedPin, pin.kind === "未検出" && styles.provisional]} />
            <Text allowFontScaling={false} style={[styles.badge, pin.selected && styles.active,
              pin.point.x > 0.5 ? { right: 15 } : { left: 15 }, pin.point.y > 0.5 ? { bottom: 9 } : { top: 9 }]}>
              {badges[pin.key]}
            </Text>
          </View>
        ))}
      </Pressable>}
      {tooSmall && <Text style={styles.warning}>画像の幅または高さが小さいため、矢印で調整してください。</Text>}
    </View>
  );
}

export function LayeredRigAnchorEditorMobile({ view, onEdit, onCancel, onRegenerate }: EditorProps) {
  const { state: s, toggleState, disabled } = view;
  const { width, height } = useWindowDimensions();
  const toggle = useRef<ButtonRef>(null);
  const chip = useRef<ButtonRef>(null);
  const previous = useRef(false);
  const selected = view.pins.find(pin => pin.selected)!;
  const lastDraft = useRef(s.manualDraft);
  const lastPartError = useRef("");
  const partError = s.open && s.pendingGeneration === null ? view.messages.join(" ") : "";
  useEffect(() => {
    if (previous.current === s.open || toggleState.disabled) return;
    const frame = requestAnimationFrame(() => {
      previous.current = s.open;
      const target = s.open ? chip.current : toggle.current;
      if (target) AccessibilityInfo?.sendAccessibilityEvent?.(target, "focus");
    });
    return () => cancelAnimationFrame(frame);
  }, [s.open, s.generation, toggleState.disabled]);
  useEffect(() => {
    const coordinates = s.open && lastDraft.current !== s.manualDraft
      ? anchorNames[s.selected] + "、" + selected.coordinates : "";
    const error = partError !== lastPartError.current ? partError : "";
    lastDraft.current = s.manualDraft;
    lastPartError.current = partError;
    const announcement = [coordinates, error].filter(Boolean).join("。");
    if (announcement) AccessibilityInfo?.announceForAccessibility?.(announcement);
  }, [s.manualDraft, s.open, s.selected, selected.coordinates, partError]);
  return (
    <View style={styles.stack}>
      <Button label="アンカー位置を調整" hint={s.open ? "調整欄を閉じます" : "調整欄を開きます"}
        buttonRef={toggle} {...toggleState} onPress={() => onEdit(toggleEditor)} />
      {s.open && <>
        <View style={styles.row}>
          {view.pins.map(pin => (
            <Button key={pin.key} buttonRef={pin.selected ? chip : undefined} selected={pin.selected} disabled={disabled}
              label={`${anchorNames[pin.key]}（${badges[pin.key]}） ${pin.kind}\n${pin.coordinates}`}
              hint="調整する部位を選びます" onPress={() => onEdit(state => selectAnchor(state, pin.key))} />
          ))}
        </View>
        <Preview key={`${width}/${height}`} view={view} onEdit={onEdit} />
        <View style={styles.row}>
          {([1, 5] as const).map(step => (
            <Button key={step} label={step + "px"} selected={s.stepPx === step} disabled={disabled}
              hint="矢印で移動する距離を選びます" onPress={() => onEdit(state => setStep(state, step))} />
          ))}
          {(Object.keys(directions) as Direction[]).map(direction => (
            <Button key={direction} label={directions[direction][2]} disabled={!canMove(s, direction)}
              spoken={`${anchorNames[s.selected]}を${directions[direction][3]}へ ${s.stepPx} ピクセル移動`}
              hint="元画像上で位置を微調整します" onPress={() => onEdit(state => moveAnchor(state, direction))} />
          ))}
        </View>
        {view.messages.map((message, i) => <Text key={i} style={styles.error} accessibilityRole="alert"
          accessibilityLiveRegion="polite">{message}</Text>)}
        <Button primary label="この位置で再生成" hint="同じ画像からパッケージを作り直します"
          disabled={!view.canRegenerate} busy={toggleState.busy} onPress={onRegenerate} />
        {toggleState.busy
          ? <Button label="再生成を中止" hint="編集を終了して画像を破棄します" disabled={false} onPress={onCancel} />
          : <Button label="リセット" hint="手動の指定を解除します。反映には再生成が必要です"
              disabled={disabled} onPress={() => onEdit(resetAnchors)} />}
      </>}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 8, backgroundColor: "#20202a" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  boundary: { flexGrow: 1, maxWidth: "100%" },
  button: { minHeight: 46, minWidth: 44, padding: 6, borderRadius: 8, borderWidth: 2,
    borderColor: "#343442", justifyContent: "center", alignItems: "center", flexGrow: 1 },
  selected: { borderColor: "#bbf7d0" },
  focus: { borderColor: "#fde68a" },
  primary: { backgroundColor: "#22c55e" },
  primaryText: { color: "#062d18", fontWeight: "700" },
  text: { color: "#f8fafc", textAlign: "center", fontVariant: ["tabular-nums"] },
  active: { color: "#bbf7d0", fontWeight: "700" },
  dim: { opacity: 0.48 },
  warning: { color: "#fde68a" },
  error: { color: "#fecdd3" },
  frame: { alignItems: "center", marginVertical: 10, marginHorizontal: 10 },
  halo: { position: "absolute", width: 18, height: 18, marginTop: -9, marginLeft: -9,
    borderRadius: 9, backgroundColor: "#20202a", padding: 2 },
  pin: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: "#f8fafc" },
  selectedPin: { borderWidth: 4, borderColor: "#bbf7d0" },
  provisional: { borderStyle: "dashed" },
  badge: { position: "absolute", color: "#f8fafc", backgroundColor: "#20202a", fontSize: 13,
    textAlign: "center", width: 20, lineHeight: 20, borderRadius: 4 }
});
