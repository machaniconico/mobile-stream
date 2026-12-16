import { StyleSheet, Text, View } from "react-native";
import type { AvatarIllustrationRig, AvatarMotion } from "../domain/scene";
import {
  buildMobileStillImageMeshPreviewModel,
  describeMobileStillImageMesh,
  describeMobileStillImageRigMap
} from "./mobileStillImageMeshPreview";

/** Schematic of the rig anchors plus, for mesh-v1, the certified preview lattice at the current pose. */
export const MobileStillImageRigMapCard = ({
  rig,
  motion,
  blink,
  mouthOpen
}: {
  rig: AvatarIllustrationRig;
  motion: AvatarMotion;
  blink: number;
  mouthOpen: number;
}) => {
  const model = buildMobileStillImageMeshPreviewModel(rig, motion, blink, mouthOpen);
  const { mesh, rigMap, latticePoints } = model;
  const badge = describeMobileStillImageMesh(mesh);
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>リグマップ</Text>
        <Text style={[styles.badge, badgeToneStyles[badge.tone]]}>{badge.label}</Text>
      </View>
      <View
        style={styles.map}
        accessible
        accessibilityRole="image"
        accessibilityLabel={describeMobileStillImageRigMap(model)}
      >
        <View
          style={styles.plot}
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          <View style={[styles.faceBand, { top: `${rigMap.faceBand.top}%`, height: `${rigMap.faceBand.height}%` }]} />
          {rigMap.lines.map((line) => (
            <View key={line.label} style={[styles.line, { top: `${line.yPercent}%` }]}>
              {line.side === "left" ? <Text style={styles.lineLabel}>{line.label}</Text> : null}
              <View style={styles.lineRule} />
              {line.side === "right" ? <Text style={styles.lineLabel}>{line.label}</Text> : null}
            </View>
          ))}
          {latticePoints.map((point, index) => (
            <View
              key={index}
              style={[
                styles.point,
                point.displaced && styles.pointDisplaced,
                { left: `${point.xPercent}%`, top: `${point.yPercent}%` }
              ]}
            />
          ))}
          {rigMap.anchors.map((anchor) => (
            <View key={anchor.label} style={[styles.anchor, { left: `${anchor.xPercent}%`, top: `${anchor.yPercent}%` }]}>
              <Text style={styles.anchorLabel} allowFontScaling={false}>
                {anchor.label}
              </Text>
            </View>
          ))}
        </View>
      </View>
      {mesh ? (
        <>
          <Text style={styles.telemetry}>
            頂点 {mesh.vertexCount} / 三角形 {mesh.triangleCount} / 最大変位 {(mesh.maxDisplacement * 100).toFixed(2)}% /
            適用率 {Math.floor(mesh.displacementScale * 100)}%
          </Text>
          <Text style={styles.note}>大きい青緑の点は変位中です。確認用メッシュの表示で、画像の画素は変形しません。</Text>
        </>
      ) : (
        <Text style={styles.note}>折れの確認は「メッシュ」に切り替えると表示されます。</Text>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    gap: 6
  },
  header: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6
  },
  title: {
    color: "#f8fafc",
    fontSize: 11,
    fontWeight: "900"
  },
  badge: {
    overflow: "hidden",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    fontSize: 11,
    fontWeight: "900",
    fontVariant: ["tabular-nums"]
  },
  map: {
    height: 180,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#2b3042",
    borderRadius: 8,
    backgroundColor: "#0c0d12"
  },
  // Inset so anchors and dots on the image edge stay whole.
  plot: {
    position: "absolute",
    top: 10,
    right: 10,
    bottom: 10,
    left: 10
  },
  faceBand: {
    position: "absolute",
    left: 0,
    right: 0,
    borderWidth: 1,
    borderColor: "rgba(45, 212, 191, 0.45)",
    borderRadius: 6,
    backgroundColor: "rgba(45, 212, 191, 0.1)"
  },
  line: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 14,
    marginTop: -7,
    flexDirection: "row",
    alignItems: "center",
    gap: 4
  },
  lineRule: {
    flex: 1,
    height: 1,
    backgroundColor: "rgba(248, 250, 252, 0.5)"
  },
  lineLabel: {
    color: "#f8fafc",
    fontSize: 10,
    lineHeight: 14,
    fontWeight: "900"
  },
  point: {
    position: "absolute",
    width: 3,
    height: 3,
    marginTop: -1.5,
    marginLeft: -1.5,
    borderRadius: 999,
    backgroundColor: "#9aa4b8"
  },
  pointDisplaced: {
    width: 5,
    height: 5,
    marginTop: -2.5,
    marginLeft: -2.5,
    backgroundColor: "#2dd4bf"
  },
  anchor: {
    position: "absolute",
    width: 18,
    height: 18,
    marginTop: -9,
    marginLeft: -9,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.78)",
    borderRadius: 999,
    backgroundColor: "rgba(12, 13, 18, 0.88)"
  },
  anchorLabel: {
    color: "#f8fafc",
    fontSize: 9,
    fontWeight: "900"
  },
  telemetry: {
    color: "#f8fafc",
    fontSize: 11,
    lineHeight: 16,
    fontWeight: "800",
    fontVariant: ["tabular-nums"]
  },
  note: {
    color: "#9aa4b8",
    fontSize: 11,
    lineHeight: 17
  }
});

const badgeToneStyles = StyleSheet.create({
  ready: {
    borderColor: "rgba(34, 197, 94, 0.46)",
    color: "#bbf7d0"
  },
  review: {
    borderColor: "rgba(245, 158, 11, 0.58)",
    color: "#fcd34d"
  },
  blocked: {
    borderColor: "rgba(239, 68, 68, 0.64)",
    color: "#fecdd3"
  },
  neutral: {
    borderColor: "#2b3042",
    color: "#9aa4b8"
  }
});
