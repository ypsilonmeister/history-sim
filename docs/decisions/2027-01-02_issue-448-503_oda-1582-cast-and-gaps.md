# 1574〜1582年に向けた織田家臣団の史料台帳・1558年生3名の配置・#503構造診断

- 日付: 2027-01-02
- 対象 Issue: #448 / #503
- ルール版: 変更なし（`e4-0.52`）
- 状態: データを追加・構造診断を記録（エンジン未変更）

## 背景・設計

期間延長の第3段（`1582-06`）以降の本能寺・賤ヶ岳（#503）の What-If を支える土台として、織田家臣団および明智光秀らの史料を再確認し、1560-05 時点で出生を確認でき時代逆行のない人物を配置した。既存台帳（`data/national/sources/oda.json`・`saito.json`・`kinai.json`・`tanba.json`）の判定は凍結し、新規台帳 [oda_1582.json](../../data/national/sources/oda_1582.json) を追加した。

### 配置した3名（1558年生・1560-05 時点は2歳）

| 人物 | ID | 勢力・役割 | 生年（盤面値） | 父・家所属 | 能力値（`basis: model`） | 出典 |
| --- | --- | --- | --- | --- | --- | --- |
| 織田信雄 | `oda-nobukatsu` | `oda` / `retainer` | 1558（`18697`、1月仮置き） | `oda-nobunaga` / `oda-house`（birth） | 43/45/54/53/74/46 | `O82-NOBUKATSU` |
| 織田信孝 | `oda-nobutaka` | `oda` / `retainer` | 1558（`18697`、1月仮置き） | `oda-nobunaga` / `oda-house`（birth） | 43/45/54/53/74/46 | `O82-NOBUTAKA` |
| 森長可 | `mori-nagayoshi` | `oda` / `retainer` | 1558（`18697`、1月仮置き） | `mori-yoshinari` / なし | 43/45/54/53/74/46 | `O82-NAGAYOSHI` |

- 全員 `heirs` には入れない（1560-05 時点の後継指定を確認できないため）。没年（1630・1583・1584）は台帳 `life_history` にのみ記録し、`world_1560.json` には置かない（§11-19）。
- 能力値は [successors.json](../../data/national/sources/successors.json) と同じ `role=heir` 16名の項目別中央値（端数切り捨て）を一律適用した（人物ごとの当てはめなし）。
- 織田信孝の伊勢神戸氏への養子入りは時期未照合のため盤面に反映していない。森可成は既存の `lineage.memberships` を持たないため、森長可は `lineage.parentage` のみ登録した。
- 典拠はすべて 2027-01-02 に本文を直接閲覧したコトバンク正準URL（`evidence_type: compiled`, `access: viewed`, 非 Wikipedia）。

### 保留とした7名（盤面非配置）

| 人物 | ID | 保留理由・既存台帳との対応 | 出典 |
| --- | --- | --- | --- |
| 明智光秀 | `akechi-mitsuhide` | 1560-05 時点の織田所属は時代逆行（越前朝倉→足利義昭→織田信長）。生年も `1528ころ`／`1528?`／`？`（享年55歳とも57歳とも）で割れる。朝倉への仕官開始年も閲覧本文に未記載、途中仕官・移籍の仕組みも未実装。 | `O82-MITSUHIDE` |
| 羽柴秀長（豊臣秀長） | `hashiba-hidenaga` | 世界大百科事典は 1541–1591・1577年以降中国征伐で頭角をあらわすと記す。1560-05 時点の織田仕官が未確認（別項目「羽柴秀長」は未閲覧）。 | `O82-HIDENAGA` |
| 明智秀満 | `akechi-hidemitsu` | 1537–1582、光秀の女婿とも従弟ともいう。1560-05 時点の所属が未確認。 | `O82-HIDEMITSU` |
| 斎藤利三 | `saito-toshimitsu` | 1534/38–1582、斎藤義竜・稲葉一鉄・織田信長に従い 1580年に光秀へ仕官。`saito.json` `W158-P26` の保留を維持。 | `O82-TOSHIMITSU` |
| 河尻秀隆 | `kawajiri-hidetaka` | **格上げ候補**。`oda.json` `O-P10` は `source_ids` 空・`unverified` だが、`O82-KAWAJIRI` で 1527–1582・織田信秀→信長黒母衣衆を確認。清洲側の「河尻与一」との異同と 1560-05 当月の公的／一次確認が未完のため保留を維持。 | `O82-KAWAJIRI` |
| 佐々成政 | `sassa-narimasa` | `O82-SASSA` は生年を `?` および 1539 とし、`oda.json` `S15`（1536–1588）と相違。1560-05 時点の入仕時期も未確認のため `O-P09` の保留を維持。 | `O82-SASSA` |
| 前田利家 | `maeda-toshiie` | `oda.json` `O-P11`（`S13`/`S14`）により 1560年開始時点は浪人・出仕停止（1561年帰参）。途中帰参の仕組みが未実装のため保留を維持。 | `O82-TOSHIIE` |

### 既存台帳への相互参照（3件）

