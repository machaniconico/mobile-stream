# ボイスピッチエンジン実機受け入れ手順

Android と iOS で Legacy と Signalsmith を比較し、非公開のテスト配信で受信音声・映像を確認する。両 OS のビルドフラグは既定で OFF。検証用の成果物は ON と OFF を分けて保存する。

## 準備

- リポジトリのルートで `npm ci` を実行し、`git rev-parse HEAD` を記録する。
- 直接 MediaCodec と RootEncoder を切り替えられる Android 実機、ReplayKit 対応の iOS 実機、受信・録画端末、有線と Bluetooth のヘッドホンを用意する。V7 では Android 15 以降の 16 KB ページ対応実機またはシステムイメージを使う。
- 非公開の RTMP/RTMPS 配信先、比較用の発話素材、映像と同時に音が出る同期確認素材を用意する。同一端末では入力素材、マイク位置、音量、配信設定、配信先をそろえる。A/V ずれ、自己モニター遅延、CPU・温度の許容条件は計測前に記録する。

## Android のビルド

Android SDK、NDK、JDK を用意し、`adb devices -l` で対象を確認する。OFF のビルドでは環境やユーザーの Gradle 設定にもフラグを指定しない。リポジトリのルートから実行する。

```sh
mkdir -p .artifacts/voice-pitch
(
  set -e
  cd android
  ./gradlew assembleDebug
  cp app/build/outputs/apk/debug/app-debug.apk ../.artifacts/voice-pitch/android-off.apk
  ./gradlew assembleDebug -PliveCasterVoicePitchSignalsmithEnabled=true
  cp app/build/outputs/apk/debug/app-debug.apk ../.artifacts/voice-pitch/android-on.apk
)
node scripts/verify-android-voice-pitch-16kb.mjs --apk .artifacts/voice-pitch/android-off.apk --expect=absent
node scripts/verify-android-voice-pitch-16kb.mjs --apk .artifacts/voice-pitch/android-on.apk --expect=present
```

対象の APK を `adb install -r` でインストールする。Debug アプリが Metro を求める場合は、ルートで `npm run mobile:start` を起動し、USB 接続では `adb reverse tcp:8081 tcp:8081` を設定する。Release APK は署名を設定して `./gradlew assembleRelease -PliveCasterVoicePitchSignalsmithEnabled=true` で作成し、V7 で検証する。APK の出力パスと SHA-256 を記録する。

## iOS のビルド

Mac で Xcode と CocoaPods を用意し、ルートで `npm run ios:pods` を実行する。ホストアプリと Broadcast Upload Extension に実機用の署名と App Groups を設定する。`<実機UDID>` を対象の UDID に置き換える。

```sh
xcodebuild -workspace ios/MobileLiveCaster.xcworkspace -scheme MobileLiveCaster \
  -configuration Debug -destination 'id=<実機UDID>' \
  -derivedDataPath .artifacts/voice-pitch/ios-off build
xcodebuild -workspace ios/MobileLiveCaster.xcworkspace -scheme MobileLiveCaster \
  -configuration Debug -destination 'id=<実機UDID>' \
  -derivedDataPath .artifacts/voice-pitch/ios-on \
  LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED=YES build

ios_off=.artifacts/voice-pitch/ios-off/Build/Products/Debug-iphoneos/MobileLiveCaster.app
ios_on=.artifacts/voice-pitch/ios-on/Build/Products/Debug-iphoneos/MobileLiveCaster.app
node scripts/verify-ios-voice-pitch-appex.mjs --expect=no-signalsmith --app="$ios_off"
node scripts/verify-ios-voice-pitch-appex.mjs --expect=signalsmith --app="$ios_on"
node scripts/verify-ios-voice-pitch-legacy-text.mjs --base e4ea9fd8afb6e5f5e25cce246b7c648758fa8ce5
```

`--base` は iOS 統合（PR C）直前の SHA を指定する。実機には `xcrun devicectl device install app --device '<実機UDID>' "$ios_on"` でインストールする。OFF の確認時は `"$ios_off"` を渡す。ReplayKit の開始画面で MobileLiveCaster の Broadcast Upload Extension を選ぶ。Debug で Metro が必要な場合は実機から Mac の Metro に接続する。

## 実機チェック V1〜V8

エンジンを切り替えるときは配信を停止し、選択後に次の配信を開始する。選択値と稼働エンジンを画面と診断ログで照合する。

