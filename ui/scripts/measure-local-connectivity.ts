/** #421: structural isolation is not a statement about legal passage or physical geography.
 * Usage: cd ui && node scripts/run-ts.mjs scripts/measure-local-connectivity.ts
 */
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, IncidentEngine, canonicalStateHash, monthIndex, RULE_VERSION, validateInvariants, type State } from '../src/engine/incident/index.ts';
import { isClosedVacancy } from '../src/engine/incident/terrain.ts';
import { monthLabel } from '../src/engine/integration/text.ts';

const ids = (values: string[]) => [...values].sort();
function inspect(s: State, cfg: IncidentConfig) {
  const closed = new Set(Object.entries(s.regions).filter(([, r]) => isClosedVacancy(cfg, r)).map(([id]) => id));
  const disconnected = new Set<string>();
  const onlyClosed = new Set<string>();
  const unconnected = new Set<string>();
  for (const [id, r] of Object.entries(s.regions)) {
    if (!r.controller) continue;
    if (r.neighbors.length === 0) {
      disconnected.add(id); unconnected.add(id);
    } else if (r.neighbors.every(n => closed.has(n))) {
      disconnected.add(id); onlyClosed.add(id);
    }
  }
  const strandedFactions = Object.entries(s.factions).filter(([, f]) => f.exists)
    .map(([id, f]) => ({ id, stub: f.stub != null, held: Object.keys(s.regions).filter(r => s.regions[r].controller === id) }))
    .filter(f => f.held.length > 0 && f.held.every(r => disconnected.has(r)))
    .map(f => ({ ...f, held: ids(f.held) })).sort((a,b)=>a.id.localeCompare(b.id));
  return { closed: ids([...closed]), onlyClosed: ids([...onlyClosed]), unconnected: ids([...unconnected]), strandedFactions };
}
function run(c: number, amplitude: number, seed: number) {
  const w = structuredClone(worlds().national_1560.world);
  const cfg = new IncidentConfig({ PROVISIONAL_VACANCY_CLOSED: c });
  const engine = new IncidentEngine(w, { config: cfg, amplitude, worldSeed: seed });
  const start = Array.isArray(w.period.start) ? monthIndex(w.period.start[0], w.period.start[1]) : w.period.start;
  const end = Array.isArray(w.period.end) ? monthIndex(w.period.end[0], w.period.end[1]) : w.period.end;
  const initial = inspect(engine.state,cfg);
  const onlyClosedMonths: Record<string, number> = {}, noEdgeMonths: Record<string,number> = {};
  const strandedMonths: Record<string, { first: string; last: string; count: number }> = {};
  const amagoStatus: { month: string; exists: boolean; head: string|null; held: string[] }[] = [];
  const kazusaStatus: { month: string; controller: string|null }[] = [];
  let lastAmago = '', lastKazusa: string|null|undefined;
  for (let m=start; m<=end; m++) {
    engine.stepMonth(m); validateInvariants(engine.state);
    const state=engine.state, view=inspect(state,cfg), month=monthLabel(m);
    for(const r of view.onlyClosed) onlyClosedMonths[r]=(onlyClosedMonths[r]??0)+1;
    for(const r of view.unconnected) noEdgeMonths[r]=(noEdgeMonths[r]??0)+1;
    for(const f of view.strandedFactions) {
      const old=strandedMonths[f.id]??{first:month,last:month,count:0};
      strandedMonths[f.id]={...old,last:month,count:old.count+1};
    }
    const f=state.factions.amago, held=ids(Object.keys(state.regions).filter(id=>state.regions[id].controller==='amago'));
    const status={exists:f.exists,head:f.head,held}, key=JSON.stringify(status);
    if(key!==lastAmago){amagoStatus.push({month,...status});lastAmago=key;}
    const controller=state.regions.kazusa.controller;
    if(controller!==lastKazusa){kazusaStatus.push({month,controller});lastKazusa=controller;}
  }
  return {c,amplitude,seed,months:end-start+1,initial,final:inspect(engine.state,cfg),onlyClosedMonths,noEdgeMonths,strandedMonths,amagoStatus,kazusaStatus,hash:canonicalStateHash(engine.state)};
}
export function main(args: string[]) {
  const conditions = args.includes('--full') ? [[0,0],[20,0],[20,7],[20,19]] : [[0,0]];
  const results=conditions.flatMap(([amp,seed])=>[1,0].map(c=>run(c,amp,seed)));
  console.log(JSON.stringify({version:RULE_VERSION,results},null,2));
}
