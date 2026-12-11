# 近江・越前・若狭の全国版投入候補（Issue #86）

2026-12-11 の [Issue #86 の追加裁定](https://github.com/ypsilonmeister/history-sim/issues/86) で、(a) のシード別の厳密適用は振幅0に限る。振幅10・20・40の反転はシード別に記録し、振幅20以下で必須目標が exact から不成立になった場合、または系統的な劣化が見られる場合は投入を止める。振幅40・シード3の `evt-1561-oda-matsudaira-peace` の partial → 不成立は **受理した逸脱**。

## 入力と裁定

基準は `eadf98c`。候補は4勢力・14名・4地域と、採用した親子4件、内部の隣接3辺を加えた世界。期間は1560年5月〜1567年12月。参照事実、既存トレース定義、既存地域の隣接、ルール版 `e4-0.15` を基準と揃えた。

W-172 の付録の96件は ID と判定を台帳と突き合わせた。浅井は久政を当主、長政を後継とする案A。W-171 は1560年中の交替を支持し、開始月の交替は確定できないとする。朝倉義景の生年月は博物館年表の天文2年9月24日条で確認した。敦賀郡司は郡司支配の研究の第三章第三節を参照し、景紀系の継承と1560年の在職の確度を分けた。六角義賢の1521年はコトバンク掲載事典を照合し、月は1月仮置き、確度は `possible`。1557〜1559年ごろの家督譲渡と実権残存は、先例を設定する基準には未達とした。 [朝倉氏略年表](https://asakura-museum.pref.fukui.lg.jp/files/uploads/history_timeline_1.pdf) · [敦賀郡支配の変遷](https://www.library-archives.pref.fukui.lg.jp/tosyo/file/614716.pdf) · [六角義賢](https://kotobank.jp/word/六角義賢-153006)

若狭武田は `wakasa-takeda`。命名の照合は ID の一致、表示の状態パスはピリオド区切りで、ハイフンを区切りに使わない。地図の本拠座標は現行投影内に収まる。西端に近い若狭の実行区画はビューポート内の概略図形とし、既存基図を使った。

## 再現手順

基準と候補の両ルートを用意する。候補の `ui/` で通期比較を実行する。

```sh
node scripts/run-ts.mjs scripts/compare-worlds.ts --omi86 "$baseline_root" "$candidate_root" > compare-omi86.jsonl
```

次のコマンドを両版の `ui/` で実行する。`--out-runs` を基準の計測にも使う場合は候補の `ui/scripts/report-gates.ts` を基準の計測用コピーに置く。出力は版ごとに保存する。

```sh
npm run gates -- \
  --world ../data/national/world_1560.json \
  --reference ../data/national/reference.json \
  --trace-targets ../data/national/trace_targets.json \
  --patterns ../data/patterns/s0_patterns.json \
  --eval-cases ../data/integration/naming_eval_cases.json \
  --extra-patterns ../data/national/patterns.json \
  --extra-eval-cases ../data/national/naming_eval_cases.json \
  --amplitudes 0,10,20,40 --seeds 0:20 --check \
  --out-json gates-omi86.json --out-md gates-omi86.md --out-runs verdicts-omi86.json
```

比較のキーは振幅・シード・種別・ID。両版の `onRuns` の80組・1,280判定は通期比較と一致し、欠損、重複、中断は0件。年代記は各版の全国版レジストリで命名し、既存主体が関わる出来事、因果参照、命名候補、競合、注釈を追跡して比較する。

## 投入条件

| 振幅 | run | トレース成立数 前→後（分母200） | 参照事実成立数 前→後（分母120） | トレース後退 | 参照事実後退 | 既存支配差の run / 地域月 |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | 20 | 200 → 200 | 120 → 120 | 0 | 0 | 0 / 0 |
| 10 | 20 | 199 → 199 | 120 → 120 | 0 | 0 | 2 / 8 |
| 20 | 20 | 171 → 175 | 116 → 116 | 0 | 0 | 1 / 4 |
| 40 | 20 | 140 → 143 | 107 → 107 | 1 | 0 | 2 / 116 |

振幅0は既存12地域×92か月×20シードで22,080件の支配者が一致した。振幅40・シード3では基準の1561-04の織田・松平同盟が partial で採用される。候補の同盟候補は1563-07の今川・斎藤で、当事者と時期窓の両方に合わない。候補では1560-12に朝倉・浅井・若狭武田が松平に移った鵜殿氏長への調略に成功。1561-01に氏長の離反が1か月早く発生し、失敗時の疲弊加算で松平は70から75に達した。1561-02の侵攻判断では基準の松平は尾張へ向かい（スコア123）、候補は疲弊制限で見送った。以後の失敗時の離反の乱数値は両版で一致する。

1561-04の一時計測では、松平の兵力は基準1394・候補1405、隣接する敵の今川は両版1404だった。基準では共通の強敵と隣接脅威が成立し、松平が織田に打診（133、閾値90）。候補では両方の条件が消えて松平からの打診候補が空になり、織田から松平への候補は89で閾値に届かなかった。

### 4軸ゲート

基準と候補で CLI の `--check` は終了コード0、`gateFailures` は空。振幅0の exact と既存トレース10件のゲートが成立し、分類誤り0件、不変条件違反0件、反実仮想・決定性・命名非干渉が合格した。匿名化と時刻移動の振幅0対照も一致した。

入力の SHA-256 を記録する。

| 入力 | eadf98c | 候補 737cba1 |
| --- | --- | --- |
| `eval_cases` | `8909a46db0bdd39cf9915a0143ca9c869c63cca6d28f27567174da0e04e69396` | 同一 |
| `extra_eval_cases` | `c1d68923235f97bd74dde01c494c3bc5f86e868f6cdc4f6961c3b9f5142280e0` | 同一 |
| `extra_patterns` | `5c77554c5255fa68aaa62879b742bf475a9ad6f1d96bcf778a1a7ba42dfbacd9` | `4fe70e41463ec98b73f4197c245d2d4575da147e67ae3f222963e14ddff143b7` |
| `patterns` | `91f7b5e901a3e25e30d7f9678e75b354e538b3a85c42be4cafc9f786eb309d24` | 同一 |
| `reference` | `32afa0b0d9fc6e21b453d4b1b6c64498a7616e0c8de9ec8bfbce8dc16041a621` | 同一 |
| `trace_targets` | `ee56871978e485e57540b5e2c16f3dc102b4a5c32a1506b27f61032f8b7e086d` | `d0d4b732b8f44a7e75747c381548424dbb40dc9698f139485ff1b9a6994cd537` |
| `world` | `443969d74eea22d850c6f268cce422a05e157933b407f2946de5fb1951b2840e` | `41a2f77750fcbff3961b0891bc6e224cc74d2ec7575a87d6ba570a5d6926defb` |

## 新地域・勢力の観測

| 振幅 | 北近江の期末支配 | 南近江の期末支配 | 越前の期末支配 | 若狭の期末支配 | 新勢力断絶 | 浅井・六角の戦闘 件数 / 初回 | 朝倉・若狭の戦闘 件数 / 初回 | 新規人物の戦死 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | asakura 20 | rokkaku 20 | asakura 20 | wakasa-takeda 20 | 0 | 160 / 1560-05 / seed 0 | 80 / 1560-06 / seed 0 | 20 |
| 10 | asakura 4、azai 5、rokkaku 11 | rokkaku 20 | asakura 16、azai 2、wakasa-takeda 2 | wakasa-takeda 20 | 0 | 187 / 1560-05 / seed 2 | 185 / 1560-06 / seed 0 | 6 |
| 20 | asakura 4、azai 3、rokkaku 13 | rokkaku 20 | asakura 17、wakasa-takeda 3 | wakasa-takeda 20 | 0 | 174 / 1560-05 / seed 2 | 184 / 1560-06 / seed 0 | 6 |
| 40 | asakura 5、azai 4、rokkaku 11 | rokkaku 20 | asakura 15、azai 1、wakasa-takeda 4 | wakasa-takeda 20 | 0 | 163 / 1560-05 / seed 2 | 223 / 1560-06 / seed 0 | 1 |

振幅0の全20シードで北近江の期末支配が朝倉となる挙動は、新規地域の再現課題として [Issue #105](https://github.com/ypsilonmeister/history-sim/issues/105) で追う。

振幅0の20シードで、1560年5・6・7月の各月末は久政が当主。以後の変化を以下に記す。

| 振幅 | シード | 浅井当主の月末推移 | 久政の死亡月・死因 |
| --- | --- | --- | --- |
| 40 | 11 | 1560-05 azai-hisamasa → 1560-09 azai-nagamasa | 1560-09 battle |

表のほかの組は期末まで久政当主で、久政の死亡記録はなかった。

## 既存地域・年代記・命名の差

| 振幅 | シード | 既存地域の最初の月末支配差 | 基準 → 候補 | 地域月数 |
| --- | --- | --- | --- | --- |
| 10 | 1 | 1567-09 suruga | imagawa → matsudaira | 4 |
| 10 | 17 | 1567-09 suruga | imagawa → matsudaira | 4 |
| 20 | 1 | 1567-09 suruga | imagawa → matsudaira | 4 |
| 40 | 1 | 1563-05 mino | saito → 無支配 | 56 |
| 40 | 3 | 1563-01 mino | 無支配 → saito | 60 |

| 振幅 | 差がある年代記 / 命名 / 主体対応（run数） | シード0の最初の年代記差（基準 → 候補） | シード0の最初の命名差（基準 → 候補） |
| --- | --- | --- | --- |
| 0 | 20 / 20 / 0 | 1560-05 battle attacker=imagawa、attacker_commander=imagawa-yoshimoto、defender=oda、defender_commander=oda-nobunaga → 1560-05 invasion_launched attacker=rokkaku、attacker_commander=rokkaku-yoshikata | event:18725:3 pat-1560-okehazama exact/accepted → event:18725:4 pat-1560-okehazama exact/accepted |
| 10 | 20 / 20 / 0 | 1560-07 invasion_launched attacker=takeda、attacker_commander=takeda-harunobu → 1560-06 invasion_launched attacker=rokkaku、attacker_commander=rokkaku-yoshikata | event:18727:3 pat-1560-okehazama non_match/not_applicable → event:18726:6 pat-1560-okehazama non_match/not_applicable |
| 20 | 20 / 20 / 0 | 1560-07 invasion_launched attacker=takeda、attacker_commander=takeda-harunobu → 1560-06 invasion_launched attacker=rokkaku、attacker_commander=rokkaku-yoshikata | event:18727:4 pat-1560-okehazama non_match/not_applicable → event:18726:6 pat-1560-okehazama non_match/not_applicable |
| 40 | 20 / 20 / 0 | 1560-07 invasion_launched attacker=takeda、attacker_commander=takeda-harunobu → 1560-06 invasion_launched attacker=rokkaku、attacker_commander=rokkaku-yoshikata | event:18727:4 pat-1560-okehazama non_match/not_applicable → event:18726:6 pat-1560-okehazama non_match/not_applicable |

振幅0・シード0では1560-12に鵜殿氏次への調略の順が変わり、1561-01に離反先が斎藤から六角に変わった。振幅20・シード0の1561-01には松平の打診先が北畠から朝倉に変わり、両方とも拒絶された。調略と外交では地理的に離れた勢力も候補に入る。序盤の差から通期の命名判定まで、`compare-worlds.ts --omi86` の出力で照合できる。

| 振幅 | 種別 | 既存→新規 件数 / 最初の事例 | 新規→既存 件数 / 最初の事例 |
| --- | --- | --- | --- |
| 0 | 同盟 | 40 / 1561-02 / seed 0 matsudaira→asakura (alliance_rejected, target_refused) | 0 |
| 0 | 人物調略 | 6060 / 1561-01 / seed 0 matsudaira→rokkaku (intrigue_succeeded, 29) | 180 / 1560-12 / seed 0 asakura→imagawa (intrigue_succeeded, 44) |
| 0 | 離反 | 60 / 1561-01 / seed 0 imagawa→rokkaku (defection_succeeded, 48) | 480 / 1561-02 / seed 0 rokkaku→saito (defection_succeeded, 41) |
| 10 | 同盟 | 56 / 1561-01 / seed 1 matsudaira→asakura (alliance_rejected, target_refused) | 48 / 1563-11 / seed 0 asakura→oda (alliance_rejected, conflicting_hostile_action) |
| 10 | 人物調略 | 4483 / 1561-01 / seed 2 oda→rokkaku (intrigue_succeeded, 31) | 960 / 1560-12 / seed 2 asakura→imagawa (intrigue_succeeded, 46) |
| 10 | 離反 | 362 / 1561-01 / seed 2 imagawa→rokkaku (defection_succeeded, 46) | 123 / 1561-02 / seed 2 rokkaku→saito (defection_succeeded, 41) |
| 20 | 同盟 | 57 / 1561-01 / seed 0 matsudaira→asakura (alliance_rejected, target_refused) | 143 / 1563-05 / seed 13 azai→oda (alliance_rejected, conflicting_hostile_action) |
| 20 | 人物調略 | 3397 / 1561-01 / seed 2 oda→rokkaku (intrigue_succeeded, 31) | 944 / 1560-12 / seed 2 asakura→imagawa (intrigue_succeeded, 46) |
| 20 | 離反 | 353 / 1561-01 / seed 2 imagawa→rokkaku (defection_succeeded, 44) | 137 / 1561-02 / seed 3 rokkaku→saito (defection_succeeded, 43) |
| 40 | 同盟 | 44 / 1561-01 / seed 6 matsudaira→asakura (alliance_rejected, target_refused) | 246 / 1563-02 / seed 12 asakura→oda (alliance_rejected, conflicting_hostile_action) |
| 40 | 人物調略 | 1699 / 1560-12 / seed 2 oda→rokkaku (intrigue_succeeded, 34) | 1635 / 1560-11 / seed 1 asakura→imagawa (intrigue_succeeded, 38) |
| 40 | 離反 | 594 / 1560-12 / seed 2 imagawa→rokkaku (defection_succeeded, 47) | 121 / 1561-01 / seed 12 rokkaku→saito (defection_succeeded, 38) |

同月・同主体・同種別の記録を順に対応づけ、既存対象が新規対象に変わったものを数えた。離反は成功した同一人物を照合した。

| 振幅 | 打診・調略・離反の置換件数 | 最初の置換 |
| --- | --- | --- |
| 0 | 40 / 3460 / 20 | 1561-01 / seed 0 imagawa: saito → rokkaku (defection_succeeded) |
| 10 | 49 / 1923 / 25 | 1561-01 / seed 1 matsudaira: kitabatake → asakura (alliance_rejected) |
| 20 | 47 / 1222 / 19 | 1561-01 / seed 0 matsudaira: kitabatake → asakura (alliance_rejected) |
| 40 | 27 / 367 / 23 | 1560-12 / seed 2 imagawa: matsudaira → rokkaku (defection_succeeded) |
