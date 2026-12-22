# 全国版の背骨12項目を測る（#176）

2026-12-18 に全国版の振幅0を測ると、既定の層C ON で **12項目中3項目** が成立した。必須は0/6、任意は3/6。成立したのは桶狭間、松平の三河独立、第四次川中島で、かなめの予想（4〜5項目）を1〜2項目下回った。直接指定された入力による一致はなかった。

層C OFF は2/12。第四次川中島だけが不成立に変わり、1561年内に該当する合戦がなかった。越後の喪失は ON の1571-05から OFF の1565-10に早まった。両条件の差は診断用で、現状点には ON だけを使う。

## 測定方法

- 対象は [7d6e875](https://github.com/ypsilonmeister/history-sim/commit/7d6e8758dff4bf53daa454d77c8b90c820d1574b) の世界とエンジン（RULE_VERSION `e4-0.25`）。[世界線レコード](worldline/national_1560.md) と同じくシード0・介入なし。月は和暦の年を西暦年で表し、月は旧暦を使う。
- `ui/` で `npm run spine` を実行すると末尾の付録が得られる。`npm run spine -- --out report.md --json report.json` で両形式を保存できる。点数による終了コードの変更や CI での合否判定は行わない。
- [対象・窓・典拠](../data/national/spine.json) は [#176](https://github.com/ypsilonmeister/history-sim/issues/176) の12項目と [#161](https://github.com/ypsilonmeister/history-sim/issues/161) の W-434 による。採用・注記つき採用の17行を参照した。駿河の中心は A04・C03 の1568-12。美濃の1564年説、保留9行、格下げの B03 は使わない。三河の独立期間はかなめ案、越後の保持は #176 による。
- [採点規則](../ui/src/spine/score.ts) は合戦だけ既存の exact 目標を使い、桶狭間には義元戦死も求める。年内の候補は不成立の理由を調べるために使う。項目5〜12の許容幅は基準期間の両端から各12か月。当主の死亡には、同じ勢力でその死を原因とする期末までの継承が必要。一般則による病死や戦死は発生に数え、結果指定・予定・介入による一致は別に数える。
- 地域は直接移行し、制圧の記録があり、期末まで保持した場合に成立する。美濃、南近江、北近江の順に別の月に移る必要がある。想定外の支配者への移行（無支配を含む）、生前退任、継承までの断絶は該当項目を不合格にする。
- 再侵攻は同じ攻め手が同じ地域に24か月内に3回以上発進し、その間に連続12か月保持できない場合に記録する。重なる窓はまとめる。支配者が A→B→A と戻る往復は2回以上で全件を示す。いずれも診断用。

## 次に調べる月（層C ON）

最初の乖離月（FDM）は、史実の基準から外れた月と各失敗理由の月のうち最も早い月。許容幅の中での早遅だけでは不合格にならない。名目上の窓が1573-12を越える場合も、確定した違反を優先する。

| FDM | 項目 | 観測 |
| --- | --- | --- |
| 1561-12 | 11 北近江 | 浅井から朝倉へ移り、その後は六角と朝倉の間で支配が往復した。窓の終了を待たず不合格。 |
| 1564-08 | 5 三好長慶 | 期末まで在任。 |
| 1567-10 | 6 美濃 | 斎藤が通期保持。 |
| 1567-10 | 7 南近江 | 前提の美濃の乖離月を引き継ぐ。南近江自体も六角が通期保持。 |
| 1569-01 | 8 駿河 | 基準月を過ぎても今川領。1569-11に松平領になった。 |
| 1570-05 | 9 浅井・織田 | 月末外交と攻守の分かる事件のどちらにも敵対がない。 |
| 1571-05 | 4 通期保持 | 越後が上杉から武田へ移った。 |
| 1573-05 | 10 武田信玄 | 期末まで在任。1574-04までの窓を観測しきれず、打ち切り未達。 |
| 1573-09 | 12 越前 | 朝倉が通期保持。1574-08までの窓を観測しきれず、打ち切り未達。 |

## 未検証事項

層Cの差が川中島の成立に至る具体的な因果、各乖離の原因と修正効果は未検証。城単位の反復は地域への侵攻記録からは確定できない。一揆期の三河と係争中の駿河について、月末の単一支配者で地域全体を代表できるかも未検証。振幅を変えた分布と #175 の一斉本統合は測定対象外。

以下は採点コマンドの出力全文。

## 背骨12項目の測定結果

national_1560、振幅0、シード0、介入なし、層Cの各条件で1回。期間は 1560-05〜1573-12（wareki_month）。
RULE_VERSION は e4-0.25。入力の SHA-256 先頭12桁は spine.json d9c92b80259b、world_1560.json 3fc37400596b。

既定の ON を現状点とする。FDM は失敗項目の最初の乖離月。ずれは史実の基準月からの差で、期間内は0。

三河は一揆期の全域支配が保留のため月末の支配で代用し、係争中の駿河にも武田の期末までの保持を求めた。越後は #176 の指定による。

N1 は想定外の支配者、N2a は制圧の根拠なし、N2b は生前退任・断絶。N3a は城別記録がないため同一地域への再侵攻、N3b は支配の往復を示す。N3 は点数に影響しない。

### 層C ON

発生による合格 3 / 12（必須 0 / 6・任意 3 / 6）。不合格 7、入力による一致 0、打ち切り未達 2、測れない 0

| # | 項目 | 区分 | 状態 | 移行月 | 史実の基準月 | ずれ（月） | 合否の窓 | FDM | 入力の印 | 負例 | 理由 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | 桶狭間 | 任意 | 合格（発生） | 1560-05 | 1560-05〜1560-06 | 0（窓内） | exact 1560-05〜1560-06・観測 1560-05〜1560-12 | — | — | — | — |
| 02 | 松平の三河独立 | 任意 | 合格（発生） | 1560-06 | 1560-05〜1564-12 | 0（窓内） | 1560-05〜1564-12 | — | — | — | — |
| 03 | 第四次川中島 | 任意 | 合格（発生） | 1561-10 | 1561-08〜1561-10 | 0（窓内） | exact 1561-08〜1561-10・観測 1561-01〜1561-12 | — | — | — | — |
| 04 | 尾張・甲斐・越後の通期保持 | 必須 | 不合格 | — | 1560-05〜1573-12 | — | 1560-05〜1573-12 | 1571-05 | — | N3a × 4、N1 × 1 | 1571-05 echigo の保持を喪失、1571-05 N1 uesugi→takeda |
| 05 | 三好長慶の死と継承 | 任意 | 不合格 | 死 —・継承 — | 1564-07 | — | 1563-07〜1565-07 | 1564-08 | — | — | 1564-08 移行なし |
| 06 | 美濃 斎藤→織田 | 必須 | 不合格 | — | 1567-08〜1567-09 | — | 1566-08〜1568-09 | 1567-10 | — | N3a × 1 | 1567-10 史実の支配条件から乖離、1567-10 移行なし |
| 07 | 南近江 六角→織田 | 必須 | 不合格 | — | 1568-09 | — | 1567-09〜1569-09 | 1567-10 | — | — | 1567-10 前提不成立（spine-06）、1568-10 史実の支配条件から乖離、1568-10 移行なし |
| 08 | 駿河 今川→武田 | 必須 | 不合格 | — | 1568-12 | — | 1567-12〜1569-12 | 1569-01 | — | N1 × 1、N3a × 1 | 1569-01 史実の支配条件から乖離、1569-01 移行なし |
| 09 | 浅井と織田の敵対 | 任意 | 不合格 | — | 1570-04 | — | 1569-04〜1571-04 | 1570-05 | — | — | 初期同盟がないため最初の敵対で判定、1570-05 移行なし |
| 10 | 武田信玄の死と継承 | 任意 | 打ち切り未達 | 死 —・継承 — | 1573-04 | — | 1572-04〜1574-04（1573-12まで観測） | 1573-05 | — | — | 1573-05 移行なし |
| 11 | 北近江 浅井→織田 | 必須 | 不合格 | — | 1573-08〜1573-09 | — | 1572-08〜1574-09（1573-12まで観測） | 1561-12 | — | N1 × 24、N3b × 22、N3a × 4 | 1561-12 史実の支配条件から乖離、1561-12 N1 azai→asakura、1567-10 前提不成立（spine-07）、1573-10 移行なし |
| 12 | 越前 朝倉→織田 | 必須 | 打ち切り未達 | — | 1573-08 | — | 1572-08〜1574-08（1573-12まで観測） | 1573-09 | — | N3a × 1 | 1573-09 史実の支配条件から乖離、1573-09 移行なし |

#### 負例（ON）

| 月 | # | 種別 | 地域 | 勢力 | 内容 |
| --- | --- | --- | --- | --- | --- |
| 1560-05 | 11 | N3a | omi_north | rokkaku | 同一地域への再侵攻 |
| 1560-06 | 11 | N3a | omi_north | asakura | 同一地域への再侵攻 |
| 1560-06 | 12 | N3a | echizen | wakasa-takeda | 同一地域への再侵攻 |
| 1560-08 | 04 | N3a | owari | saito | 同一地域への再侵攻 |
| 1560-08 | 06 | N3a | mino | oda | 同一地域への再侵攻 |
| 1561-01 | 08 | N3a | suruga | matsudaira | 同一地域への再侵攻 |
| 1561-05 | 04 | N3a | echigo | takeda | 同一地域への再侵攻 |
| 1561-12 | 11 | N1 | omi_north | asakura | azai→asakura |
| 1562-07 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1563-08 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1563-08 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1564-03 | 11 | N3a | omi_north | rokkaku | 同一地域への再侵攻 |
| 1564-04 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1564-04 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1564-08 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1564-08 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1565-04 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1565-04 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1565-08 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1565-08 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1566-03 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1566-03 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1566-06 | 04 | N3a | echigo | takeda | 同一地域への再侵攻 |
| 1566-06 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1566-06 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1566-12 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1566-12 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1567-03 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1567-03 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1567-11 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1567-11 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1568-02 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1568-02 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1568-10 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1568-10 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1569-01 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1569-01 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1569-07 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1569-07 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1569-09 | 11 | N3a | omi_north | asakura | 同一地域への再侵攻 |
| 1569-10 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1569-10 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1569-11 | 08 | N1 | suruga | matsudaira | imagawa→matsudaira |
| 1570-06 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1570-06 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1570-09 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1570-09 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1571-05 | 04 | N1 | echigo | takeda | uesugi→takeda |
| 1571-05 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1571-05 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1571-06 | 04 | N3a | echigo | uesugi | 同一地域への再侵攻 |
| 1571-08 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1571-08 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1572-03 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1572-03 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1573-02 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1573-02 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1573-10 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1573-10 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |

### 層C OFF

発生による合格 2 / 12（必須 0 / 6・任意 2 / 6）。不合格 8、入力による一致 0、打ち切り未達 2、測れない 0

| # | 項目 | 区分 | 状態 | 移行月 | 史実の基準月 | ずれ（月） | 合否の窓 | FDM | 入力の印 | 負例 | 理由 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | 桶狭間 | 任意 | 合格（発生） | 1560-05 | 1560-05〜1560-06 | 0（窓内） | exact 1560-05〜1560-06・観測 1560-05〜1560-12 | — | — | — | — |
| 02 | 松平の三河独立 | 任意 | 合格（発生） | 1560-06 | 1560-05〜1564-12 | 0（窓内） | 1560-05〜1564-12 | — | — | — | — |
| 03 | 第四次川中島 | 任意 | 不合格 | — | 1561-08〜1561-10 | — | exact 1561-08〜1561-10・観測 1561-01〜1561-12 | 1561-11 | — | — | 観測窓に候補なし、1561-11 exact・参照条件未達 |
| 04 | 尾張・甲斐・越後の通期保持 | 必須 | 不合格 | — | 1560-05〜1573-12 | — | 1560-05〜1573-12 | 1565-10 | — | N3a × 2、N1 × 1 | 1565-10 echigo の保持を喪失、1565-10 N1 uesugi→takeda |
| 05 | 三好長慶の死と継承 | 任意 | 不合格 | 死 —・継承 — | 1564-07 | — | 1563-07〜1565-07 | 1564-08 | — | — | 1564-08 移行なし |
| 06 | 美濃 斎藤→織田 | 必須 | 不合格 | — | 1567-08〜1567-09 | — | 1566-08〜1568-09 | 1567-10 | — | N3a × 1 | 1567-10 史実の支配条件から乖離、1567-10 移行なし |
| 07 | 南近江 六角→織田 | 必須 | 不合格 | — | 1568-09 | — | 1567-09〜1569-09 | 1567-10 | — | — | 1567-10 前提不成立（spine-06）、1568-10 史実の支配条件から乖離、1568-10 移行なし |
| 08 | 駿河 今川→武田 | 必須 | 不合格 | — | 1568-12 | — | 1567-12〜1569-12 | 1569-01 | — | N1 × 1、N3a × 1 | 1569-01 史実の支配条件から乖離、1569-01 移行なし |
| 09 | 浅井と織田の敵対 | 任意 | 不合格 | — | 1570-04 | — | 1569-04〜1571-04 | 1570-05 | — | — | 初期同盟がないため最初の敵対で判定、1570-05 移行なし |
| 10 | 武田信玄の死と継承 | 任意 | 打ち切り未達 | 死 —・継承 — | 1573-04 | — | 1572-04〜1574-04（1573-12まで観測） | 1573-05 | — | — | 1573-05 移行なし |
| 11 | 北近江 浅井→織田 | 必須 | 不合格 | — | 1573-08〜1573-09 | — | 1572-08〜1574-09（1573-12まで観測） | 1561-12 | — | N1 × 24、N3b × 22、N3a × 4 | 1561-12 史実の支配条件から乖離、1561-12 N1 azai→asakura、1567-10 前提不成立（spine-07）、1573-10 移行なし |
| 12 | 越前 朝倉→織田 | 必須 | 打ち切り未達 | — | 1573-08 | — | 1572-08〜1574-08（1573-12まで観測） | 1573-09 | — | N3a × 1 | 1573-09 史実の支配条件から乖離、1573-09 移行なし |

#### 負例（OFF）

| 月 | # | 種別 | 地域 | 勢力 | 内容 |
| --- | --- | --- | --- | --- | --- |
| 1560-05 | 04 | N3a | echigo | takeda | 同一地域への再侵攻 |
| 1560-05 | 11 | N3a | omi_north | rokkaku | 同一地域への再侵攻 |
| 1560-06 | 11 | N3a | omi_north | asakura | 同一地域への再侵攻 |
| 1560-06 | 12 | N3a | echizen | wakasa-takeda | 同一地域への再侵攻 |
| 1560-08 | 04 | N3a | owari | saito | 同一地域への再侵攻 |
| 1560-08 | 06 | N3a | mino | oda | 同一地域への再侵攻 |
| 1561-01 | 08 | N3a | suruga | matsudaira | 同一地域への再侵攻 |
| 1561-12 | 11 | N1 | omi_north | asakura | azai→asakura |
| 1562-07 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1563-08 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1563-08 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1564-03 | 11 | N3a | omi_north | rokkaku | 同一地域への再侵攻 |
| 1564-04 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1564-04 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1564-08 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1564-08 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1565-04 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1565-04 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1565-08 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1565-08 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1565-10 | 04 | N1 | echigo | takeda | uesugi→takeda |
| 1566-03 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1566-03 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1566-06 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1566-06 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1566-12 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1566-12 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1567-03 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1567-03 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1567-11 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1567-11 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1568-02 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1568-02 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1568-10 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1568-10 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1569-01 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1569-01 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1569-07 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1569-07 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1569-09 | 11 | N3a | omi_north | asakura | 同一地域への再侵攻 |
| 1569-10 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1569-10 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1569-11 | 08 | N1 | suruga | matsudaira | imagawa→matsudaira |
| 1570-06 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1570-06 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1570-09 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1570-09 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1571-05 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1571-05 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1571-08 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1571-08 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1572-03 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1572-03 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |
| 1573-02 | 11 | N1 | omi_north | asakura | rokkaku→asakura |
| 1573-02 | 11 | N3b | omi_north | asakura | rokkaku→asakura |
| 1573-10 | 11 | N1 | omi_north | rokkaku | asakura→rokkaku |
| 1573-10 | 11 | N3b | omi_north | rokkaku | asakura→rokkaku |

### 層Cの差分（副条件）

| # | 項目 | 状態 ON / OFF | 移行月 ON / OFF | FDM ON / OFF | 負例数 ON / OFF | 注記 |
| --- | --- | --- | --- | --- | --- | --- |
| 01 | 桶狭間 | 合格（発生） / 合格（発生） | 1560-05 / 1560-05 | — / — | 0 / 0 | — |
| 02 | 松平の三河独立 | 合格（発生） / 合格（発生） | 1560-06 / 1560-06 | — / — | 0 / 0 | — |
| 03 | 第四次川中島 | 合格（発生） / 不合格 | 1561-10 / — | — / 1561-11 | 0 / 0 | 層C依存（仮勢力が壁になった偽陽性の疑い） |
| 04 | 尾張・甲斐・越後の通期保持 | 不合格 / 不合格 | — / — | 1571-05 / 1565-10 | 5 / 3 | — |
| 05 | 三好長慶の死と継承 | 不合格 / 不合格 | — / — | 1564-08 / 1564-08 | 0 / 0 | — |
| 06 | 美濃 斎藤→織田 | 不合格 / 不合格 | — / — | 1567-10 / 1567-10 | 1 / 1 | — |
| 07 | 南近江 六角→織田 | 不合格 / 不合格 | — / — | 1567-10 / 1567-10 | 0 / 0 | — |
| 08 | 駿河 今川→武田 | 不合格 / 不合格 | — / — | 1569-01 / 1569-01 | 2 / 2 | — |
| 09 | 浅井と織田の敵対 | 不合格 / 不合格 | — / — | 1570-05 / 1570-05 | 0 / 0 | — |
| 10 | 武田信玄の死と継承 | 打ち切り未達 / 打ち切り未達 | — / — | 1573-05 / 1573-05 | 0 / 0 | — |
| 11 | 北近江 浅井→織田 | 不合格 / 不合格 | — / — | 1561-12 / 1561-12 | 50 / 50 | — |
| 12 | 越前 朝倉→織田 | 打ち切り未達 / 打ち切り未達 | — / — | 1573-09 / 1573-09 | 1 / 1 | — |

### 通期保持の対象地域への侵攻回数

| 地域 | ON | OFF |
| --- | --- | --- |
| owari | 5 | 5 |
| kai | 0 | 0 |
| echigo | 23 | 9 |

## 追記: 13項目目（2026-12-22、Issue #239）

2026-12-22 のゆうや裁定で、背骨に13項目目「織田信長の期末生存」（spine-13、必須ではない）が追加された。本文書の測定結果は12項目時点の記録としてそのまま残す。追加後の基準点は 6/13・必須2/6 で、spine-13 は不合格（1570-08に戦死）。経緯と仕様は DESIGN_11.md §11-74。
