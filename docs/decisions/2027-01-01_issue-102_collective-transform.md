# 集団外交委任の変換境界修正（事前登録）
2027-01-01 22:43 JST、なぎ。Refs #102、#495、#499。
札 #501、基準 #497 head 932c137。#497の変換器変更を保持するStack PR。#500の直接変更に変換器なし。RULE_VERSION e4-0.51維持。

## 既知の再現
#102コメント8281805560。元の合成委任 a→b, make_peace, [12,24), month=12 で assent=true。anonymizedWorld は counterpart を旧IDのまま残し invariant error / assent=null、timeShiftedWorld(+100年) は期限が旧月のままで assent=null。既定全国は委任0件。手組み匿名盤面の試験で変換器自体を検証したことにはならない。
## 修正境界
- 集団委任の counterpart を勢力全単射で変換する。generation/revision/id と counterpart_generation は権限台帳の不透明トークンであり、相互一致を保存する。新規に生成・推測しない。既存の和睦メタデータ heads は人物参照として変換する（nullは維持）、collective_authoritiesは不透明トークン維持。
- from_month と expires_month は絶対月として100年等のオフセットを加える。半開区間の長さ、明示拒否/不明、重複判定は変化させない。
- #499の新規 proposal ledger はまだStateに接続していないので本段で取り込まない。将来は署名と構造化スコープを一緒に変換する。
## 機械検証
1. 元・変換後・変換後年月移動で同一の許否と有効期間（開始前/開始/末日前/末日）。入力無変更。世代不一致と重複許可をfail closed。
2. 実エンジンで匿名化・100年移動に同一の相互和睦→同盟。当主なし・軍事行動なし。変換後のinvariantsを検証。初期和睦メタデータに人物参照があれば変換後も同一の当主を指す。
3. 既定世界入力・golden/worldline・既存期待値は変更しない。preflight7/7 と CI4/4、#497/#500の合流後にも最新main基準で確認する。#499の接続は別PR。
