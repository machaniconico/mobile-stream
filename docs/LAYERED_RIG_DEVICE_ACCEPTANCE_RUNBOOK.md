# Layered Rig 実機受け入れ手順

See-through 2D メッシュリグを Android と iOS で取り込み、非公開のテスト配信で受信映像と動作を確認する。両 OS のビルドフラグは既定で OFF。検証用 Debug ビルドでのみ有効化し、フラグ変更・パッケージ・端末ログはコミットしない。端末機種、OS、Git SHA、配信先、実施日時を記録する。

## v1 パッケージの準備

リポジトリのルートで `npm ci` を済ませる。`--force` で置き換えられる既存の出力先は、空か、パッケージで定義された名前の通常ファイルだけを含む実ディレクトリに限る。

See-through の PSD（768×768、指定名のピクセルレイヤー 16 層）から直接作成する場合は、次のコマンドを実行する。最初のコマンドは v1 契約を検証して識別子を表示する。2 番目のコマンドは同じ検証を行い、成功したパッケージを出力先に配置する。既存のパッケージを置き換える場合は、2 番目のコマンドに `--force` を付ける。

```sh
npm run import:layered-rig-psd -- --input ../avatar-spike/seethrough/out/space/seethrough_output.psd \
  --verify-only --json
npm run import:layered-rig-psd -- --input ../avatar-spike/seethrough/out/space/seethrough_output.psd \
  --output .artifacts/layered-rig-device-pkg --json
```

変換済みの rig-proto ディレクトリを使う場合は、次のコマンドを実行する。

```sh
npm run export:layered-rig -- --input ../avatar-spike/rig-proto/public/rig \
  --output .artifacts/layered-rig-device-pkg --force --json
npm run export:layered-rig -- --input .artifacts/layered-rig-device-pkg --verify-only --json
```

いずれの方法でも、検証時と出力時の `packageId` と `packageHash` が一致し、出力に `rig.json` と PNG 20 枚があることを確認する。完全な `packageId`（`rig-` と小文字 hex 64 桁）と `packageHash`（小文字 hex 64 桁）を記録する。転送後も 21 ファイルを同じフォルダに置く。

- **Android**。下記のコマンドで転送する。Files から Download 配下にフォルダがあることを確認し、アプリのフォルダ選択でそのフォルダを指定する。
- **iOS**。フォルダを ZIP にまとめて AirDrop し、ファイル App で保存・展開する。端末内と iCloud Drive の両方に同じフォルダを用意し、iCloud 上のファイルはダウンロードを完了させる。アプリでは展開後のフォルダを指定する。

```sh
adb push .artifacts/layered-rig-device-pkg /sdcard/Download/
```

## Android のビルドと計装テスト

USB デバッグを有効にした実機を接続し、`adb devices -l` で対象を確認する。逐次実行し、計装テストの結果と端末の API レベルを記録する。

```sh
cd android
./gradlew assembleDebug -PliveCasterLayeredRigEnabled=true
./gradlew :app:connectedDebugAndroidTest -PliveCasterLayeredRigEnabled=true
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

`app/build/reports/androidTests/connected/` のレポートで Layered Rig の GLES テストが実行されたことを確認する。Debug アプリが Metro を求める場合はリポジトリルートから `npx react-native start` を起動し、USB 接続では `adb reverse tcp:8081 tcp:8081` を設定する。

## iOS のビルド

ルートで `npm run ios:pods` を実行し、ホストアプリと Broadcast Upload Extension に実機用の署名と App Groups を設定する。

```sh
xcodebuild -workspace ios/MobileLiveCaster.xcworkspace -scheme MobileLiveCaster \
  -configuration Debug -destination 'id=<実機UDID>' \
  -derivedDataPath .artifacts/layered-rig-ios \
  LIVECASTER_LAYERED_RIG_ENABLED=YES build

xcrun devicectl device install app --device '<実機UDID>' \
  .artifacts/layered-rig-ios/Build/Products/Debug-iphoneos/MobileLiveCaster.app
