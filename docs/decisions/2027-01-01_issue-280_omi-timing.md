# 南近江を期限までに取れない理由と、失う相手が変わる境目

- 日付　2027-01-01
- 対象　#280（関連 #445、#436、#313）
- 基準　`4ddba34`、`e4-0.49`。全国版、1560-05〜1573-12、振幅0、シード0。エンジン、データ、設定、採点は変更なし。
- 目的　[24点の探索](2027-01-01_issue-445_spine-window-distance.md)で南近江が最も早い番号14と、既存合格の時期のずれが最小の番号20を対照にする。両方とも野戦決着の戦力比105%、基礎損耗率201‰。侵攻閾値だけが14で120、20で119。以下の行動や兵数はシミュレーション内の観測値。

## 期限を過ぎた時点で、二つの攻略手段がともに届いていない

3点とも美濃を1568-09に取得し、翌月に織田が六角との野戦に勝って南近江の攻囲を始めた。[07の許容期間](../../data/national/spine.json)は1567-09〜1569-09。期末までの保持も[採点条件](../../ui/src/spine/score.ts)に含む。

| 1569-09末 | 攻囲兵 | 守備兵 | 攻囲経過 / その月に必要な月数 | 守備側の兵糧 | 織田の浸透点 / 閾値 |
|---|---:|---:|---:|---:|---:|
| 既定 | 585 | 268 | 11 / 34 | 19,209 | 104 / 122 |
| 14 | 585 | 267 | 11 / 34 | 19,084 | 104 / 122 |
| 20 | 585 | 264 | 11 / 33 | 19,101 | 104 / 122 |

- [通常の開城](../../ui/src/engine/incident/processes.ts)は兵糧が尽きるか、攻囲月数が「守備兵×75÷攻囲兵」の切り捨て（下限1）に達したとき。必要月数は毎月計算し直す。支配移行は開城の翌月なので、この開始月なら1569-08までの10か月で開城する必要がある。攻囲兵585が変わらない場合、兵糧がある限り守備兵85以下が必要になる。実際は3点とも攻囲開始から期限まで守備兵が減らなかった。
- [浸透](../../ui/src/engine/incident/repertoire.ts)は1568-11〜1569-09に104点で止まった。3点とも浅井が六角領へ攻めて織田の攻囲軍と2度衝突し、荒廃が42→52→62に上がる。2戦目の翌月、織田は124点で浸透を始める。1戦目から既に期限後だった。
- 浅井との最初の交戦が09の合格月になる（`score.ts` の `hostility`）。浅井の当初の攻撃先は六角領であり、09の合格だけから浅井が織田との関係を意図的に破ったとは言えない。

## 北近江での1点差が浅井の出兵月を変える

1568-06、六角から北近江への侵攻点は両方119。14では見送り、20では出兵して浅井に撃退された。両方で浅井の6月末の疲弊は70だった。

| 1568-07の浅井 | 維持判定時の兵数 / 上限 | 出兵判断時の疲弊 | 次の南近江出兵 | 織田との初戦（09） | 2戦目 |
|---|---:|---:|---|---|---|
| 14 | 903 / 903 | 65 | 1568-07 | 1569-10 | 1570-07 |
| 20 | 850 / 817 | 75 | 1568-09 | 1569-12 | 1570-08 |

浅井は北近江の防衛に勝ったが、人口・荒廃から計算する維持上限が兵数を下回った。[月初の処理](../../ui/src/engine/incident/processes.ts)で通常の疲弊回復（−5）が止まり、超過分の疲弊（+5）が付く。疲弊70以上で出兵できず、20で浅井が出兵できるのは9月になる。

対照として14で1568-06だけ全勢力の侵攻閾値を119に下げた。その月に増えた出来事は六角の北近江への出陣・合戦・撤退。1568-06〜1571-09の40か月、南近江の支配・守備・動員可能兵・荒廃・本領での勝利記録・浸透の勢力と進捗、南北近江への侵攻候補の勢力と点数が20と一致した。全国の全状態についての一致は主張しない。

逆に20で同月だけ120にしても、7月には六角が119点で再び出兵する。さらに、14で1570-06だけ119にすると浅井の攻撃が1か月早まる。閾値を下げたときの影響は、その月に119点を取った勢力によって逆方向にもなる。