| ID | 操作と合格条件 |
| --- | --- |
| V1 | OFF ビルドで Android の APK に `liblivecaster_voice_pitch.so` がないことを CLI で確認し、同梱の `.so` を NDK の `llvm-nm -D -C` で確認して `SignalsmithVoicePitchNative` などの JNI シンボルがないことを確かめる。iOS はホストと Extension の Mach-O に Signalsmith のブリッジ・エンジンのマーカーやシンボルがないことを CLI で確認する。両 OS でエンジン選択 UI が表示されず、Signalsmith を保存したプロファイルでも Legacy が稼働し、ピッチを変更した音声が届くことを確認する。 |
| V2 | 4 状態を確認する。① ON で Legacy を選び Legacy が稼働。② ON で Signalsmith を選び、Android 直接 MediaCodec と iOS ReplayKit で Signalsmith が稼働。③ Signalsmith を選んだまま Android は RootEncoder で開始し、iOS は Debug の Extension にデバッガを接続して初回の `MlcVoicePitchEngineCreate` を NULL で戻す。要求は Signalsmith、稼働は Legacy となり、それぞれ `publisher-unsupported` / `engine-create-failed` の理由が表示と診断に反映される。④ OFF で選択 UI が非表示。ON では配信中に選択がロックされることも確認する。 |
| V3 | 男性・女性の通常発話、ささやき声、早口を、両エンジンでそれぞれ −12、−6、+6、+12 半音に変換し、受信音声を録音する。エンジン名を伏せて明瞭さ、フォルマントの自然さ、金属音、ざらつき、音切れを比較する。音程と話の聞き取りに問題がなく、Legacy に対する劣化がないことを確認する。 |
| V4 | 同期素材と発話を使い、アバターの口パクと受信映像・音声のずれを開始直後と安定後に測る。Android 直接 MediaCodec ではエンジンの遅延（フレーム数、サンプルレート）、配信遅延予算、映像タイムラインのオフセットを診断またはデバッガで記録する。Legacy の公称 32 ms と比較し、Signalsmith では報告されたエンジン遅延が予算と映像オフセットに反映されることを確認する。iOS も受信側で同期を測り、両 OS で事前に定めた許容差内に収まり、ずれの増加やタイムスタンプの逆行がないことを確認する。 |
| V5 | 有線と Bluetooth で自己モニターを各 10 分以上使用し、両エンジンでマイク入力からヘッドホン出力までの実測遅延を比較する。実際の入出力経路、遅延の代表値と最大値、途切れとドロップ数を記録する。経路ごとの許容遅延内で、音切れ・ノイズ・ドロップが 0 件であることを確認する。 |
| V6 | 両 OS で同一条件の配信をエンジンごとに 30 分続ける。Android Studio Profiler または Perfetto、iOS Instruments で CPU・メモリの推移とピークを測り、温度状態と音声ドロップを記録する。iOS は ReplayKit Extension プロセス全体のピークが 40 MB 以内であることを確認する。CPU・温度は事前の条件内、音声バッファのオーバーランは両 OS とも 0 件で、配信を完走する。 |
| V7 | ON の Debug と Release APK をそれぞれ `node scripts/verify-android-voice-pitch-16kb.mjs --apk <APK> --expect=present --json` で検証し、JSON を保存する。APK 内の格納位置は Android SDK の `zipalign -c -P 16 -v 4 <APK>` で別途確認する。`adb shell getconf PAGE_SIZE` が `16384` を返す環境で、ページサイズ互換モードを使わずに各 APK のインストール、起動、直接 MediaCodec での配信開始・停止を確認する。各対象 ABI の検証結果と、実行した ABI を記録する。 |
| V8 | [第三者ライセンス通知](THIRD_PARTY_NOTICES.md) に両 OS のフラグ・既定値・iOS の組み込み先と 2 件の MIT 全文があり、[ベンダー情報](../third_party/signalsmith/VENDORED.json) の固定リビジョンと SHA-256 が同梱ソースに一致することを確認する。下記の基準で既定エンジン切り替えの可否を記録する。 |

V7 の環境と APK の確認方法は [Android の 16 KB ページサイズ対応手順](https://developer.android.com/guide/practices/page-sizes?hl=ja) を参照する。

V8 の同梱ファイルの照合には、ルートで `npm test -- scripts/native-voice-pitch-signalsmith.test.mjs -t 'vendored signalsmith sources'` を実行する。

## 既定エンジン切り替えの判定

- **Go**。両 OS の対象経路で V1〜V7 が合格し、V3 で Legacy に対する発話品質の改善を確認できる。V4〜V6 の実測値が事前に定めた条件を満たし、V8 の OSS 確認と全項目の証跡がそろう。
- **No-Go**。不合格・未実施・証跡不足が 1 件でもある場合、または品質改善を確認できない場合は Legacy の既定設定を維持する。

Go の記録は既定値変更を検討するための証跡とする。現行の商業リリースゲートでは Signalsmith が稼働した配信記録は不合格になる。

## 記録

| 日時・担当 | 機種・OS / API・ABI | ビルド種別・フラグ・成果物 / SHA-256 | Git SHA | 配信先・経路・配信設定 |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |

| ID | 結果（PASS / FAIL / 未実施） | 実測値・現象 | 証跡・再現手順 |
| --- | --- | --- | --- |
| V1 |  | APK / Mach-O、UI、稼働エンジン |  |
| V2 |  | 4 状態、要求・稼働エンジン、フォールバック理由、配信中ロック |  |
| V3 |  | 発話条件、半音、明瞭さ、フォルマント、アーティファクト |  |
| V4 |  | 遅延予算、映像オフセット、受信 A/V ずれ、口パク |  |
| V5 |  | 音声経路、時間、遅延、音切れ・ドロップ件数 |  |
| V6 |  | CPU、メモリピーク、温度状態、オーバーラン件数 |  |
| V7 |  | ビルド別 ABI、ELF / ZIP 検証、ページサイズ、配信結果 |  |
| V8 |  | MIT 通知、リビジョン・ハッシュ、Go / No-Go と根拠 |  |
