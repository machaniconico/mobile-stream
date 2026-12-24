import { requireNativeComponent, type StyleProp, type ViewStyle } from "react-native";

type Props = { clipId: string; style?: StyleProp<ViewStyle> };
let Player: ReturnType<typeof requireNativeComponent<Props>> | undefined;

export function NativeLocalTestRecordingPlayerView({ clipId, style }: Props) {
  Player ??= requireNativeComponent<Props>("LiveCasterTestRecordingPlayerView");
  return <Player clipId={clipId} style={style} />;
}
