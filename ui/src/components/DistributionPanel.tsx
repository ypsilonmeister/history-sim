import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { WorldDef } from '../data/worldDef';
import { MAX_SAMPLES, validPlan, type Job, type Plan, type Summary, type Update } from '../distribution/model';
import { factionLabel, personLabel, regionLabel } from '../engine/integration/text';
import { activeMechanismLabels } from '../state/mechanismSwitches';
import type { IncidentSettings } from '../state/specimens';
import '../styles/distribution.css';

const frequency = (n: number, total: number) => `${n} / ${total}（${Math.round(100 * n / total)}%）`;

function Frequency({ n, total, edited = false }: { n: number; total: number; edited?: boolean }) {
  return <div className="dist-freq">
    <span>{frequency(n, total)}</span>
    <span aria-hidden="true" className="dist-track"><i className={edited ? 'edited' : undefined} style={{ width: `${100 * n / total}%` }} /></span>
  </div>;
}

function Findings({ result: r, def, plan, paired }: { result: Summary; def: WorldDef; plan: Plan; paired: boolean }) {
  const base = new Map(r.baseline.control), edited = new Map(r.edited.control);
  const owners = [...new Set([...base.keys(), ...edited.keys()])].sort((a, b) =>
    (edited.get(b) ?? 0) - (edited.get(a) ?? 0) || String(a).localeCompare(String(b), 'ja'));
  const end = plan.first + (plan.count - 1);
  const row = (label: string, b: ReactNode, e: ReactNode) => (
    <tr key={label}><th scope="row">{label}</th><td>{b}</td>{paired && <td>{e}</td>}</tr>
  );
  return <section className="dist-findings" aria-label="集計結果">
    <h3>期末の集計結果</h3>
    <p>シード {plan.first}{end !== plan.first && `〜${end}`} ・ 振幅 {plan.amplitude} ・ 有効 {r.valid} / {r.attempted} 件</p>
    {r.valid > 0 && <>
      <div className="iv-table"><table>
        <thead><tr><th scope="col">期末の観測</th><th scope="col">無介入</th>{paired && <th scope="col">手入れあり</th>}</tr></thead>
        <tbody>
          {row(`${personLabel(def.world, plan.person)}が生存`, <Frequency n={r.baseline.alive} total={r.valid} />, <Frequency n={r.edited.alive} total={r.valid} edited />)}
          {row('勢力図の種類', `${r.baseline.maps}通り`, `${r.edited.maps}通り`)}
        </tbody>
      </table></div>
      <div className="iv-table"><table>
        <caption>{regionLabel(plan.region)}を支配した勢力</caption>
        <thead><tr><th scope="col">勢力</th><th scope="col">無介入</th>{paired && <th scope="col">手入れあり</th>}</tr></thead>
        <tbody>{owners.map(id => <tr key={JSON.stringify(id)}>
          <th scope="row">{factionLabel(id, def.world)}</th>
          <td><Frequency n={base.get(id) ?? 0} total={r.valid} /></td>{paired && <td><Frequency n={edited.get(id) ?? 0} total={r.valid} edited /></td>}
        </tr>)}</tbody>
      </table></div>
      {paired && <p>同じシードで手入れの有無を比べると、期末の支配地域が1か所以上変わったのは {r.differentMaps} / {r.valid} 件です。</p>}
      <p className="note">割合の分母は有効なシード数です。{r.valid === 1 ? '1件だけでは、結末のばらつきは分かりません。' : `1件の違いで約${Number((100 / r.valid).toFixed(1))}ポイント動きます。`}この範囲の頻度であって、史実の発生確率ではありません。</p>
    </>}
    {r.errors.length > 0 && <details open><summary>集計から除外: {r.errors.length} 件</summary>
      <p>期末まで実行できなかったシードは両条件の分母から除きました。</p>
      <ul>{r.errors.map(e => <li key={e.seed}>シード {e.seed}（{e.side}）: {e.detail}</li>)}</ul>
    </details>}
  </section>;
}

