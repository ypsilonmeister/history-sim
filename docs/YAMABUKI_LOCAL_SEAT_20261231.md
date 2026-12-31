# 石見・山吹城の局地追加（2026-12-31）

基準 main `1749fcf465219f5bff05c5168e9d39b61be53037`、e4-0.48。119→120地域、69勢力・264人物は不変。オーナー11:42 JST承認。未配置は6国→5国（因幡・加賀・壱岐・伊賀・隠岐）。国全体の未確定面37は変わらない。

## 根拠と境界

- 既存尼子方 `honjo-tsunemitsu` 本城常光を参照し、人物や城番の当月所在は変更・断定しない。山吹城の尼子方帰属は、[島根県講座記録集 p.50](https://www.pref.shimane.lg.jp/life/bunka/bunkazai/ginzan/publication/index.data/2-1_sekaiisankouza_R1_2.pdf#page=50) の1556年9月までの攻略（益田高友家文書）と1561年4月の未落城、[調査研究10 p.49](https://www.pref.shimane.lg.jp/life/bunka/bunkazai/ginzan/publication/researchreport/report_ginzan.data/iwamiginzan_nenpou10.pdf#page=49) の1559年詩文・常光と雲州番衆に関する研究を挟んだ推定。旧台帳の城番保留を維持し、局地の帰属だけを別記する。
- 代表座標35.104145,132.430863は[CODH 山吹城跡330000174400](https://geoshape.ex.nii.ac.jp/nrct-poi/resource/33/330000174400.html)（『日本歴史地名大系』施設・地点項目データセット、CC BY 4.0、doi:10.20676/00000456）。実際の支配境界ではない。
- 親6資源を標準10%（整数床）分割。人口1000・産出300・守備50・動員20・兵糧20・参考石高11177。親・局地の合計を保存する。石見銀山の収入・石見一国の帰属・所領を確定しない。山城の実地形は[島根県資料](https://www.pref.shimane.lg.jp/life/bunka/bunkazai/ginzan/publication/index.data/8-1_Japanese.pdf#page=4) によるが、局地の地形は親の暫定モデル値plainを継承する。親と局地の辺は抽象接続であり実道ではない。
- 他地域・人物・勢力・外交・歴史採点条件・エンジンの規則は変更しない。

## 追試

振幅0、seed0、A OFF、1560-05〜1573-12の全月。親10%分割モデルを追加する前後だけを比較。籠城兵糧はe4-0.48で既定ONになったため、旧OFFも含めて4条件を確認。

| C | 籠城兵糧 | 背骨/必須 | 往復（短期） | 旧地域月差 |
|---|---|---|---|---:|
| ON | ON（既定） | 15/43・5/9→同じ | 3(1)→同じ | 19 |
| ON | OFF | 15/43・5/9→同じ | 3(1)→同じ | 19 |
| OFF | ON | 10/43・2/9→同じ | 13(4)→同じ | 242 |
| OFF | OFF | 10/43・2/9→同じ | 13(4)→同じ | 242 |

合格ID集合も4条件で不変。ONは石見1・出雲18地域月、毛利当主42勢力月。OFFは石見1・出雲18・伯耆16・美作16・河岡15・高田66・備中58・鶴首52地域月、毛利42・尼子15・三浦54・三村40勢力月。旧人物alive差0。神辺城追加後は山吹城を加えてもspine39を失わない。一般的な兵糧機構の無効性を示す結果ではない。異なる振幅・seedでの結果は未確定。

[Issue #397 の比較計測](https://github.com/ypsilonmeister/history-sim/issues/397#issuecomment-8242096200)。再現: リポジトリルートで `git show 1749fcf:data/national/world_1560.json > /tmp/history-baseline119.json`、uiで以下の2条件を実行（籠城兵糧既定ON）。

```sh
node scripts/run-ts.mjs scripts/measure-background-expansion.ts /tmp/history-baseline119.json ../data/national/world_1560.json 1 /tmp/history-yamabuki-c1.json
node scripts/run-ts.mjs scripts/measure-background-expansion.ts /tmp/history-baseline119.json ../data/national/world_1560.json 0 /tmp/history-yamabuki-c0.json
```

未検証: 1560-05当月の個人所在、実測資源量・所領境界、地域地形尺度、未配置5国の代表局地。旧実験fixtureは保持する。

全無効化対照の旧119地域hash `c4cff8d36dfc5401:b3042dbb0b434b6f:7b71ee6f1aaa2776` を独立再現。120地域の新hash `f5b7aa5add697420:9476d51b962a6113:dc2235058aa1ada5`。尾張・桶狭間は従来と同一。

配布物: 山吹と神辺の調査メモを既存規約の `_note` 末尾キーに揃え、ビルド時のみ除外（元の記述は保存）。初回240082Bの上限超過を解消し、上限固定のまま入口＋全国239836B、入口183786B（gzip -9）を確認した。

世界線20シードを再生成。既定のトレース9/10・参照事実5/6は不変。石見の毛利取得1561-12→1561-11、出雲1566-01→1567-07、山吹城は1562-02に毛利へ。毛利当主交代1566-04→1562-10（史実の隆元死去1563年とは異なる）。山吹城の支配交代も史実の1562年夏の降伏より早い。史実に近づく部分と離れる部分を区別する。
