# 対照で武田の西の保持が変わる連鎖の診断（Issue #67）

- 測定日: 2026-12-24。範囲は診断と報告で、エンジン・データ・`RULE_VERSION`・golden・テストの期待値は変えていない
- 条件（断りのない限り）: 振幅0・シード0、1560-05〜1562-12（受け入れた期間、Issue #46）。「西の保持」は 1562-12 に武田が三河・尾張・美濃のどれを持つか
- 版: 元の現象は `3710966`（#60 の直前、`e4-0.9`）と `cf3702f`（#60、`e4-0.10`）。main は `99cfa18`（`e4-0.29`）

## 1. 結論

1. #60 の時点の原因は、斎藤に加えた日根野弘就が美濃の守将に選ばれ、守備の損害が少し減ったこと。1561-01 の武田→美濃の浸透の点が 120 から 119 になり、閾値120を1点割った
2. 次の機会は疲弊の門（70以上で停止）が塞ぎ、開始は 1561-01 から 04 に延びた
3. 美濃がまだ斎藤領なので斎藤が 1561-04 に尾張へ出兵でき、尾張の守備が減り荒廃が増えた
4. 1561-06 に美濃の浸透が完了して工作員が空き、翌月に尾張の点が 121 で閾値を超えた
5. main（`99cfa18`）の対照は美濃だけを取る。連鎖の仕組みは残っており、次の候補（南近江）が 117点で閾値に3点足りず、疲弊の門もある。通常 run で西進を止めているのは前線抑制

### 記録の訂正

Issue #67 の本文と [`SAITO_59.md`](SAITO_59.md) は「1561-04 の斎藤の尾張侵攻で、武田の美濃の浸透の完了が遅れた」としていた。遅れは浸透の**開始**（1561-01 → 04）で生じていて、斎藤の出兵より前に決まっている。斎藤の尾張出兵は原因ではあるが、効くのは後段の「尾張の点が閾値を超える」ところ。

## 2. 元の現象の再現と連鎖

当時の版では、上杉の `stub.schedule` を空にする対照と `status = 'collapsed'` の対照が同じ結果だった。以下は前者。

| 版 | 美濃の浸透 | 尾張の浸透 | 西の保持 |
|---|---|---|---|
| `3710966` | 1561-01 開始 → 04 完了 | なし | 美濃 |
| `cf3702f` | 1561-04 開始 → 06 完了 | 1561-07 開始 → 10 完了 | 尾張・美濃 |

浸透の点は `工作側の点 + 名分 − floor(守る当主の知略/2) − floor(守備/10) + floor(荒廃/2) + 動機`（`e4-0.9`・`0.10` には名分と動機の項がない）、閾値は120。

| 世界 | 1560-08・11 の織田戦の守将 | 守備側の損害 | 1561-01 の美濃の守備 | 荒廃 | 点 |
|---|---|---|---:|---:|---:|
| `3710966` | 斎藤義龍 | 51・74 | 419 | 15 | **120**（開始） |
| `cf3702f` | 日根野弘就 | 48・68 | 425 | 15 | **119**（見送り） |

### 反実仮想（`cf3702f`、上杉の予定は空）

| 段 | 変えたもの | 美濃の開始 | 1561-07 の尾張の点 | 西の保持 |
|---|---|---|---:|---|
| — | なし | 1561-04 | 121 | 尾張・美濃 |
| 1 | 日根野を外す | 1561-01 | — | 美濃 |
| 2 | 閾値を 119 にする | 1561-01 | — | 美濃 |
| 3 | 武田の浸透だけ、疲弊の門を外す | 1561-02（点 121） | 112 | 美濃 |
| 4 | 斎藤の尾張への出兵を 1561-04〜06 の間止める | 1561-04 | 112 | 美濃 |

