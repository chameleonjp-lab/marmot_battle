# マーモットバトル

若葉をめぐり、ヒマラヤマーモットが前足で押し合う1対1のブラウザゲームです。左右の上段で押し、下段で踏ん張ります。受け止めて印が沈んだら、その指を離すと押し返せます。キーボードでは左が Q／A、右が O／L です。

Node.js 22以降で `npm ci`、`npm test`、`npm run build` の順に実行します。`dist/` が静的配信用の一式です。ブラウザ検査は `npx playwright install webkit` の後、`npm run test:browser` で実行します。

ゲーム用モデルと動作は取り込み済みです。制作素材から再生成する場合は `node tools/prepare-assets.mjs 展開先 marmot-v4-source.zip` を使います。モデル・姿勢データの出典と件数は配信用の `rig.json` に記録しています。

[ゲーム要件書](docs/game-requirements.md) · [実装計画書](docs/superpowers/plans/2026-12-03-marmot-battle.md)

[前足の見え方と対戦表示の後続計画](docs/contact-follow-up.md) · [完成判定表](docs/coat-acceptance.md)
