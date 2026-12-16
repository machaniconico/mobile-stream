import { useEffect, useReducer } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import type { AvatarIllustrationRig, AvatarMotion } from "../domain/scene";
import {
  buildMobileStillImageMeshPreviewModel,
  describeMobileStillImageMesh,
  reduceMobileStillImageLoadState,
  type MobileStillImageLoadEvent,
  type MobileStillImageLoadPhase
} from "./mobileStillImageMeshPreview";

export interface MobileStillImageAvatarPreviewProps {
  imageUri: string;
  rig: AvatarIllustrationRig;
  motion: AvatarMotion;
  blink: number;
  mouthOpen: number;
  retryCount: number;
  onLoadStatusChange?(status: MobileStillImageLoadPhase): void;
}

export const MobileStillImageAvatarPreview = (props: MobileStillImageAvatarPreviewProps) => (
  // Keyed by image and retry so a failure or a ready state never carries over to another request.
  <StillImageLoader key={`${props.retryCount}:${props.imageUri}`} {...props} />
);

const StillImageLoader = (props: MobileStillImageAvatarPreviewProps) => {
  const [phase, dispatch] = useReducer(reduceMobileStillImageLoadState, "loading");
  const { onLoadStatusChange } = props;
  // Reported per phase only: the callback identity changes on every parent render.
  useEffect(() => onLoadStatusChange?.(phase), [phase]);
  return <MobileStillImageAvatarFrame {...props} phase={phase} onLoadEvent={dispatch} />;
};

/**
 * Hook-free view of one load phase. It sits inside the clipped, selectable stage source box,
 * so it holds no controls; recovery is MobileStillImageRecoveryList, outside the stage.
 */
export const MobileStillImageAvatarFrame = ({
  imageUri,
  rig,
  motion,
  blink,
  mouthOpen,
  phase,
  onLoadEvent
}: MobileStillImageAvatarPreviewProps & {
  phase: MobileStillImageLoadPhase;
  onLoadEvent(event: MobileStillImageLoadEvent): void;
}) => {
  if (phase === "error") {
    return (
      <View style={styles.frame}>
        <View style={styles.errorGlyph} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <View style={styles.errorGlyphSlash} />
        </View>
        <Text style={styles.errorText}>画像を読み込めません</Text>
      </View>
    );
  }

  const model = buildMobileStillImageMeshPreviewModel(rig, motion, blink, mouthOpen);
  return (
    <View style={styles.frame}>
      <View style={[styles.stage, { transform: model.stageTransform }]}>
        <Image
          accessible
          accessibilityLabel={`静止画アバター。${describeMobileStillImageMesh(model.mesh).label}`}
          source={{ uri: imageUri }}
          style={styles.image}
          resizeMode="contain"
          onLoad={() => onLoadEvent("load")}
          onError={() => onLoadEvent("error")}
        />
      </View>
      {phase === "loading" ? (
        <View style={styles.loadingOverlay} pointerEvents="none">
          <Text style={styles.loadingText} accessibilityLiveRegion="polite">
            画像を読込中
          </Text>
        </View>
      ) : null}
    </View>
  );
};

/** Unclipped recovery controls, one per failed source, rendered beneath the preview stage. */
export const MobileStillImageRecoveryList = ({
  failures,
  onRetry
}: {
  failures: readonly { id: string; name: string }[];
  onRetry(sourceId: string): void;
}) => (
  <>
    {failures.map(({ id, name }) => (
      <View key={id} style={styles.recovery}>
        <Text style={styles.recoveryText} accessibilityRole="alert" accessibilityLiveRegion="polite">
          {`「${name}」の画像を読み込めません`}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`「${name}」の画像を再読み込み`}
          accessibilityHint="失敗が続く場合は画像を選び直してください"
          style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
          onPress={() => onRetry(id)}
        >
          <Text style={styles.retryText}>画像を再読み込み</Text>
        </Pressable>
      </View>
    ))}
  </>
);

const styles = StyleSheet.create({
  frame: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 6
  },
  stage: {
    width: "100%",
    height: "100%"
  },
  image: {
    width: "100%",
    height: "100%"
  },
  loadingOverlay: {
    position: "absolute",
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: "rgba(12, 13, 18, 0.88)"
  },
  loadingText: {
    color: "#9aa4b8",
    fontSize: 11,
    fontWeight: "800"
  },
  recovery: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8
  },
  recoveryText: {
    flexShrink: 1,
    color: "#fecdd3",
    fontSize: 12,
    fontWeight: "800"
  },
  errorGlyph: {
    width: 28,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    borderWidth: 2,
    borderColor: "#fecdd3",
    borderRadius: 4
  },
  errorGlyphSlash: {
    width: 34,
    height: 2,
    backgroundColor: "#fecdd3",
    transform: [{ rotate: "-35deg" }]
  },
  errorText: {
    color: "#fecdd3",
    fontSize: 11,
    fontWeight: "800",
    textAlign: "center"
  },
  retryButton: {
    minHeight: 44,
    minWidth: 88,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#6b7590",
    borderRadius: 8,
    backgroundColor: "#242838",
    paddingHorizontal: 12
  },
  pressed: {
    opacity: 0.78
  },
  retryText: {
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "800"
  }
});
