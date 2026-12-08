# 切替時の最終照合（Python → TypeScript、Issue #30）

エンジンの正本を `ui/src/engine/`（TypeScript）へ移すにあたり、2026-12-08 に行った最後の Python / TS 照合の記録。
以後 `engine/`（Python）は更新しないので、**TS が Python と一致していた根拠はこの記録だけ**になる。golden テストが示すのは「以前の TS と同じ」ことまで。

結果: **照合した範囲ですべて一致。**

## 対象と環境

| 項目 | 値 |
|---|---|
| 照合したコミット | `9ca2372459be422a118edc65e834f5480076ea85`（計測系の TS 追加後、parity テスト削除前） |
| `engine/`・`data/` | `5f13841`（PR #31 マージ）から無変更 |
| `rule_version` / `rng_salt` | `e4-0.2` / `e1-0.1` |
| Python / Node | 3.14.4 / 22.22.1 |

入力の SHA-256:

| ファイル | SHA-256 |
|---|---|
| `data/integration/okehazama_world.json` | `ad1f1a18be3e37065101305eb9d04436a15ca63722d9c26d45891509ab3a183f` |
| `data/integration/okehazama_reference.json` | `0257f5e000b054765d379fd747f70c78e9163354ec5e792a9c2fe00add537144` |
| `data/integration/naming_eval_cases.json` | `89b32e6c42c4e9d9e2066ed530335bcbec0c2d6c1f465459da39d233dc527bdf` |
| `data/patterns/s0_patterns.json` | `3c82ddd855c123381a1c54b411a18b1d05c65bfdbcf6c42297cb7405428f5215` |
| `data/pilot/initial_state.json` | `98d81d855f8bc513908faaa7f38fc4d95a04e449211462d25814e26b46e09777` |
| `data/pilot/events.json` | `ac7391bb14e955408f365321e916e49483707ecd60ad42cfd9aed2199070976c` |
| `data/pilot/generic_templates.json` | `2e5300b97d8eb5eb844899532445958d399d861abe6007beee78b48f45f4ef7d` |
| `ui/src/engine/incident/fixtures.json` | `5d435ede7dc7edb510e25337a499b6a920314c6149c654b06652b089023fec2a` |

## 実行したことと結果

| コマンド | 結果 |
|---|---|
| `python3 -m unittest discover -s tests` | 191 件 OK |
| `python3 data/pilot/validate.py` | 成功 |
| `python3 ui/scripts/gen_incident_fixtures.py --check` | 差分なし |
| `cd ui && npm run typecheck` | 成功 |
| `cd ui && npm test`（live parity を含む） | 9 ファイル、380 件成功 / 2 件 skip |

skip の 2 件は `integration/browser.test.ts` の「標本の IndexedDB 保存」。Node に IndexedDB がないためで、`npm run test:browser` で実行する。Python との照合とは関係ない。

live parity の対象（初期状態＋介入＋シード）:

- 台本型: 8 ケース（年代記と全 32 か月の月末状態）
- 発生型: `fixtures.json` の RUNS 130 件、STAGES 99 件、差分スイープ（`sweep` ケース × seed 0〜19 × amplitude 0/100/500/1000）、正規化ハッシュと `json.dumps` 4 形式、系譜合成 19 件、乱数見本、言語間の途中再開
- 命名器: `tests/fixtures` 由来のケース、境界条件、分類評価ケースの全件
- 統合: 10 実行（無介入、介入 5 種、seed 1/2/3/7 × amplitude 100）

### 計測報告

同じ引数で Python と Node を実行して比較した。

| 報告 | 引数 | markdown | JSON（パースして比較） |
|---|---|---|---|
| 4軸ゲート | `--seeds 0:20` | バイト一致 | 一致 |
| 4軸ゲート | `--seeds 20:120` | バイト一致 | 一致 |
| フィッティング | 既定 | バイト一致 | 一致 |
| フィッティング | `--search-space`（`COMMANDER_DEATH_RISK [0,650]`、`LEADER_WEIGHT_AMBITION [40,100]`）`--mode grid --train-seeds 3:7 --eval-seeds 200,201 --amplitudes 80,0 --w-naming 0.03125` | バイト一致 | 一致 |
| 4軸ゲート | `--seeds 5,9 --amplitudes 80,10` | バイト一致 | 一致 |

下の 2 行はコミット前の同じ内容の作業ツリーで実行した。

`--seeds 20:120` の振幅0 exact ゲートは `passed: True`（振幅0で全パターンが exact）。

**許容した差: なし。** `Math.log` の 1ulp 差に備え、`branch_diversity_score`・`score`・`contributions`・`overfit_gap` には絶対誤差 1e-12 を認める比較にしていたが、実際に使った欄は 0 だった。ほかの欄は厳密一致で比較した。感度の `delta` は許容の対象にしていないが一致した。

