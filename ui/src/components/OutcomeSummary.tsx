/** 手入れで変わったことの要約と、出来事の違いの一覧。手入れの後と結末でだけ要るので、動的に読む。 */
import { foldMonthShifts, isSameOutcome, summarizeOutcome, type OutcomeState } from '../adapter/outcomeView.ts';
import type { Intervention, State } from '../engine/incident/index.ts';
import type { ChronicleDiff } from '../engine/integration/compare.ts';
import { incidentTitle, monthLabel } from '../engine/integration/text.ts';

const SHOWN = 3;

function Group({ title, lines }: { title: string; lines: string[] }) {
  if (!lines.length) return null;
  const items = (list: string[]) => <ul>{list.map((l) => <li key={l}>{l}</li>)}</ul>;
  return (
    <section aria-label={title}>
      <h5>{title}</h5>
      {items(lines.slice(0, SHOWN))}
      {lines.length > SHOWN && (
        <details>
          <summary>ほか {lines.length - SHOWN} 件</summary>
          {items(lines.slice(SHOWN))}
        </details>
      )}
    </section>
  );
}

export default function OutcomeSummary({ base, now, interventions, diff, baseNames, nowNames }: {
  /** 同じ月の盤面。 */
  base: OutcomeState; now: OutcomeState; interventions: readonly Intervention[];
  /** その月までの出来事の差。 */
  diff: ChronicleDiff;
  /** 出来事の題名に使う名前。 */
  baseNames: State; nowNames: State;
}) {
  const summary = summarizeOutcome(base, now, interventions);
  const folded = foldMonthShifts(diff);
  const events = [
    ...folded.changed.map((c) => ({ key: `c${c.after.incident_id}`, text: `結果が変わった: ${monthLabel(c.after.month_index)} ${incidentTitle(c.after, nowNames)}` })),
    ...folded.added.map((i) => ({ key: `a${i.incident_id}`, text: `起きるようになった: ${monthLabel(i.month_index)} ${incidentTitle(i, nowNames)}` })),
    ...folded.removed.map((i) => ({ key: `r${i.incident_id}`, text: `起きなくなった: ${monthLabel(i.month_index)} ${incidentTitle(i, baseNames)}` })),
  ];
  return (
    <div className="iv-outcome">
      {isSameOutcome(summary) && <p className="note">当主・家・支配・人物の生死は、手を入れない場合と同じです</p>}
      <Group title="当主と家" lines={summary.houses} />
      <Group title="支配" lines={summary.lands} />
      <Group title="人物の生死" lines={summary.people} />
      {(events.length > 0 || folded.shifted > 0) && (
        <details>
          <summary>出来事の違い {events.length} 件</summary>
          <ul>{events.map((e) => <li key={e.key}>{e.text}</li>)}</ul>
          {folded.shifted > 0 && <p className="note">ほかに、時期がずれただけの出来事が {folded.shifted} 件あります</p>}
        </details>
      )}
    </div>
  );
}