- **段1**: #60 で加わった7名（安藤守就・日比野清実・日根野弘就・稲葉良通・長井衛安・竹中重治・氏家直元）のうち、`3710966` に足して尾張・美濃になるのは日根野だけ。`cf3702f` から抜いて美濃に戻るのも日根野だけ
- **段2**: `3710966` も、閾値を 121 にすると尾張・美濃になる。122 では美濃だけ
- **段3**: 門を外す範囲を全勢力の浸透にしても、設定値 `MAX_EXHAUSTION_FOR_COVERT` を 101 にしても（調略も緩む）、開始月と保持は同じ。設定値を変えた場合だけ 1561-03 の武田の調略が1件増える
- **段4**: 1561-04 の1か月だけ止めると、斎藤は翌月に出兵し、尾張の点は 121 のまま保持も変わらない
- **武田の軍は両方向に効く**: 武田の美濃への出兵を 1561-01〜03 の間止めると、開始は早まらず 1561-06 に遅れ、尾張も 1562-07 に取る。出兵は疲弊を上げて門を閉じる一方、荒廃を増やして美濃の点も上げる。段3の原因は出兵ではなく疲弊の門
- **差分**: どの条件でも、基準と比べて消えた・増えた調略と他勢力の浸透は、武田が浸透中の地域へ仕掛ける調略だけだった（浸透の時期に従って動く）。例外は「武田の美濃への出兵を止める」で、出兵の月も変わる

## 3. main での状態（`99cfa18`）

| run | `FRONT_SUPPRESSION_GENERAL` | 武田の浸透（開始 → 完了） | 西の保持 |
|---|---:|---|---|
| 通常 | 1（既定） | なし | なし |
| 通常 | 0 | 美濃 1560-12 → 1561-03 | 美濃 |
| 対照 | 1 | 美濃 1560-12 → 1561-03 | 美濃 |
| 対照 | 0 | 美濃 1560-12 → 1561-03 | 美濃 |

- 上杉の仮勢力は §11-59 で外れたので、対照は `factions.uesugi.status = 'collapsed'`（`national.core.test.ts` と同じ）
- 通常 run の美濃は、1560-12 に点が 121 で閾値を超えるが `stub_front` で止まる。抑えを切ると対照と同じ月に取る。両者の差は前線抑制で説明できる
- 対照では 1561-01〜03 が疲弊の門。1561-04 の首位は南近江の 117点で、尾張は 104点

### 対照の反実仮想

- **閾値**（全勢力の浸透に掛かる値）: 112〜114 で尾張・美濃、115 以上は美濃だけ。117 では南近江 → 北近江 → 駿河と続く。122 以上では美濃の開始が 1561-04 に遅れる。118〜121 は基準と同じ
- **美濃の初期守備**: −40〜+20 では変わらない。+40 で開始が 1562-06 に遅れる（朝倉の北近江への浸透が増える）
- **疲弊の門の設定値**（観察。全勢力の浸透と調略が共用するので、門の因果の根拠にはしない）: 80 以上で美濃の完了が 1561-02 に早まるが、保持は美濃のまま。武田の調略が1〜2件増える
- **人物**: 織田・斎藤・武田・松平・今川・六角・北条の当主を除く85名を1人ずつ無所属にした。測れた80名のうち結果が変わったのは真田幸綱だけで、開始が 1561-04 に遅れる（保持は美濃のまま）。日根野を外しても変わらない
  - 測れない5名: 実権者の今川義元・北条氏康・六角義賢と、美濃の `resource_bases` に載る安藤守就・稲葉良通。初期状態の検査で弾かれる。「影響なし」には数えない

### 振幅を振った対照（各20シード）

| 振幅 | 美濃のみ | 尾張・美濃 | なし |
|---:|---:|---:|---:|
| 10 | 19 | 1 | 0 |
| 20 | 16 | 3 | 1 |
| 40 | 14 | 1 | 5 |

浸透の開始月・完了月の分布は `spread` 区分の出力にある。美濃の開始は 1560-11〜1562-09 に散る。

## 4. 到達範囲の変遷

`git log --first-parent cf3702f..99cfa18 -- data/national/world_1560.json ui/src/engine/incident/rng.ts` の38件と `cf3702f` の対照を測った。各マージの原因は追っていない。

- 上杉の仮勢力がある版（`47382ea` まで）は「予定を空」と `collapsed` の両方を測り、全版で一致した。切替の直前の `b631eae`（`e4-0.24`）でも一致した（美濃、1561-06 → 09）。PR #174（`7d6e875`）以後は `collapsed` だけ
- 尾張・美濃は `3ecb7ea`（#141）で美濃だけになった。`cc70ecb`（#193、`e4-0.28`）では尾張・美濃が再び出て、次の `6ac2c87`（#195）で消えた。連鎖は一度消えて終わる性質のものではない