### 戦死率表

対象は参照データの `yoshimoto_died_in_owari_battle`（`imagawa-yoshimoto`、理由 `battle` / `wipeout`、窓 18724..18726）。Python 側は下の一時スクリプト、Node 側は `npm run gates -- --deaths`。全セル一致。

| seeds | 振幅 | run | 窓内 | 全期間 | 戦死者 | succession | succession_unknown | faction_extinct |
|---|---|---|---|---|---|---|---|---|
| 20:120 | 0 | 100 | 100 | 100 | 100 | 100 | 0 | 0 |
| 20:120 | 10 | 100 | 100 | 100 | 100 | 100 | 0 | 0 |
| 20:120 | 20 | 100 | 100 | 100 | 100 | 100 | 0 | 0 |
| 20:120 | 40 | 100 | 98 | 100 | 100 | 100 | 0 | 0 |
| 20:120 | 80 | 100 | 85 | 100 | 100 | 100 | 0 | 0 |
| 0:20 | 0 | 20 | 20 | 20 | 20 | 20 | 0 | 0 |
| 0:20 | 10 | 20 | 20 | 20 | 20 | 20 | 0 | 0 |
| 0:20 | 20 | 20 | 20 | 20 | 20 | 20 | 0 | 0 |
| 0:20 | 40 | 20 | 18 | 20 | 20 | 20 | 0 | 0 |
| 0:20 | 80 | 20 | 15 | 19 | 19 | 19 | 0 | 0 |

## 照合の対象外（言語差）

次の入力は Python と TS の一致の対象にしていない。

1. 安全整数（±(2^53−1)）を超える値、非整数、0 以下の除数になる状態計算は、TS では例外にする（Python は続ける場合がある）。
2. JS は `1` と `1.0` を区別できない。Python が拒否する float の介入値 `5.0` を TS は受け入れる。探索空間の候補値の `600.0` も同じ。
3. Python は `bool` を `int` として受け入れる（介入値・`amplitude`）。TS は拒否する。
4. 例外は種類（`ValueError`↔`IncidentValueError`、`KeyError`↔`MissingKeyError`、`InvariantViolationError`）を合わせるだけで、型名と文面は一致しない。型そのものが壊れた入力では種類も保証しない。計測系の入力エラーは TS では `Error`。
5. Python は `world_seed` の型を検査しない。TS は安全整数だけを受ける。float の `1.0` は Python では `"1.0"` として乱数キーに入るが、JSON を読んだ TS では `1` になり、例外にならず乱数がずれる。
6. 出生中止の原因を集める ID の解析で、Python の `int()` が受ける前後の空白・`+`・`_` を TS は受けない。
7. `canonical_state_hash` は安全整数でない数値を含む状態を TS では拒否する（Python は float もハッシュする）。
8. 未知の config キーは、TS では `IncidentValueError`（Python は `TypeError`）。
9. `__proto__` という ID は TS では扱えない。

## 再現手順

照合したコミットを checkout し、`ui/` で `npm ci` する。比較用の次の 2 本は切替後のツリーに置かないので、リポジトリ外へ保存して使う。

```sh
python3 scripts/report_gates.py --seeds 20:120 --out-json $W/py.json --out-md $W/py.md
(cd ui && npm run gates -- --seeds 20:120 --out-json $W/ts.json --out-md $W/ts.md)
cmp $W/py.md $W/ts.md
python3 $W/compare.py $W/py.json $W/ts.json
python3 $W/py_deaths.py "$PWD" 20:120
(cd ui && npm run gates -- --seeds 20:120 --deaths)
```

`compare.py`:

```python
import json, sys
used = {}
def walk(a, b, path):
    if isinstance(a, dict) and isinstance(b, dict):
        assert a.keys() == b.keys(), (path, sorted(a), sorted(b))
        for k in a: walk(a[k], b[k], path + [k])
    elif isinstance(a, list) and isinstance(b, list):
        assert len(a) == len(b), (path, len(a), len(b))
        for i, (x, y) in enumerate(zip(a, b)): walk(x, y, path + [str(i)])
    elif a == b and isinstance(a, bool) == isinstance(b, bool):
        return
    elif isinstance(a, float) and isinstance(b, (int, float)) and abs(a - b) <= 1e-12 and (
            any(p in ("branch_diversity_score", "score", "contributions", "overfit_gap") for p in path)):
        used[".".join(path)] = abs(a - b)
    else:
        raise AssertionError((".".join(path), a, b))
walk(json.load(open(sys.argv[1])), json.load(open(sys.argv[2])), [])
print("json equal; tolerance used on", len(used), "fields, max", max(used.values(), default=0))
for k in used: print("   ", k, used[k])
```

`py_deaths.py`:

```python
import json, sys
sys.path.insert(0, sys.argv[1])
from engine.integration import load_reference, run_with_naming
from engine.naming import load_registry
world = json.load(open(f"{sys.argv[1]}/data/integration/okehazama_world.json"))
reg = load_registry(f"{sys.argv[1]}/data/patterns/s0_patterns.json")
start, end = map(int, sys.argv[2].split(":"))
for amp in (0, 10, 20, 40, 80):
    rs = [run_with_naming(world, world_seed=s, amplitude=amp, registry=reg, catch_invariant_errors=True) for s in range(start, end)]
    rs = [r for r in rs if not r.aborted_on_invariant_violation]
    died = [[i for i in r.chronicle if i["kind"] == "person_died" and i["outcome"].get("reason") in ("battle", "wipeout")] for r in rs]
    y = "imagawa-yoshimoto"
    count = lambda k: sum(i["kind"] == k for r in rs for i in r.chronicle)
    row = [amp, len(rs), sum(any(i["roles"]["person"] == y and 18724 <= i["month_index"] <= 18726 for i in d) for d in died),
           sum(any(i["roles"]["person"] == y for i in d) for d in died), sum(map(len, died)),
           count("succession"), count("succession_unknown"), count("faction_extinct")]
    print("| " + " | ".join(map(str, row)) + " |")
```

## golden への切り替え

切替コミットで、live parity を golden（`ui/src/engine/golden/golden.json`、ケースごとの正規化 JSON の SHA-256）との比較に置き換え、`ui/scripts/{python_oracle,incident_oracle,naming_oracle,gen_incident_fixtures}.py` を削除した（git の履歴に残る）。

golden を作った直後、削除前の oracle の出力と golden の対象の出力を直接比較した（正規化 JSON の一致）。エンジンのコードは照合したコミットから意味論を変えていない（コメントだけ）。

| 群 | 件数 | Python との不一致 |
|---|---|---|
| scripted（台本型） | 8 | 0 |
| incident_runs | 130 | 0 |
| incident_stages | 99 | 0 |
| incident_sweep | 1520 | 0 |
| state_hashes | 3 | 0 |
| py_json | 3 | 0 |
| genealogy | 19 | 0 |
| naming | 61 | 0 |
| integration | 10 | 0 |

命名器の入力のうち `tests/fixtures` と境界条件から Python が作っていた 52 件は、静的な `ui/src/engine/naming/cases.json` に書き出した。残り 9 件は `data/integration/naming_eval_cases.json` を直接読む。

### テストの対応表

切替前（Issue 着手時）は 8 ファイル、368 件成功 / 2 skip。計測系のテスト 12 件を足した照合時点が 380 / 2、切替後が 379 / 2（11 ファイル）。

| 切替前 | 件数 | 切替後 | 件数 |
|---|---|---|---|
| `parity.test.ts`: 台本型の Python parity | 8 | `golden.test.ts`: 台本型の golden | 8 |
| `parity.test.ts`: その他 | 19 | `golden.test.ts`: 同じ | 19 |
| `incident/parity.test.ts`: 版（Python・TS・fixture の一致、版違いの拒否） | 2 | `incident/golden.test.ts`: 版（TS・fixture・golden の一致と fixture の導出行、版違いの拒否） | 2 |
| 〃 乱数 | 1 | 同じ | 1 |
| 〃 月次実行のパリティ | 133 | 月次実行の golden | 133 |
| 〃 段階単位（戦死ステージの直接検証を含む） | 100 | 段階単位の golden（直接検証は TS の出力に対して行う） | 100 |
| 〃 被覆（Python 出力と TS 出力） | 2 | 被覆（TS 出力）。**Python 側の 1 件は削除** | 1 |
| 〃 表示 | 1 | 同じ | 1 |
| 〃 差分スイープ | 1 | 同じ（golden と比較） | 1 |
| 〃 言語間の途中再開（両方向） | 2 | **削除**し、TS 内の途中再開（JSON 往復）を追加 | 1 |
| 〃 直列化と系譜合成（ハッシュ、`json.dumps` 4 形式、系譜合成） | 3 | ハッシュと `pyJson` 4 形式を 1 件にまとめ、系譜合成は同じ | 2 |
| 〃 数値境界と言語差 | 5 | 同じ | 5 |
| `naming/parity.test.ts` | 65 | `naming/golden.test.ts` | 65 |
| `integration/integration.test.ts`: Python parity | 10 | `integration/golden.test.ts` | 10 |
| `integration/integration.test.ts`: その他 | 9 | 同じ | 9 |
| 地図座標・世界線・ブラウザ用 | 7（+2 skip） | 同じ | 7（+2 skip） |
| （なし） | — | `integration/measure.test.ts`（計測系） | 12 |
| （なし） | — | `golden/golden.test.ts`（群とケースの過不足、正規化 JSON） | 2 |