- 細川藤孝（`kinai.json` `W159-FUJITAKA`）: 1560-05 時点は足利義輝の近侍。
- 足利義昭（`kinai.json` `W159-YOSHIAKI`）: `world_1560.json` では `passage_requests` の記録のみ。
- 荒木村重（`tanba.json` `STR-01`）: 1560-05 時点の直接奉公先を未確定とし、1574年伊丹城奪取・1578年信長離反を遡及しない。

## 測定・検証結果

### 1. 既存世界線への影響（基準コミット `4aad3d7`, `e4-0.52`）

| 条件 | `decisionLog` | 3名除外後の期末状態 | 年代記の差分 |
| --- | --- | --- | --- |
| 既定設定（`e4-0.52`）・振幅0・`1573-12` | 一致 | 一致（新状態ハッシュ `79a8059306f3b97a`） | 4件の合戦（`1573-01`・`03`・`07`・`08`）の `state_diffs` に追加3名の `stats.loyalty` のみ追加 |
| 既定設定（`e4-0.52`）・振幅0・`1582-06` | 一致 | 一致（新状態ハッシュ `2347c2277602b435`） | 件数は `1608` 対 `1608` で一致（差分内容の確認は `<=1573-12` まで実施） |
| 全フラグOFF（`authority.integration.test.ts`）・`1573-12` | 一致（`5c99b86b742dd77b`） | 一致（`4441bd7d80ccd3ad`） | `5f92f69de5f539ca` → `07cf6c146cbdce4f`（件数1717一致、差分は `inc-18881-1657` `1573-05` の追加3名 `state_diffs` のみ） |

- `docs/worldline/national_1560.md` を `npm run worldline` で再生成した結果、差分は0行だった（支配・当主・トレース目標・参照事実・背骨に変化なし）。
- 事前試走（`mori-nagayoshi` に別モデル値 `50/55/45/45/72/55` を置いた予備スクリプト）では、`1582-06` 振幅20のシード `0..4` でも 5/5 走行で3名除外後の期末状態が基準と一致した。本採用の盤面は一律中央値 `43/45/54/53/74/46` を用いている。
- `1573-01` の合戦 `inc-18877-0949` で確認された追加 `state_diffs` は、`persons.mori-nagayoshi.stats.loyalty`（74→76）、`persons.oda-nobukatsu.stats.loyalty`（75→77）、`persons.oda-nobutaka.stats.loyalty`（75→77）の3項目である。

### 2. `#448`・`#503` の合成盤面診断で見えた3つの構造ギャップ

`1582-05` を模した合成盤面（織田領 `owari, mino, omi_south, omi_north, echizen, wakasa, yamashiro, tamba, harima`、`seat_region: omi_south`、`home_region: owari`、`oda` と `mori` が `war`、合成人物 `akechi-mitsuhide` を `loyalty: 15, ambition: 90`・織田 `exhaustion: 60` で投入、`oda-nobukatsu` / `oda-nobutaka` 配置済み、エンジン未変更）を走らせ、以下3点を確認した。

1. **途中仕官・移籍の仕組みがない**: `akechi-mitsuhide`・`maeda-toshiie`・`hosokawa-fujitaka`・`araki-murashige`・`saito-toshimitsu` は 1560-05 以降に織田へ入仕・帰参する手段がない。
2. **非一門の謀反成功後、殺害された前当主の `heirs` が残る**: `resolveRebellions` で `akechi-mitsuhide` が `oda-nobunaga` を殺害して謀反に成功すると（`rebellion_succeeded`, `margin: 64`, `fate: killed`）、`factions.oda.head` は `akechi-mitsuhide` に切り替わる一方、`factions.oda.heirs` には `['oda-nobutada']` が残る。また忠誠低下のない `kinoshita-tokichiro` は光秀配下の方面軍将（`corps-oda-echizen:kinoshita-tokichiro`）として残る。別途 `oda-nobunaga` と `oda-nobutada` が両方死亡した状態では、`kinHeirs` は `[{ person: 'oda-nobukatsu', tier: 1 }, { person: 'oda-nobutaka', tier: 1 }]` を返す（両者とも `1558-01` の仮置き生月の場合は辞書順で `oda-nobukatsu` が先）。
3. **本領から離れた連結外縁が1つの巨大方面軍にまとまる**: `syncTheaterCorps` が `echizen, harima, tamba, wakasa`（兵力比 `44%`）を単一の `corps-oda-echizen`（指揮官 `akechi-mitsuhide`）へ統合し、残りの `owari`（`11%`）を `corps-oda-owari`（指揮官 `shibata-katsuie`）とした。124地域グラフ上では北陸（柴田）・丹波（明智）・中国（羽柴）が3方面軍に分かれない。

なお、`shibata-katsuie` を `independence` で独立させた場合、`fac_ind_shibata-katsuie` が `owari` を握って `oda` と `hostile` になり、`1582-06`〜`1582-07` に `imagawa` と `owari` で交戦することも確認した（羽柴との賤ヶ岳型の対峙には至らなかった）。
