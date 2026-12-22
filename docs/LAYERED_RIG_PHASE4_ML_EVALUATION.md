# Phase 4 単一画像レイヤーリグ向け前景モデルの評価仕様

前景推定を補助するモデル候補を、変換物と実行環境の組み合わせごとに評価する。ここに記す予算と判定値は採用条件であり、実測結果は評価報告に記録する。

## 既存契約と共通プロファイル

| 項目 | 評価仕様 |
| --- | --- |
| サイズ・入力 | 全ターゲットで **15 MiB 以下（15,728,640 bytes）**、固定の各入力軸 `320～512 px`。Web の現行ハード上限は 16 MiB、両マニフェストの入力軸上限は 1024 px。15 MiB と 320～512 px は Phase 4 の採用条件として適用する。 |
| Web | Phase 2 と同じ RGB、Float32 NCHW `[1,3,H,W]`、アルファを掛けた RGB のバイリニアリサイズ。現行処理は指定寸法への直接リサイズなので、非正方形での歪みを評価する。`mean`・`std` とテンソル名は変換物ごとに固定。実機で WebGPU、単一スレッド WASM、WebGPU 失敗時の WASM を確認する。 |
| モバイル | iOS は `coreml-mlpackage`、Android はまず `onnx-ort-mobile` の CPU/XNNPACK を評価する。`tflite-litert` は既存の許容形式として比較可能。TypeScript ブリッジは `sha256` の書式とマニフェストを検証する。既定ネイティブランナーはモデル未配備を返すため、実バイトの検証・推論・計測は独立ベンチで実施し、現行アプリはモックと未配備フォールバックで確認する。 |
| 出力 | 単一の前景確率面 `[1,1,H,W]`。logit を出すモデルはエクスポート時に sigmoid を組み込む。Web は Float32 `[0,1]`、または `Uint8` を受け取り、ソース座標の prior に戻す。モバイルの比較では同じ確率面をソースサイズで `round(255p)` に量子化する。パーツ判定は現行ルールを使う。 |