| コミット | PR | 版 | 西の保持 | 武田の浸透の完了 |
|---|---|---|---|---|
| `cf3702f` | #60 | `e4-0.10` | 尾張・美濃 | 美濃 1561-06, 尾張 1561-10 |
| `0fb42d6` | #73 | `e4-0.11` | 尾張・美濃 | 美濃 1561-06, 尾張 1561-10 |
| `19ff1ac` | #77 | `e4-0.12` | 尾張・美濃 | 美濃 1561-06, 尾張 1561-11 |
| `70f8fbe` | #81 | `e4-0.12` | 尾張・美濃 | 美濃 1561-06, 尾張 1561-11 |
| `eadf98c` | #99 | `e4-0.15` | 尾張・美濃 | 美濃 1561-06, 尾張 1561-11 |
| `2a6cd88` | #104 | `e4-0.15` | 尾張・美濃 | 美濃 1561-07, 尾張 1561-12 |
| `59b9ef7` | #113 | `e4-0.15` | 尾張・美濃 | 美濃 1561-07, 尾張 1561-12 |
| `cb8c566` | #115 | `e4-0.15` | 尾張・美濃 | 美濃 1561-07, 尾張 1561-12 |
| `432f4de` | #117 | `e4-0.16` | 尾張・美濃 | 美濃 1561-07, 尾張 1561-12 |
| `3eef203` | #122 | `e4-0.16` | 尾張・美濃 | 美濃 1561-07, 尾張 1561-12 |
| `ae1d21c` | #121 | `e4-0.17` | 尾張・美濃 | 美濃 1561-07, 尾張 1561-12 |
| `c64b545` | #125 | `e4-0.17` | 尾張・美濃 | 美濃 1561-07, 尾張 1561-12 |
| `872125d` | #130 | `e4-0.17` | 尾張・美濃 | 美濃 1561-07, 尾張 1561-12 |
| `3ecb7ea` | #141 | `e4-0.18` | 美濃 | 美濃 1562-10 |
| `c52c20a` | #145 | `e4-0.20` | 美濃 | 美濃 1562-10 |
| `abdc24d` | #146 | `e4-0.20` | 美濃 | 美濃 1562-10 |
| `c67ad04` | #147 | `e4-0.20` | 美濃 | 美濃 1562-10 |
| `cd040c0` | #149 | `e4-0.20` | 美濃 | 美濃 1562-10 |
| `f3ecf9c` | #150 | `e4-0.21` | 美濃 | 美濃 1562-10 |
| `6ffa934` | #151 | `e4-0.21` | 美濃 | 美濃 1562-10 |
| `d4cb1f3` | #152 | `e4-0.21` | 美濃 | 美濃 1562-10 |
| `cd08aa7` | #148 | `e4-0.21` | 美濃 | 美濃 1562-10 |
| `f081d03` | #158 | `e4-0.21` | 美濃 | 美濃 1562-10 |
| `75511db` | #153 | `e4-0.22` | 美濃 | 上野 1560-09, 美濃 1561-05 |
| `0f690f9` | #154 | `e4-0.22` | 美濃 | 上野 1560-09, 美濃 1561-05 |
| `bb819a3` | #164 | `e4-0.22` | 美濃 | 美濃 1561-09 |
| `cf7a8d1` | #165 | `e4-0.23` | 美濃 | 美濃 1561-09 |
| `dec3bec` | #166 | `e4-0.23` | 美濃 | 美濃 1561-09 |
| `47382ea` | #171 | `e4-0.24` | 美濃 | 美濃 1561-09 |
| `7d6e875` | #174 | `e4-0.25` | 美濃 | 美濃 1561-09 |
| `9401ca3` | #180 | `e4-0.25` | 美濃 | 美濃 1561-09 |
| `21fb60c` | #185 | `e4-0.26` | 美濃 | 美濃 1561-08 |
| `53bc1fb` | #186 | `e4-0.27` | 美濃 | 美濃 1561-08 |
| `cc70ecb` | #193 | `e4-0.28` | 尾張・美濃 | 美濃 1561-08, 尾張 1562-05, 駿河 1562-10 |
| `6ac2c87` | #195 | `e4-0.28` | 美濃 | 美濃 1561-03 |
| `a5bc615` | #200 | `e4-0.29` | 美濃 | 美濃 1561-03 |
| `786babc` | #218 | `e4-0.29` | 美濃 | 美濃 1561-03 |
| `75d8f92` | #232 | `e4-0.29` | 美濃 | 美濃 1561-03 |
| `99cfa18` | #255 | `e4-0.29` | 美濃 | 美濃 1561-03 |