```

Xcode で直接実行する場合は `MobileLiveCaster.xcworkspace` を開き、ホストターゲットの Debug Build Settings で `LIVECASTER_LAYERED_RIG_ENABLED` を一時的に `YES` にする。検証後に元の設定へ戻す。ビルド済みホストの `Info.plist` で `LiveCasterLayeredRigEnabled` が `YES` になり、`PlugIns/MobileLiveCasterBroadcastUpload.appex` が同梱されていることを確認する。実機の ReplayKit 開始画面で対象の Extension を選び、App Group 経由でリグが引き渡され、受信映像に描画されることを確認する。

## 実機チェック L1〜L10

シーンに表示状態の Layered Rig ソースを 1 つ追加する。「パッケージを取り込む」から選択し、配信側の確認には受信端末を使う。

| ID | 操作と合格条件 |
| --- | --- |
| L1 | Android の SAF で Download 内のフォルダを選択して取り込む。準備完了になり、再起動後も参照が残る。選択のキャンセルでは既存の設定が残る。 |
| L2 | iOS のファイル App の端末内ストレージと iCloud Drive からそれぞれ取り込む。両方で準備完了になる。キャンセル後も既存の設定が残る。 |
| L3 | Android・iOS の保存済みシーンの `packageId` をデバッガで確認し、CLI の完全な ID と 3 者が一致する。画面上の省略表示は先頭・末尾の照合に使う。 |
| L4 | Android 7.0 / API 24 の実機でフラグ有効ビルドを起動し、SAF 取り込み、描画、配信開始・停止まで完走する。機種と利用した配信経路を記録する。 |
| L5 | Android の配信設定で RootEncoder と直接 MediaCodec をそれぞれ選び、フラグ有効ビルドで各経路の配信を実施する。直接 MediaCodec は対応端末を使い、選択値と実際の配信経路を記録する。両経路の受信映像に透過リグが表示される。 |
| L6 | 配信中に表示リグの差し替え・削除がロックされる。デバッガで配信中の保持台帳を確認し、参照中のパッケージが掃除対象から外れ、配信終了後に参照が解放されることを確認する。 |
| L7 | iOS の検証端末でメモリ圧迫を再現し、Extension の `memoryTier`、`outputEdge`、受信映像を記録する。新規ロード停止、解像度・更新頻度の縮退、強い圧迫時のリグ停止で配信自体は継続し、圧迫が解消すれば復帰する。 |
| L8 | VoiceOver / TalkBack と端末のフォント拡大を有効化する。取り込み・差し替え・削除確認・再試行にフォーカスが移り、処理中や配信中の無効状態とエラーが読み上げられる。拡大時にボタンや案内が欠けず操作できる。 |
| L9 | 互いに異なる 16 パッケージをシーンで参照したまま 17 個目を取り込み、容量上限で拒否される。別試行で端末の空き容量不足と取り込み中の強制終了を再現する。既存パッケージが残り、再起動後に未完了の一時データが掃除され、容量回復後に取り込みを再試行できる。 |
| L10 | 顔トラッキング OFF で発声・無音を切り替え、マイク連動の口パクと自動まばたきを確認する。ON では顔を検出した状態で口の開閉と左右のまばたきを行い、トラッキング結果が自動動作を上書きすることを受信映像で確認する。 |

## 外観・性能・運用境界

- **外観**。正面・左右向き・口の開閉・左右のまばたきをそれぞれ固定し、プレビューと受信映像を同じポーズと背景で比較する。左右取り違え、重なり順の反転、透過縁の黒・白フリンジ、輪郭の欠けを確認する。明暗 2 種の背景で静止画を保存する。
- **30 分配信**。720p / 30 fps で 30 分間、同一端末・シーン・配信先のリグなしとリグありを計測する。Android は L5 の両経路で計測する。実効 fps、ドロップ、発熱、フレーム処理時間の p95 を記録する。安定区間で 30 fps を維持し、フレーム処理時間の p95 が 1 フレーム予算の約 33.3 ms 以内であることを確認する。iOS は Instruments で Extension 全体のメモリを計測し、40 MB の運用予算以内かを確認する。別途、リグのロードピークと定常時の見積もりの大きい方が 8 MiB 以内であることをデバッガで確認する。
- **運用境界**。縦横回転、ホストのバックグラウンド移行・復帰、短時間のネットワーク切断後の再接続を試す。配信の継続または復帰後に向き・位置・透過が正常に戻ることを受信映像で確認する。PNG 欠落や IHDR 不一致の破損サンプルは別フォルダに作り、差し替えが拒否され、現在のパッケージとシーンが維持されることを確認する。

## 記録

| 日時・担当 | Git SHA / ビルド | 機種・OS / API | 配信先・経路 | CLI の packageId / packageHash | Android / iOS の packageId |
| --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |

| 項目 | 結果（PASS / FAIL / 未実施） | 実測値・現象 | 証跡・再現手順 |
| --- | --- | --- | --- |
| Android 計装テスト |  | 実行件数・失敗件数 |  |
| L1〜L10（1 項目につき 1 行） |  |  |  |
| 外観 |  | ポーズ・背景・左右・透過縁 |  |
| 30 分配信（経路・リグ有無ごと） |  | 解像度・実効 fps・ドロップ率・p95・メモリピーク・温度状態 |  |
| 運用境界（操作ごと） |  | 復帰時間・エラーコード |  |