## 野戦勝利から24か月と25か月で、取得方法と失陥経路が分かれる

[本領の抵抗判定](../../ui/src/engine/incident/repertoire.ts)は、[その地での野戦勝利](../../ui/src/engine/incident/relations.ts)から `REASON_WINDOW_MONTHS`（24）か月後までを含む。織田が六角に勝った月は3点とも1568-10。

| 点 | 浸透開始 | 浸透が100に達する月（勝利からの月数） | 支配移行と月末守備 | 最初の失陥 | 1573-12の支配 |
|---|---|---|---|---|---|
| 既定 | 1570-10 | 1570-12（26） | 1571-01 開城後、342 | 1571-08 浅井 | 織田 |
| 14 | 1570-08 | 1570-10（24） | 1570-10 内応、50 | 1571-09 三好 | 三好 |
| 20 | 1570-09 | 1570-11（25） | 1570-12 開城後、342 | 1571-07 浅井 | 織田 |

- **14**　浸透が完了して支配が移る。浅井が同月に始めようとした浸透は支配交代直後のため却下され、織田の攻囲軍は撤退する。翌月は三好（176点）と浅井（149点）が同時に出兵し、三好が先に織田を破り、浅井も退ける。三好の攻囲9か月で1571-08に開城した。
- **20**　本領の抵抗で内応は不成立。守備が115まで減り、攻囲兵442に対し必要19か月、経過25か月で同月に開城する。開城前に浅井が六角に対して浸透を開始し、翌月の支配交代で[対象が織田に移り進捗が30から15へ半減](../../ui/src/engine/incident/reconcile.ts)。1571-01〜07の調略は7回とも失敗しても、浸透の進捗は29、43、57、71、85、99、100となり、7月に支配が移る。

### 1か月だけ一般設定を変えた対照

各行を別々に走らせ、その月だけ全勢力に同じ変更を適用した。因果の切り分け用で、探索の順位にも合格数にも含めない。

| 元の点 | 変更月 | 変更 | 取得月・守備 | 最初の失陥 |
|---|---|---|---|---|
| 14 | 1568-06 | 侵攻閾値119 | 1570-12・342 | 1571-07 浅井 |
| 20 | 1568-06 | 侵攻閾値120 | 1570-09・48 | 1571-08 三好 |
| 14 | 1570-06 | 侵攻閾値119 | 1570-09・50 | 1571-08 三好 |
| 14 | 1570-10 | 勝利などを覚える期間23か月 | 1570-11・340 | 1571-06 浅井 |
| 20 | 1570-11 | 勝利などを覚える期間25か月 | 1570-11・49 | 1571-10 三好 |

最後の2行で内応の成否と最初に奪う勢力が両方向に入れ替わった。この設定は他の名分の記憶にも共用される。別に14と20の1570-08末のスナップショットから侵攻閾値だけを互いに交換して再開しても、1570-09〜1571-09の13か月は各点の元の支配・守備・動員可能兵・荒廃・勝利記録・浸透状況・南近江への侵攻候補と点数が一致した。

## 同じ11か月を全国の攻囲で比べる

3点で発生した攻囲は延べ20件。作戦IDごとに、開始月末とその後11回の月末をすべて攻囲中（`phase === 'besieging'`）で迎えたのは11件で、**11件ともその間に守備兵数が一度も変わらなかった**。開始月末を含む12回の `regions[target].garrison` を比較した。浸透点は翌月から11回、攻囲側の `decisionProbe` でその地が最良候補として記録されたときの値を取った。

| 攻囲先 | 該当する点 | 開始月末の守備兵（左から順） | 11か月の浸透点 |
|---|---|---|---|
| 河内 | 既定・14・20 | 414・413・413 | 107で一定 |
| 出雲 | 既定・14・20 | 416・427・427 | 最良候補としての記録なし |
| 南近江 | 既定・14・20 | 268・267・264 | 104で一定 |
| 上総 | 14 | 347 | 112で一定 |
| 相模 | 14 | 339 | 90で一定 |

同じ地域を繰り返し含み、短期で決着した9件を除いた集計である。出雲の欠測から浸透点は推定できない。11件の共通点だけで、守備兵の固定が長期化の原因とは断定できない。