## 5. 切り分ける論点（この診断では決めない）

- **浸透の連鎖の扱い**: 完了の直後に同じ工作員が次を始められること、閾値の1点で数か月の差と別の地域の保持が生まれることを、一般則で変えるか。材料は §3 の反実仮想と分布。固有名や特定の月で抑える案は §11-12 により候補にしない
- **§11-20 の抑えの引き継ぎ**（2026-12-09 の裁定で残った論点）: この測定の範囲では `FRONT_SUPPRESSION_GENERAL=1`（§11-59）が通常 run の西進を止めている。抑えが掛からないのは、相手の総兵力が自分の20%未満（`FRONT_NEGLIGIBLE_PERCENT`、§11-64）、相手と交戦中、支配者のいない地域、交戦相手の出兵記録がまだない間。これで決着とみなすかはオーナーが決める

## 6. 再現手順

### main の測定

```sh
cd ui
node scripts/run-ts.mjs scripts/diagnose-takeda-west.ts trace           # 毎月の判断の内訳（自己検査つき）
node scripts/run-ts.mjs scripts/diagnose-takeda-west.ts counterfactual
node scripts/run-ts.mjs scripts/diagnose-takeda-west.ts persons
node scripts/run-ts.mjs scripts/diagnose-takeda-west.ts spread
```

`trace` は毎月、門・候補数・首位・次点・閾値・選択の可否を公開関数で計算し直してフックの値と照合し、フックなしの実行と年代記・最終状態が一致することを確かめる。食い違えば例外で止まる。

### 当時の版の測定

旧版には判断の計測フックがないので、`git archive` で展開した写しにだけ計測行を入れた。コミットしていないので、付録の3ファイルを作業ディレクトリに置く。

```sh
T=$(mktemp -d)   # 付録の m67.ts・patch.py・history.sh をここに置き、history.sh に実行権を付ける
for c in 3710966 cf3702f; do
  mkdir $T/$c && git archive $c ui data | tar -x -C $T/$c
  ln -sfn $PWD/ui/node_modules $T/$c/ui/node_modules
  cp $T/m67.ts $T/$c/ui/scripts/ && python3 -I $T/patch.py $T/$c
done
(cd $T/cf3702f/ui && node scripts/run-ts.mjs scripts/m67.ts $T/spec.json)
$T/history.sh b631eae $T   # §4 は版ごとにこれを実行し、$T/h-<commit>/out を読む
```

`spec.json` は条件の配列。`control` は `schedule` か `collapsed`、他の指定は次のとおり。

| 指定 | 内容 |
|---|---|
| `{"remove": "hineno-hironari"}` | 人物を無所属にする |
| `{"add": "hineno-hironari", "from": "<cf3702f の world_1560.json>"}` | 人物を足す（`3710966` 側） |
| `{"threshold": 119}` / `{"cfgGate": 101}` | 閾値／疲弊の門の設定値 |
| `{"gate": "takeda"}` / `{"gate": "all"}` | 浸透の疲弊の判定だけを外す |
| `{"drop": [{"attacker": "saito", "target": "owari", "from": [1561, 4], "to": [1561, 6]}]}` | 判断の直後に侵攻の意図を取り除く |
| `{"detail": true}` | 月ごとの点と美濃の合戦を出す |

例: `[{"id":"base","control":"schedule","detail":true},{"id":"gate takeda","control":"schedule","gate":"takeda"}]`

## 7. 未検証事項

- 当時の版は main の `node_modules` で動かした（Issue の記録と月まで一致）
- 1563年以降は測っていない
- 当時の版の反実仮想と人物の足し引きは振幅0・シード0だけ
- 人物を外しても、家への所属や親子などの系譜は残る。2人以上の組み合わせは試していない
- §4 の各マージで到達範囲が変わった原因は追っていない

## 付録: 当時の版の計測

### 計測行の差分（`cf3702f`。`3710966` にも `patch.py` で同じ置換を当てる）

