# 毛並み・接触の完成判定（第3版・管理正本）

このファイルが唯一の判断基準。Driveは版付き証拠とこの表の控え専用。着手版と旧提出版 d48da3a は履歴であり、現行版の証拠に転用しない。対象ブランチ feature/full-body-coat-contact、PR #4。ハーネスの固定入力・固定カメラ・描画とゲーム状態の分離を適用する。既存GLB・骨・クリップ・勝敗は変更対象外。

| 条件・固定基準 | 対応コード／再現条件 | 機械判定 | 人が確かめること | 判定 |
|---|---|---|---|---|
| G1 両個体の全身・目／鼻／口内／歯／爪／足裏は毛0、ひげを維持 | prepare-coat, coat。全身18＋細部10方向、押し・回頭・踏み替え・のけぞり | 付着、保護部位、毛の再生成 | 原資料・修正前・修正後を同画角で比較。密度・輪郭・毛丈・色・反射 | 未検証 |
| G2 4掌が独立して触れる・押す・滑る・離れる | coat-surface, coat-field, coat。片手保持＋反対掛け直し、両押しの片側解放、攻守反転、長い滑り、のけぞり後再接触 | 隣接面の連続、共通移動不変、接点ごとの保持・解除 | 通常速度・通常画角で接点、加圧、解除、向きが読める | 未検証 |
| G3 足・尾・接地 | coat, duel-pose。待機・歩行・起立・踏み替え・押し合い・のけぞり・離脱・決着 | 足裏／縁、尾表面の床距離と時間変化。30/60/120 Hz比較 | 毛が接地箇所だけ寝て戻る。浮き・めり込み・跳ねがない | 未検証 |
| G4 対戦進行を維持 | 通常ゲーム。ホーム→決着→再戦と延長、二本指、一時停止、アプリ切替・縦横・描画復旧 | 同一入力の勝者／位置／返し数／接触時刻、状態の初期化 | 録画と操作状態の突合 | 未検証 |
| G5 距離≤0.8%L、軸足滑り≤0.5%L、沈み≤0.35%L、非対象圧0、解放1.5秒後の圧／傾き<1%、尾端差≤0.2%L目標 | L=320.427046。coat, coat-field。4掌、重なり、同時解放、両向きと各品質 | 同じ最終版で採り直し。数値は旧計測と分離 | 通常速度・画角で接点・加圧側・解放側が判読可。拡大は補助 | 未検証 |
| G6 iPhone 17 Pro Safariで両向き、現行／毛／毛＋接触を各30秒×3。描画p95＋10%以内、肩反応＋1表示フレーム以内目標 | 同一入力・カメラ・品質指定・有効区間。本測定と録画は分離 | 18有効区間・端末とSHAを記録。Chromiumは参考のみ | 軽量でも毛筋と局所沈み。証拠が端末から開く | 実機検証待ち |

## 証跡と公開判定

- 判定は試験コマンドを実行した事実では更新しない。各試験は再現 → 原因 → 修正設計 → 修正 → 同条件再確認 → 回帰を残す。数値の閾値は緩めない。
- GitHubとDriveの証拠は検証したフルSHAで照合する。試験・動画・計測表へ対象SHAを記録。修正すると古い証拠は履歴に戻り、影響する試験を再実行する。SHAの自己参照を避けるため、最終判定受領票はコードを変更せずDriveに保存し、GitHubではPRの本文にその版の結果と公開可能な証拠識別子を記載する。
- `npm run verify:coat` と最新PR headの `verify-coat` が成功し、通常画角の目視およびiPhone実機を含むG1〜G6すべての同一SHAの証拠がそろって初めてReady可。それ以外はDraft。CIが緑でも目視・実機の代わりではない。マージ・配備・Auto-mergeは実施しない。
- 必須検査はSettings → Rules → Rulesets（またはBranchesの保護）で対象 main、`verify-coat` の成功を要求する。既存の保護を消さず、アプリ・管理者の例外も本人が判断する。設定・権限は変更しない。

### 掌の視認性の検査
`node tests/browser/coat-review.mjs contact-depth` は通常の対戦カメラで、腕の光の変化と、指定した掌・相手側の押し跡の範囲を別々に確認する。光の変化が大きくても、接触位置が見えたとは判定しない。 腕の光の戻りを物理圧と分離し、押し手を交代したとき旧腕のハイライトが残りにくくした。これは通常画角の接触視認性を合格とするものではない。掌と相手側の接触範囲は、通常描画の深度あり／なしと、表側だけ／両面を別々に計測する。深度を外すと両面では見え、表側が0画素なら、裏向きの面を除いた時点で画面には現れない。深度なしで表側が見え、深度ありで0画素なら、手前の描画で隠れている。押し跡の範囲は接触面の目安であり、実際の毛が変化した画素数ではない。これらの表示は検査専用で、ゲーム画面に印は追加しない。通常速度の映像で接点、加圧側、解放側を4本それぞれ確認できるまで未合格。

