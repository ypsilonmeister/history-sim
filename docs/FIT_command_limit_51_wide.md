# パラメーターフィッティング

mode=grid rounds=1 weights={'series': 0.4, 'state': 0.4, 'diversity': 0.2, 'naming': 0.0}
train=[0, 1, 2, 3, 4, 5] eval=[100, 101, 102, 103, 104, 105] amplitudes=[0, 20, 40]

## 解釈

- 影響が最も大きかったのは COMMAND_TROOPS_PER_LEADERSHIP: 3 を 1 にすると naming_rate_score が -0.5000 動いた。
- COMMAND_TROOPS_PER_LEADERSHIP が動かした指標: score -0.2462（値 1）, series_alignment_score -0.2500（値 1）, final_state_alignment_score -0.3333（値 1）, branch_diversity_score -0.0645（値 1）, naming_rate_score -0.5000（値 1）。
- COMMAND_EXCESS_PERCENT が動かした指標: score -0.3739（値 10）, series_alignment_score -0.4763（値 10）, final_state_alignment_score -0.3333（値 10）, branch_diversity_score -0.2500（値 10）, naming_rate_score -0.5000（値 60）。
- COMMAND_DEFENDER_PERCENT が動かした指標: score -0.1172（値 200）, series_alignment_score -0.0917（値 200）, final_state_alignment_score -0.1852（値 200）, branch_diversity_score -0.0322（値 200）。
- どの指標にも効かなかったパラメータ（全候補で Δ=0）: なし。
- ベースラインから COMMAND_TROOPS_PER_LEADERSHIP: 12→3, COMMAND_EXCESS_PERCENT: 10→30, COMMAND_DEFENDER_PERCENT: 200→300 に変えた候補が train で最高だった。

## ベースラインとベスト

| パラメータ | ベースライン | ベスト |
|---|---|---|
| COMMAND_TROOPS_PER_LEADERSHIP | 12 | 3 |
| COMMAND_EXCESS_PERCENT | 10 | 30 |
| COMMAND_DEFENDER_PERCENT | 200 | 300 |

| 指標 | base train | best train | base eval | best eval |
|---|---|---|---|---|
| score | 0.9795 | 1.0000 | 0.9739 | 1.0000 |
| series_alignment_score | 0.9859 | 1.0000 | 0.9903 | 1.0000 |
| final_state_alignment_score | 0.9630 | 1.0000 | 0.9444 | 1.0000 |
| branch_diversity_score | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| naming_rate_score | 1.0000 | 1.0000 | 1.0000 | 1.0000 |

過適合ギャップ（train - eval）: 0.0000

## 振幅カーブ（ベスト、eval シード）

| 振幅 | exact_rate | partial_rate | naming_rate_score | series_alignment_score | final_state_alignment_score | branch_diversity_score |
|---|---|---|---|---|---|---|
| 0 | 1.0000 | 0.0000 | 1.0000 | 1.0000 | 1.0000 | - |
| 20 | 1.0000 | 0.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| 40 | 1.0000 | 0.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |

## 1変数感度（ベストからの Δ、train）