最も早い対照でも許容期間を12か月過ぎている。次に検証するなら、攻囲中に兵糧の消費が守備の持続力にいつ反映されるかを、この5地域と短期決着例で比べる。取得後は攻囲軍の扱いと第三者の浸透の引き継ぎを分けて追う。[攻囲中の浸透加点・攻囲軍の合流・進捗リセットの試験](2026-12-31_issue-280_omi-south-chain-and-siege-infiltration.md)では他地域や09が悪化した例がある。07・09・39と全国の既存合格を同時に追う必要がある。

## 再現

`ui/` で `npm run diff -- --set BATTLE_DECISIVE_RATIO_PERCENT=105 --set BASE_LOSS_PERMILLE=201 --set INVASION_THRESHOLD=120 --limit 2000` を実行し、119でも繰り返す。

<details>
<summary>月別の観測と1か月だけの変更を再現する計測例</summary>

次のコードを一時的に `ui/omi.ts` に置き、`ui/` で実行する。末尾の引数は月、設定名、値の順。通常の3走行では不要。0は既定、120は14、119は20を表す。

```sh
node scripts/run-ts.mjs omi.ts 0
node scripts/run-ts.mjs omi.ts 120
node scripts/run-ts.mjs omi.ts 119
node scripts/run-ts.mjs omi.ts 120 1568-06 INVASION_THRESHOLD 119
node scripts/run-ts.mjs omi.ts 119 1568-06 INVASION_THRESHOLD 120
node scripts/run-ts.mjs omi.ts 120 1570-06 INVASION_THRESHOLD 119
node scripts/run-ts.mjs omi.ts 120 1570-10 REASON_WINDOW_MONTHS 23
node scripts/run-ts.mjs omi.ts 119 1570-11 REASON_WINDOW_MONTHS 25
```

```ts
import { worlds } from './src/data/worlds.ts'
import { IncidentConfig, IncidentEngine } from './src/engine/incident/index.ts'
import { monthLabel } from './src/engine/integration/text.ts'

export function main(args) {
  const [threshold, when, key, value] = args
  const cfg = new IncidentConfig(Number(threshold) ? {
    BATTLE_DECISIVE_RATIO_PERCENT: 105, BASE_LOSS_PERMILLE: 201, INVASION_THRESHOLD: Number(threshold),
  } : {})
  const engine = new IncidentEngine(worlds().national_1560.world, { config: cfg })
  engine.ctx.capacityProbe = p => {
    if (p.faction === 'azai' && monthLabel(p.month) === '1568-07') console.log('浅井', p.total, p.maintainable)
  }
  engine.ctx.decisionProbe = p => {
    if (p.kind === 'infiltration' && p.actor === 'oda' && p.target === 'omi_south')
      console.log('織田の浸透', monthLabel(p.month), p.score, p.threshold, p.selected)
  }
  const original = cfg[key]
  for (let m = 1560 * 12 + 5; m <= 1573 * 12 + 12; m++) {
    const date = monthLabel(m)
    if (key) cfg[key] = date === when ? Number(value) : original
    const start = engine.chronicle.length
    engine.stepMonth(m)
    const { regions, factions, campaigns, seat_wins } = engine.state
    const r = regions.omi_south
    const army = Object.values(campaigns).find(c => c.target === 'omi_south' && c.phase === 'besieging')
    const events = engine.chronicle.slice(start).filter(e => ['omi_north', 'omi_south'].includes(e.region_id))
    const log = engine.decisionLog.at(-1).factions
    if (date >= '1568-05' && (events.length || ['1568-06', '1568-07', '1569-09', '1570-06'].includes(date))) {
      console.log(date, r.controller, r.garrison, r.devastation, r.supply_stock, army?.troops_active, army?.siege_months,
        factions.azai.exhaustion, seat_wins?.some(w => w.actor === 'oda' && w.region === 'omi_south'),
        log.filter(d => ['azai', 'rokkaku', 'oda'].includes(d.faction)).map(d => [d.faction, d.reason, d.score].join('/')).join(' '),
        events.map(e => e.kind + '/' + (e.roles.actor ?? e.roles.attacker)).join(' '))
    }
  }
}
```

</details>