受け側の反応は、同じ通常カメラ・同じ入力で、押す個体と受け側の頭、離した前足と保持側の前足を同時に見る。胸を大きく振る案は掌間隔が0.8%Lを超え、小さな胸・首の素朴な回転も複合動作で基準を超えたため不採用。FR接点に頭の骨で重み付けされた基準点があるので、受けたときの頭の回転はこの基準点を中心とし、二体を結ぶ方向から受ける側へ反らす軸を求め、掌目標を移動させない。骨格データ、カメラ、勝敗は変えない。圧は前足ごとに扱い、一時停止中は固定し、決着には直前の位置からつなぐ。別々の左右・入れ替え・両押し・片側解放・再衝突を採り、短い比較で読めても4掌の接点自体が隠れる場合はG2・G5を合格としない。

片側だけで返した後は、離す前足の指を肉球側へ曲げて元の形へ戻す。見た目だけの280msの変化で、掌の位置、反対側の保持、圧の計算、得点を変更しない。左右どちらの個体でも起こる。撮影は押し続けた前足と離した前足を同時に入れ、止め絵の拡大だけで判定しない。奥側が体や他方の腕の下に完全に隠れる画角では、指の変化が見えるとは限らない。試作の透過補助表示やカメラ角度を変えた診断は本編に入れず、通常画角の接点が見える証拠と区別する。

### 自動ゲートの運用
`node tools/coat-ready.mjs live-pr.json acceptance-receipt.json verified-actions.json` は同一SHA・全行の合格・目視・18件の端末証跡・CIを突合する。入力ファイルへの記載は証拠自体ではない。担当者がURL、目視記録、端末と計測区間、Actionsの実行結果を現物照合し、それでもPRの状態変更は自動実行しない。必要検査の設定がない状態では、人による無条件のマージを機械的には禁止できない。

- **受領票 v3**：最上位は `version: 3`、`sha`、`gates`。各行は `state`、`sha`、`evidence: [{sha, url}, …]` と、通常画角の `visual: {sha, url, state, observation}`。診断画角を通常画角の目視の代わりにしない。
- **G5**：`metrics` に個々の測定表への `sha, url`、`heldGapPercentL`、`plantedSlipPercentL`、`indentationPercentL`、`offTargetPressure`、`releasePressurePercent`、`releaseTiltPercent`、`tailEndDeltaPercentL`。距離系は L に対する百分率、解放後は1.5秒時点のピーク比の百分率。非対象圧は絶対値でゼロ。数値欄が空なら最新の証拠があっても止める。
- **G6**：`device` に `referenceSha, model, browser, iosVersion, browserVersion`。現行版はPRの `base_sha` に固定し、候補から毛を無効にした構成で代用しない。各 `samples` 行は `sha, sourceSha, observedCardBudget, secureContext, activeCoat, url, orientation, variant, trial, intervalId, validSeconds, p95Ms, viewport: {width,height,dpr}, inputs, camera, cardBudget, interrupted, recording`。各向きで `base/fur/full` と試行1〜3を一意にそろえ、30秒未満・区間再使用・寸法/入力/カメラ/品質の不一致は止める。向きは `portrait/landscape`。`sha` は受領票の候補。実行した `sourceSha` は現行が `base_sha`、毛のみと毛＋接触は `head_sha`。768束の同じ負荷条件を指定し、実測の `observedCardBudget` は現行0、毛のみと毛＋接触768。信頼済みHTTPSの実機で `secureContext: true`、現行は `activeCoat: false`、毛のみと毛＋接触は `activeCoat: true` を確認する。各対照試行のフル版が現行比＋10%以内か確認する。
- **G6 肩の実表示**：`device.shoulder.portrait` と `device.shoulder.landscape` に `sha, url, method: "physical-display", baseSourceSha, fullSourceSha, baseFrames, fullFrames`。画面の実表示を撮っていない推定値は入力しない。判定は現行より＋1フレーム以内。
- `verify-coat` の検査記録は `sha, check, conclusion, url`。URLはこのリポジトリの該当Actions実行またはジョブ。このチェックは書式、値、版の整合を検査するだけで、リンク先の真正性や実機操作を保証しない。責任者が現物を開き、モック、同じ録画の流用、サンプル外の映像を除外してから手動で判断する。承認時の検査入力例はテストの架空データであり、本番の証拠ではない。


### ハーネスからの適用
[表示の基本](https://github.com/chameleonjp-lab/chameleonjp-browser-game-harness/blob/main/domains/visual/foundation.md) V04・V05、[動作・接触](https://github.com/chameleonjp-lab/chameleonjp-browser-game-harness/blob/main/domains/visual/motion-environment.md) H08、[性能](https://github.com/chameleonjp-lab/chameleonjp-browser-game-harness/blob/main/domains/performance.md) H19を使用。いずれも参照であり、このゲームの合格証拠ではない。確認したファイルのblob順に `32ac2fbd263a614a1c333748de49b0e846653d19`、`eb0bb43daa7bf144d2f95ee61714991d8fd5554f`。