| パラメータ | 値 | score | series_alignment_score | final_state_alignment_score | branch_diversity_score | naming_rate_score |
|---|---|---|---|---|---|---|
| COMMAND_TROOPS_PER_LEADERSHIP | 1 | -0.2462 | -0.2500 | -0.3333 | -0.0645 | -0.5000 |
| COMMAND_TROOPS_PER_LEADERSHIP | 2 | -0.0900 | -0.1323 | -0.0926 | 0.0000 | 0.0000 |
| COMMAND_TROOPS_PER_LEADERSHIP | 3 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| COMMAND_TROOPS_PER_LEADERSHIP | 4 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| COMMAND_TROOPS_PER_LEADERSHIP | 6 | -0.0374 | -0.0194 | -0.0741 | 0.0000 | 0.0000 |
| COMMAND_TROOPS_PER_LEADERSHIP | 8 | -0.0190 | -0.0106 | -0.0370 | 0.0000 | 0.0000 |
| COMMAND_EXCESS_PERCENT | 10 | -0.3739 | -0.4763 | -0.3333 | -0.2500 | 0.0000 |
| COMMAND_EXCESS_PERCENT | 20 | -0.3456 | -0.4763 | -0.3333 | -0.1089 | 0.0000 |
| COMMAND_EXCESS_PERCENT | 30 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| COMMAND_EXCESS_PERCENT | 40 | -0.0064 | 0.0000 | 0.0000 | -0.0322 | 0.0000 |
| COMMAND_EXCESS_PERCENT | 60 | -0.2333 | -0.2500 | -0.3333 | 0.0000 | -0.5000 |
| COMMAND_DEFENDER_PERCENT | 200 | -0.1172 | -0.0917 | -0.1852 | -0.0322 | 0.0000 |
| COMMAND_DEFENDER_PERCENT | 300 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| COMMAND_DEFENDER_PERCENT | 400 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| COMMAND_DEFENDER_PERCENT | 500 | -0.0064 | 0.0000 | 0.0000 | -0.0322 | 0.0000 |

## 未検証の範囲

- 初期資源・能力値は人工の仮値（史実の推定値ではない）
- 原史料の直接照合は未実施
- 参照データ未検証（採点除外）: mikawa_held_by_matsudaira（独立の厳密な月は未確定）
- 参照データ未検証（採点除外）: mino_held_by_saito（期末の帰属は未確定）
- 三河の支配が今川から松平へ移る時期は未確定（期末状態の採点対象外）
- 美濃の期末帰属は未確定（期末状態の採点対象外）
- train/eval は同一初期世界内のシード分割のみで、単一 fixture 世界への過適合は検出できない

## 入力 SHA-256

- world: bee373cf1ee039dd42e435fc9f0e44cfce5b2557c111fdfa941b70ad7107fbb5
- reference: 0257f5e000b054765d379fd747f70c78e9163354ec5e792a9c2fe00add537144
- patterns: 91f7b5e901a3e25e30d7f9678e75b354e538b3a85c42be4cafc9f786eb309d24
- trace_targets: e0ede1e25e9944886d2ca7e03e1c84078cedb0796dedfbac6bf9f8412cc4b4de
- search_space: 6851f40244dc65106ddbd5917253a0470e2f9e82908197628b0fccd10eb86fde

## 採用判断（#51 レビュー B1 への対応）

- 探索空間: `docs/FIT_command_limit_51_wide_space.json`（TPL 1–8 / EXCESS 10–60 / DEFENDER 200–500、6×5×4=120点）。ベストの 3/30/300 は全軸で内点（TPL は 3 と 4 が同点）。
- ただしこの値を engine.ts に入れて検証したところ、**採用できなかった**:
  - gates（seeds 20:22）: 振幅0で partial 目標 evt-1561-yoshitatsu-death / evt-1561-oda-matsudaira-peace、equivalent 目標 evt-1562-kaminogo が未達（9件中3件）。
  - 全国版（world_1560.json）: 振幅0で武田が三河へ侵攻し、national.test.ts の4件が落ちる（10/10 ゲートを割る）。
  - vitest は 163 件失敗（うち golden 系が大半）。
- 原因: このフィットのスコアは okehazama_world.json の1世界しか見ておらず、全国版と trace の振幅0ゲートを含まない（レビュー N1）。単一世界のスコア 1.0 が、他のゲートを壊す点でも出る。
- 結論: 出荷値は 12/10/200 のまま。「全合戦の整合」を満たすには、全国版と trace ゲートを制約または目的に含めた再フィットが要る。それまでは 12/10/200 を維持する判断をオーナーに確認する（#51 の B1 (b)）。
- 未検証の範囲に追加: 全国版（world_1560.json）はこの掃引に含まれていない。