Web ではダウンロードとキャッシュの両方で上限と SHA-256 を確認する。モバイルでマニフェストが受理された結果は、モデルのハッシュ検証や推論の証拠と区別する。 [Web のロード・前後処理](../src/app/webLayeredRigOrtMattingBackend.ts#L177) [モバイルブリッジ](../src/mobile/mobileLayeredRigMlSegmentationBridge.ts#L10) [iOS スケルトン](../ios/MobileLiveCaster/LiveCasterLayeredRigMlSegmentationBridge.swift#L136) [Android スケルトン](../android/app/src/main/java/com/mobilelivecaster/streaming/LayeredRigMlSegmentationBridge.kt#L46)

## 候補と比較順

| 候補 | ライセンス・サイズ | 採用評価 |
| --- | --- | --- |
| **MODNet Photographic** | 上流がコード・モデルの Apache-2.0 を明記。約649万パラメータ。FP32 は約26 MBで予算超過。FP16 重み本体の概算は約12.4 MiB、INT8 は約6.2 MiB。 | 第一候補。`512×512` の単一アルファを起点に、Web/Android 向け ONNX と iOS 向け Core ML を元チェックポイントから生成する。Web WASM は FP16・INT8 を実バイナリで比較し、軽量化後の境界品質を測る。写真向けモデルなので、イラストへの汎化はホールドアウトで判定する。 [上流のライセンス](https://github.com/ZHKKKe/MODNet#license) [モデルの入出力](https://github.com/openvinotoolkit/open_model_zoo/blob/master/models/public/modnet-photographic-portrait-matting/README.md) |
| **U²-NetP** | 上流リポジトリは Apache-2.0、軽量 `.pth` は4.7 MB。対象チェックポイントへのライセンス適用と再配布条件を確認してから配布候補に入れる。 | 第二候補。`320×320` で、最終融合面だけを出力する。まずFP32を測り、量子化はサイズや速度の改善が必要な場合に比較する。顕著物体モデルなので、人物以外の背景物、細い髪、単一人物の判定を重点評価する。 [上流モデルとサイズ](https://github.com/xuebinqin/U-2-Net#usage-for-salient-object-detection) [上流の推論コード](https://github.com/xuebinqin/U-2-Net/blob/master/u2net_test.py) |
| **MediaPipe Selfie Segmentation General** | Google のモデルカードで Apache-2.0、249 KB、入力 `256×256`。 | 軽量な参考ベンチ。公開バイナリは入力下限を満たさないため採用対象外。人物マスクの速度と、髪・輪郭の品質を比較する。 [Google モデルカード](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MediaPipe%20Selfie%20Segmentation.pdf) |

サイズは最終配布物の実バイトで判定する。候補ごとにパラメータ数、opset、演算子一覧、入力寸法・精度、実行プロバイダー、CPU フォールバックの区間、WebGPU/WASM・Core ML・ORT Mobile の動作結果を記録する。変換成功と実機実行成功は別に記録し、各プラットフォームで計測した出力を FP32 参照と比較する。 [MODNet のパラメータ数](https://openaccess.thecvf.com/content/CVPR2024W/CV4MR/papers/Shen_GRIB_Combining_Global_Reception_and_Inductive_Bias_For_Human_Segmentation_CVPRW_2024_paper.pdf#page=6) [ORT WebGPU](https://onnxruntime.ai/docs/tutorials/web/ep-webgpu.html) [ORT Mobile](https://onnxruntime.ai/docs/tutorials/mobile/) [Core ML 変換](https://apple.github.io/coremltools/docs-guides/source/convert-to-ml-program.html)

## 比較手順

1. `npm run eval:layered-rig -- --json` で手続き生成16件（accept 11、reject 5）の基準結果を保存する。難しい背景の accept は gradient 3件、complex 1件。ケースごとに生成可否、判定理由、セグメンテーションの grade を保存し、成功率は accept のみで計算する。
2. [評価関数](../src/domain/singleImageLayeredRigEvaluation.ts) の同一入力・同一ランドマークに対し、独立ベンチの出力をソース座標の前景 prior として渡す。処理前の生マット、ハイブリッドの生成結果、ルールへの復帰を別々に集計する。手続き生成とホールドアウトは別表にする。
3. ホールドアウトの foreground-hybrid では、gradient と complex をプールする。IoU と boundary F1 は真値付き件数、生成率は accept 件数で加重平均する。`rules+landmarks` に対して IoU、F1 はそれぞれ +0.05 以上、生成率は +0.10 以上を求める。透明背景全体の生成率と主要顔パーツ平均 IoU の低下は各 0.01 以内とし、透明背景を画風別に集計した各層でも主要顔パーツ平均 IoU の低下を 0.02 以内とする。reject の false-ready と false-package、両戦略の評価エラーはすべてゼロとし、必要な差分が得られなければ FAIL とする。

CLI の `--fail-on-no-go` は理想的な前景とパーツの真値を用いる Phase 0 の両比較を判定する。
後者は `oracle-fg-prior` から `oracle-part-prior` への主要顔パーツ平均 IoU と生成率の改善が各 +0.05 以上、
各主要パーツ IoU の低下が 0.02 以内、false-ready と評価エラーがゼロの場合に通る。全戦略の false-package はスイートテストで別途確認する。
実モデルの採用には以下の証拠が必要となる。

## Go / No-Go

評価は、16件の手続き生成スイートと、権利確認済みのイラストの固定ホールドアウトで行う。ホールドアウトは **最低60件、accept 45件以上、うち gradient/complex 24件以上、reject 15件以上**を初期条件とする。厚塗り、パステル、細目、暗い白目、眼鏡、強いチルトを含める。同一作者・同一イラストから派生させた背景違いは同一グループにまとめ、量子化の調整用データとホールドアウトを分ける。

| ゲート | Go 条件 |
| --- | --- |
| ライセンス | 対象の重み、変換物、再配布条件について Apache-2.0 または MIT の根拠を記録。必要な `LICENSE`、`NOTICE`、著作権表示、変換・量子化の変更記録を配布物に付ける。権利不明、研究限定、非商用、再配布不可は No-Go。 |
| アーティファクト | 各配布物の実バイト `<=15 MiB`、入力の各軸 `320～512`、単一の有限な `[0,1]` 確率面。固定マニフェストの SHA-256 が一致し、必須プロバイダーで実機実行できる。 |
| イラスト品質 | 同じ入力とランドマークで `rules+landmarks` と実モデルの foreground hybrid を比較し、ホールドアウトで現行 Phase 0 foreground-hybrid を `PASS`。透明背景全体で生成率と主要顔パーツ平均 IoU の低下が各 `<=0.01`、かつ透明背景の各画風層で主要顔パーツ平均 IoU の低下が `<=0.02`。16件のスイートで既存の生成成功を失わず、reject の false-ready・false-package は各 `0`。成功した全パッケージは補完・再現誤差・v1 の基準を満たす。 |
| マットと量子化 | 独立ベンチで実モデルの生マットを採点し、IoU、boundary F1、ソフトアルファ真値がある画像の全体・境界 MAE を記録。対 FP32 で IoU/F1 の低下は各 `<=0.01`、境界 alpha MAE の悪化は `<=0.02`。アプリ側のフォールバック率を別に報告し、フォールバックで得た成功をモデルによる救済件数に含めない。 |
| 実行性能 | 各必須プロバイダーの対象端末で、初回取得・初回セッション・キャッシュ済み処理を別計測。暫定のキャッシュ済み p95 は WebGPU `<=3 s`、WASM `<=6 s`、iOS/Android `<=3 s`、追加ピークメモリ `<=96 MiB`。検証済みモデルでタイムアウト、クラッシュ、OOM は `0`。 |
| フォールバック | 未配備、配布失敗、ハッシュ不一致、上限超過、不正な出力、タイムアウトを注入し、適用可能なケースでルールベースへ一度だけ戻ることを確認。キャンセルでは `AbortError` を伝播し、古いモバイル処理の結果を採用しない。 |

いずれかの必須ゲートに失敗、または証拠が欠けた候補は **No-Go**。この設計での **モデル候補 Go** は、独立ベンチと現行ブリッジ契約への適合を指す。本番モバイル有効化の判定は、現行スケルトンが既定でモデル未配備を返すため保留とする。表のデータ件数、性能予算、量子化許容値は設計値で、実測値ではない。

## 外部配布と検証

1. **元重みを固定する。** 上流のリリース・コミット、取得元、ライセンス根拠、元ファイルの SHA-256 を記録する。変換ツールの版、入力前処理、量子化方式、キャリブレーションのデータ版を固定し、Web ONNX、Android ONNX/ORT、iOS Core ML を個別に評価する。
2. **モデルはリポジトリに同梱しない。** Git・Git LFS・通常の Web/アプリバンドルの外に、バージョン固定の配布物を置く。記録するのはモデル ID・版・URL・配布形式・実バイト数・上限・小文字64桁 SHA-256・前処理版・出力スキーマ版・対応 OS/API・ライセンス情報。Web はモデル、ORT モジュール、WASM 資産をアプリと同一オリジンの HTTPS 経由で提供する。モバイル向けの評価資料には既存の `on-demand-asset-pack` または `verified-https-cache` を指定する。
3. **検証してから有効化する。** 信頼済みリリースのマニフェストに対して、受信サイズの上限、実バイト、SHA-256 を照合する。Web は既存ローダーで破損キャッシュの除去と再取得を確認する。モバイルは独立ベンチで同等の手順を検証し、iOS の `.mlpackage` は配布アーカイブをハッシュ対象として明記する。展開後の合計サイズとファイル一覧も評価記録に残す。
4. **証拠を版に紐付ける。** モデル SHA、評価データ版、実行プロバイダー、ランタイム版、端末、ケース別指標、フォールバック理由、失敗入力を1つの評価報告にまとめる。失効時は該当版を配布対象から外し、承認済みの旧版またはルールベースへ戻す。