```diff
--- a/ui/src/engine/incident/repertoire.ts
+++ b/ui/src/engine/incident/repertoire.ts
@@ -337,7 +337,7 @@
 function planInfiltration(state: State, cfg: ConfigValues, rng: Rng, amplitude: number, actor: string):
   InfiltrationIntent | null {
   const faction = state.factions[actor];
-  if (faction.exhaustion >= cfg.MAX_EXHAUSTION_FOR_COVERT || faction.treasury_supply < cfg.INFILTRATION_MIN_TREASURY) {
+  if ((faction.exhaustion >= cfg.MAX_EXHAUSTION_FOR_COVERT && !(globalThis as any).__h67?.noGate(actor)) || faction.treasury_supply < cfg.INFILTRATION_MIN_TREASURY) {
     return null;
   }
   const persons = state.persons;
@@ -363,6 +363,7 @@
       + rngDelta(rng, amplitude, 'infiltration_decision', `${actor}:${rid}`, 5000));
     candidates.push([safeInt(-score), rid]);
   }
+  (globalThis as any).__h67?.plan(actor, candidates, state);
   const top = best(candidates);
   if (top === null || -top[0] < cfg.INFILTRATION_THRESHOLD) return null;
   return {
--- a/ui/src/engine/incident/processes.ts
+++ b/ui/src/engine/incident/processes.ts
@@ -375,7 +375,7 @@
     }
     trace.push(entry);
   }
-  return [[...intents, ...repertoire.evaluateIntents(snapshot, cfg, rng, amplitude, month)], trace];
+  return [[...intents, ...repertoire.evaluateIntents(snapshot, cfg, rng, amplitude, month)].filter((i) => (globalThis as any).__h67?.keep(i) ?? true), trace];
 }
 
 /** 指揮官補正（100 + 統率 + 武勇/2 + 知略/2）。合戦解決と侵攻評価で共有する。 */
```

### `patch.py`

```python
import sys, pathlib
root = pathlib.Path(sys.argv[1]) / 'ui/src/engine/incident'
def sub(name, old, new):
    p = root / name
    t = p.read_text()
    assert t.count(old) == 1, (name, old, t.count(old))
    p.write_text(t.replace(old, new))
sub('repertoire.ts', 'if (faction.exhaustion >= cfg.MAX_EXHAUSTION_FOR_COVERT || faction.treasury_supply < cfg.INFILTRATION_MIN_TREASURY) {',
    'if ((faction.exhaustion >= cfg.MAX_EXHAUSTION_FOR_COVERT && !(globalThis as any).__h67?.noGate(actor)) || faction.treasury_supply < cfg.INFILTRATION_MIN_TREASURY) {')
src = (root / 'repertoire.ts').read_text()
a = src.index('function planInfiltration')
m = 'const top = best(candidates);'
i = src.index(m, a)
(root / 'repertoire.ts').write_text(src[:i] + '(globalThis as any).__h67?.plan(actor, candidates, state);\n  ' + src[i:])
sub('processes.ts', 'return [[...intents, ...repertoire.evaluateIntents(snapshot, cfg, rng, amplitude, month)], trace];',
    'return [[...intents, ...repertoire.evaluateIntents(snapshot, cfg, rng, amplitude, month)].filter((i) => (globalThis as any).__h67?.keep(i) ?? true), trace];')
```

### `m67.ts`

