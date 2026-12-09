# パラメーターフィッティング

mode=grid rounds=1 weights={'series': 0.4, 'state': 0.4, 'diversity': 0.2, 'naming': 0.0}
train=[0, 1, 2, 3, 4, 5] eval=[100, 101, 102, 103, 104, 105] amplitudes=[0, 20, 40]

## 解釈

- 影響が最も大きかったのは COMMAND_TROOPS_PER_LEADERSHIP: 8 を 16 にすると naming_rate_score が -0.5000 動いた。
- COMMAND_TROOPS_PER_LEADERSHIP が動かした指標: score -0.2455（値 16）, series_alignment_score -0.2482（値 16）, final_state_alignment_score -0.3333（値 16）, naming_rate_score -0.5000（値 16）, branch_diversity_score -0.0645（値 16）。
- COMMAND_EXCESS_PERCENT が動かした指標: score -0.3540（値 5）, series_alignment_score -0.4892（値 5）, final_state_alignment_score -0.3796（値 5）, branch_diversity_score -0.0322（値 5）。
- COMMAND_DEFENDER_PERCENT が動かした指標: score -0.1340（値 150）, series_alignment_score -0.0759（値 150）, final_state_alignment_score -0.2593（値 150）。
- どの指標にも効かなかったパラメータ（全候補で Δ=0）: なし。
- ベースラインから COMMAND_TROOPS_PER_LEADERSHIP: 12→8, COMMAND_EXCESS_PERCENT: 10→20, COMMAND_DEFENDER_PERCENT: 200→300 に変えた候補が train で最高だった。

## ベースラインとベスト

| パラメータ | ベースライン | ベスト |
|---|---|---|
| COMMAND_TROOPS_PER_LEADERSHIP | 12 | 8 |
| COMMAND_EXCESS_PERCENT | 10 | 20 |
| COMMAND_DEFENDER_PERCENT | 200 | 300 |

| 指標 | base train | best train | base eval | best eval |
|---|---|---|---|---|
| score | 0.9795 | 0.9901 | 0.9739 | 0.9838 |
| series_alignment_score | 0.9859 | 0.9938 | 0.9903 | 0.9965 |
| final_state_alignment_score | 0.9630 | 0.9815 | 0.9444 | 0.9630 |
| branch_diversity_score | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| naming_rate_score | 1.0000 | 1.0000 | 1.0000 | 1.0000 |

過適合ギャップ（train - eval）: 0.0063

## 振幅カーブ（ベスト、eval シード）

| 振幅 | exact_rate | partial_rate | naming_rate_score | series_alignment_score | final_state_alignment_score | branch_diversity_score |
|---|---|---|---|---|---|---|
| 0 | 1.0000 | 0.0000 | 1.0000 | 1.0000 | 1.0000 | - |
| 20 | 1.0000 | 0.0000 | 1.0000 | 0.9974 | 0.9444 | 1.0000 |
| 40 | 1.0000 | 0.0000 | 1.0000 | 0.9921 | 0.9444 | 1.0000 |

## 1変数感度（ベストからの Δ、train）

| パラメータ | 値 | score | series_alignment_score | final_state_alignment_score | branch_diversity_score | naming_rate_score |
|---|---|---|---|---|---|---|
| COMMAND_TROOPS_PER_LEADERSHIP | 8 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| COMMAND_TROOPS_PER_LEADERSHIP | 12 | -0.0412 | -0.0290 | -0.0741 | 0.0000 | -0.0556 |
| COMMAND_TROOPS_PER_LEADERSHIP | 16 | -0.2455 | -0.2482 | -0.3333 | -0.0645 | -0.5000 |
| COMMAND_EXCESS_PERCENT | 5 | -0.3540 | -0.4892 | -0.3796 | -0.0322 | 0.0000 |
| COMMAND_EXCESS_PERCENT | 10 | -0.3306 | -0.4584 | -0.3519 | -0.0322 | 0.0000 |
| COMMAND_EXCESS_PERCENT | 20 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| COMMAND_DEFENDER_PERCENT | 150 | -0.1340 | -0.0759 | -0.2593 | 0.0000 | 0.0000 |
| COMMAND_DEFENDER_PERCENT | 200 | -0.1136 | -0.0432 | -0.2407 | 0.0000 | 0.0000 |
| COMMAND_DEFENDER_PERCENT | 300 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 |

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
- search_space: 23ba870bed6d63670e003f7a59c7bd533cbab65cf3c804eafbdbe581c2dbb03f