/** 個々の標本を選ぶ比較とは独立。地図の時刻・設定は変更しない。 */
export function DistributionPanel({ def, settings }: { def: WorldDef; settings: IncidentSettings }) {
  const people = Object.keys(def.world.persons), regions = Object.keys(def.world.regions);
  const [region, setRegion] = useState(regions.includes('mino') ? 'mino' : regions[0]);
  const [person, setPerson] = useState(people.includes('oda-nobunaga') ? 'oda-nobunaga' : people[0]);
  const [first, setFirst] = useState(String(settings.worldSeed));
  const [amp, setAmp] = useState(String(settings.amplitude)), [size, setSize] = useState('5');
  const [progress, setProgress] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [result, setResult] = useState<{ plan: Plan; r: Summary } | null>(null);
  const active = useRef<Worker | null>(null);
  useEffect(() => () => { active.current?.terminate(); active.current = null; }, []);
  const busy = progress !== null, paired = settings.interventions.length > 0;
  const mechanisms = activeMechanismLabels(settings);
  const number = (s: string) => s.trim() === '' ? NaN : Number(s);
  const amplitude = number(amp), count = amplitude === 0 ? 1 : number(size);
  const plan: Plan = { first: number(first), count, amplitude, person, region };
  const reset = () => { setResult(null); setNote(''); };
  const stop = () => { active.current?.terminate(); active.current = null; setProgress(null); };
  const start = () => {
    if (busy || !validPlan(plan) || !person || !region) return;
    reset();
    try {
      const worker = new Worker(new URL('../distribution/distribution.worker.ts', import.meta.url), { type: 'module' });
      active.current = worker;
      setProgress(0);
      worker.onmessage = ({ data }: MessageEvent<Update>) => {
        if (active.current !== worker) return;
        if (data.kind === 'progress') setProgress(data.attempted);
        else {
          stop();
          if (data.kind === 'done') setResult({ plan, r: data.result });
          else setNote(`実行できませんでした: ${data.detail}`);
        }
      };
      worker.onerror = () => { if (active.current === worker) { stop(); setNote('計算用のプログラムを実行できませんでした。再読み込みしてからお試しください。'); } };
      const job: Job = { world: def.world, plan, settings: { interventions: settings.interventions, configOverrides: settings.configOverrides } };
      worker.postMessage(job);
    } catch (e) { stop(); setNote(`計算を開始できませんでした: ${e instanceof Error ? e.message : String(e)}`); }
  };
  return <section className="dist-panel" aria-label="複数の世界線を試す">
    <h2>シードを変えると、結末は変わる？</h2>
    <p>「{def.label}」を期間末まで繰り返し、人物の生死と勢力図を数えます。地図上の世界線は変わりません。</p>
    <p className="dist-condition">{paired ? `今の手入れ ${settings.interventions.length} 件と無介入を同じシードで比較` : '今の世界に手入れはありません。無介入だけを集計します。'}</p>
    {mechanisms.length > 0 && <p>共通の実験機構: {mechanisms.join('、')}</p>}
    <form onSubmit={e => { e.preventDefault(); start(); }} onChange={reset}>
      <fieldset disabled={busy} className="dist-fields">
        <legend>試す条件</legend>
        <label>開始シード<input type="number" min="0" step="1" required value={first} onChange={e => setFirst(e.target.value)} /></label>
        <label>振幅<input type="number" min="0" max="500" step="1" required value={amp} onChange={e => setAmp(e.target.value)} /></label>
        <label>シード数<input type="number" min="1" max={MAX_SAMPLES} step="1" required disabled={amplitude === 0}
          value={amplitude === 0 ? '1' : size} onChange={e => setSize(e.target.value)} /></label>
        <label>観測する人物<select value={person} onChange={e => setPerson(e.target.value)}>
          {people.map(id => <option key={id} value={id}>{personLabel(def.world, id)}</option>)}</select></label>
        <label>観測する地域<select value={region} onChange={e => setRegion(e.target.value)}>
          {regions.map(id => <option key={id} value={id}>{regionLabel(id)}</option>)}</select></label>
      </fieldset>
      <p>{amplitude === 0 ? '振幅0では全シードが同じ結末になるため、1件だけ試します。分布を見るには振幅を上げてください。' :
        validPlan(plan) ? `シード ${plan.first}〜${plan.first + (count - 1)}、計 ${count * (paired ? 2 : 1)} 回の計算です。` : '有効な開始シード・振幅（0〜500）・件数（1〜20）を入力してください。'}</p>
      <div className="row"><button className="gold" type="submit" disabled={busy || !validPlan(plan) || !region || !person}>集計を始める</button>
        {busy && <button type="button" onClick={() => { stop(); setNote('中止しました。途中の結果は集計していません。'); }}>中止する</button>}</div>
    </form>
    {busy && <progress aria-label="試したシード数" value={progress!} max={count} />}
    <p role="status">{busy ? `計算中: ${progress} / ${count} シード` : result ? '集計が終わりました。' : note}</p>
    {result && <Findings result={result.r} def={def} plan={result.plan} paired={paired} />}
  </section>;
}