```ts
// Issue #67: 当時の版で対照を測る（git archive で展開した写しの ui/scripts/ に置いて使う）
import { readFileSync } from 'node:fs';
import { IncidentConfig, IncidentEngine, monthIndex, RULE_VERSION } from '../src/engine/incident/index';

const END = monthIndex(1562, 12);
const WEST = ['mikawa', 'owari', 'mino'];
const label = (m: number) => `${Math.floor((m - 1) / 12)}-${String(((m - 1) % 12) + 1).padStart(2, '0')}`;
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));

export function main(argv: string[]): void {
  const specs = JSON.parse(readFileSync(argv[0], 'utf8'));
  const data = new URL('../../data/national/world_1560.json', import.meta.url).pathname;
  for (const s of specs) {
    const w = read(data);
    const u = w.factions.uesugi;
    if (s.control === 'schedule') u.stub.schedule = [];
    else u.status = 'collapsed';
    if (s.add) w.persons[s.add] = read(s.from).persons[s.add];
    if (s.remove) {
      w.persons[s.remove].faction = null;
      for (const f of Object.values<any>(w.factions)) if (f.heirs) f.heirs = f.heirs.filter((h: string) => h !== s.remove);
    }
    const log: any = { month: 0, plans: {} as Record<string, unknown> };
    (globalThis as any).__h67 = {
      noGate: (actor: string) => s.gate === 'all' || (s.gate === 'takeda' && actor === 'takeda'),
      plan(actor: string, list: [number, string][], state: any) {
        if (actor !== 'takeda') return;
        const best = [...list].sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1))[0];
        const at = (rid: string) => {
          const c = list.find((x) => x[1] === rid);
          return { score: c ? -c[0] : null, garrison: state.regions[rid].garrison, devastation: state.regions[rid].devastation };
        };
        log.plans[label(log.month)] = { best: best && `${best[1]}=${-best[0]}`, mino: at('mino'), owari: at('owari') };
      },
      keep: (i: any) => !(s.drop ?? []).some((d: any) => (i.kind ?? 'invasion') === 'invasion' && i.attacker_id === d.attacker
        && i.target_region === d.target && log.month >= monthIndex(...(d.from as [number, number])) && log.month <= monthIndex(...(d.to as [number, number]))),
    };
    const config: any = {};
    if (s.threshold) config.INFILTRATION_THRESHOLD = s.threshold;
    if (s.cfgGate) config.MAX_EXHAUSTION_FOR_COVERT = s.cfgGate;
    const engine = new IncidentEngine(w, { worldSeed: 0, amplitude: 0, config: new IncidentConfig(config) });
    for (let m = monthIndex(1560, 5); m <= END; m++) { log.month = m; engine.stepMonth(m); }
    const list = (kind: string, key: string, actor: string) => engine.chronicle
      .filter((i: any) => i.kind === kind && i.roles[key] === actor).map((i: any) => `${label(i.month_index)} ${i.region_id}`);
    const covert = engine.chronicle.filter((i: any) => /^(infiltration|intrigue)_/.test(i.kind))
      .map((i: any) => `${label(i.month_index)} ${i.kind} ${i.roles.actor} ${i.region_id ?? i.roles.target ?? ''}`);
    const out: any = {
      id: s.id, version: RULE_VERSION,
      held: WEST.filter((r) => engine.state.regions[r].controller === 'takeda'),
      started: list('infiltration_started', 'actor', 'takeda'), completed: list('infiltration_completed', 'actor', 'takeda'),
      takedaInvasions: list('invasion_launched', 'attacker', 'takeda'), saitoInvasions: list('invasion_launched', 'attacker', 'saito'),
      covert,
    };
    if (s.detail) {
      out.plans = log.plans;
      out.minoBattles = engine.chronicle.filter((i: any) => i.region_id === 'mino' && i.month_index <= monthIndex(1561, 1)
        && /battle|invasion|engag|siege/.test(i.kind)).map((i: any) => ({ at: label(i.month_index), kind: i.kind, roles: i.roles, outcome: i.outcome,
          diffs: i.state_diffs.filter((d: any) => /regions\.mino\.(garrison|devastation)/.test(d.path)) }));
    }
    console.log(JSON.stringify(out));
  }
}
```

### `history.sh`

```sh
#!/bin/sh
# 使い方（リポジトリの根で）: history.sh <commit> <作業ディレクトリ>
# 仮勢力の予定がある版は「予定を空」と collapsed の両方、ない版は collapsed だけを測る
set -e
c=$1; d=$2/h-$c; repo=$PWD; mkdir -p "$d"
git archive "$c" ui data | tar -x -C "$d"
rm -f "$d/ui/node_modules"   # 版によってはリンクが追跡されている
ln -s "$repo/ui/node_modules" "$d/ui/node_modules"
cp "$(dirname "$0")/m67.ts" "$d/ui/scripts/"
if git show "$c:data/national/world_1560.json" | python3 -I -c 'import json,sys; sys.exit("stub" not in json.load(sys.stdin)["factions"]["uesugi"])'; then
  echo '[{"id":"schedule","control":"schedule"},{"id":"collapsed","control":"collapsed"}]' > "$d/spec.json"
else
  echo '[{"id":"collapsed","control":"collapsed"}]' > "$d/spec.json"
fi
cd "$d/ui" && node scripts/run-ts.mjs scripts/m67.ts "$d/spec.json" > "$d/out" 2>&1 || true
```
