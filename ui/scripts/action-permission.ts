/** #102/#448: 行動の権限判定と、外部の台帳での決済（研究用。エンジンからは読まない）。
 * docs/decisions/2027-01-01_issue-102_action-permission-check.md
 * エンジンの State は読むだけで、結果は返り値の台帳にだけ書く。盤面の量と割合は試験用の値。
 */
import type { State } from '../src/engine/incident/index.ts';

export type Verdict = '可' | '不可' | '不明' | '対象外';
export type Judgement = { verdict: Verdict; reason: string; amount: number | null; range?: [number, number] };
export type Part = 'base' | 'troops' | 'revenue' | 'land';
export const PARTS: Part[] = ['base', 'troops', 'revenue', 'land'];
export type Right = {
  id: string; holder: string; grantor: string; kind: Part; region: string;
  amount: number | null; percent: number | null; reference: number | null; upper: number | null;
  from: number; to: number | null; basis: 'source' | 'inference' | 'model';
  /** 付与したときの地域の支配の代 */
  epoch: number;
  parent: string | null;
};
/** #454 の台帳が返す理由 */
export type LedgerReason = 'assented' | 'refused' | 'unresolved' | 'ambiguous-request' | 'conflicting-replies'
  | 'scope-changed' | 'no-current-request';
export type Consent = {
  reason: LedgerReason; scope: string[]; epoch: number; delegateEpoch: number; expires: number;
};
export type Ledger = {
  controlEpoch: Record<string, number>;
  delegateEpoch: Record<string, number>;
  rights: Right[];
  consents: Record<string, Consent>;
  /** 資源ごとに、移した先と量。残りは今の支配者のもの。 */
  moved: Record<string, Record<string, number>>;
  /** 元の権利（親をたどった先）ごとの支払済みの量 */
  spent: Record<string, number>;
  done: string[];
};
export type Request = {
  id: string; person: string; region: string; to: string;
  action: 'move-with-base' | 'independent-with-base';
  /** 移すものごとに根拠にする権利の ID。複数あれば、どれか1つで足りる。 */
  rights: Partial<Record<Part, string[]>>;
  /** その行動に必要な量（ある場合だけ） */
  need?: Partial<Record<Part, number>>;
};
export type Judged = {
  request: Request; month: number; version: string;
  parts: Record<Part, Judgement>; consent: Judgement; overall: Verdict;
};
export type Outcome = { id: string; status: 'settled' | 'not-defected' | 'blocked' | 'held' | 'already-done';
  moved: Partial<Record<Part, number>>; held: Part[] };

export const emptyLedger = (): Ledger =>
  ({ controlEpoch: {}, delegateEpoch: {}, rights: [], consents: {}, moved: {}, spent: {}, done: [] });

const judgement = (verdict: Verdict, reason: string, amount: number | null = null): Judgement =>
  ({ verdict, reason, amount });

/** すべて要る条件の合成。対象外は数えない。 */
export function every(values: Verdict[]): Verdict {
  const used = values.filter((v) => v !== '対象外');
  if (!used.length) return '対象外';
  return used.includes('不可') ? '不可' : used.includes('不明') ? '不明' : '可';
}
/** 代わりになる権限。どれか1つで足りる。量が違えば小さい方（入力の順によらない）。 */
export function either(values: Judgement[]): Judgement {
  const ok = values.filter((v) => v.verdict === '可');
  if (ok.length) return ok.reduce((a, b) => (b.amount! < a.amount! ? b : a));
  const sorted = [...values].sort((a, b) => (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0));
  return sorted.find((v) => v.verdict === '不明') ?? sorted[0] ?? judgement('不明', 'no-record');
}

export function fromLedgerReason(reason: LedgerReason, needsConsent: boolean, executingOld: boolean): Judgement {
  switch (reason) {
    case 'assented': return judgement('可', reason);
    case 'refused': return judgement('不可', reason);
    case 'unresolved':
    case 'ambiguous-request': return judgement('不明', 'unanswered');
    case 'conflicting-replies': return judgement('不明', 'conflicting-evidence');
    case 'scope-changed': return judgement('不可', reason);
    case 'no-current-request':
      if (!needsConsent) return judgement('対象外', reason);
      return executingOld ? judgement('不可', 'old-request') : judgement('不明', 'no-record');
  }
}

export function judgeConsent(state: State, ledger: Ledger, request: Request, month: number): Judgement {
  if (request.action !== 'independent-with-base') return judgement('対象外', 'no-consent-needed');
  const region = request.region;
  if (!state.regions[region]) return judgement('不可', 'region-gone');
  const c = ledger.consents[region];
  if (!c) return judgement('不明', 'no-record');
  if (c.epoch !== (ledger.controlEpoch[region] ?? 0)) return judgement('不可', 'ruler-changed');
  if (c.delegateEpoch !== (ledger.delegateEpoch[region] ?? 0)) return judgement('不可', 'representative-changed');
  if (!c.scope.includes(region)) return judgement('不可', 'scope-changed');
  if (month > c.expires) return fromLedgerReason('no-current-request', true, true);
  return fromLedgerReason(c.reason, true, false);
}

/** 資源の確定量。地域に今ある量で、土地と拠点は1件。 */
export function total(state: State, region: string, part: Part): number {
  const r = state.regions[region];
  if (part === 'troops') return r.garrison;
  if (part === 'revenue') return r.kokudaka;
  return 1;
}
export const pool = (region: string, part: Part, person: string) =>
  part === 'base' ? `${region}:base:${person}` : `${region}:${part}`;
export const remaining = (state: State, ledger: Ledger, region: string, part: Part, person: string): number =>
  total(state, region, part) - Object.values(ledger.moved[pool(region, part, person)] ?? {}).reduce((a, b) => a + b, 0);

function judgeRight(state: State, ledger: Ledger, request: Request, part: Part, id: string, month: number): Judgement {
  const right = ledger.rights.find((r) => r.id === id);
  if (!right || right.kind !== part) return judgement('不明', 'no-record');
  if (right.holder !== request.person) return judgement('不可', 'not-holder');
  if (right.region !== request.region) return judgement('不可', 'out-of-scope');
  if (right.epoch !== (ledger.controlEpoch[request.region] ?? 0)) return judgement('不可', 'stale-epoch');
  if (month < right.from || (right.to !== null && month > right.to)) return judgement('不可', 'expired');
  const need = request.need?.[part];
  // 拠点と土地は分けられない1件。
  const amount = part === 'base' || part === 'land' ? 1
    : right.amount ?? (right.percent !== null && right.reference !== null
      ? Math.floor(right.percent * right.reference / 100) : null);
  if (need !== undefined && right.upper !== null && right.upper < need) return judgement('不可', 'upper-below-need');
  if (amount === null) {
    return { verdict: '不明', reason: 'unknown-amount', amount: null,
      ...(right.upper !== null ? { range: [0, right.upper] as [number, number] } : {}) };
  }
  if (need !== undefined && amount < need) return judgement('不可', 'insufficient');
  if (amount > total(state, request.region, part)) return judgement('不可', 'exceeds-resource');
  return judgement('可', 'confirmed', amount);
}

function judgePart(state: State, ledger: Ledger, request: Request, part: Part, month: number): Judgement {
  const right = either((request.rights[part] ?? []).map((id) => judgeRight(state, ledger, request, part, id, month)));
  // 拠点があることは State の記録、移してよいことは権利の記録で確かめる。失効などの不可は記録がなくても不可。
  if (part === 'base' && right.verdict !== '不可'
    && !state.regions[request.region]?.resource_bases?.includes(request.person)) {
    return judgement('不明', 'no-base-record');
  }
  return right;
}

/** 判定が頼る対象だけを写した版。無関係な対象の変化では変わらない。 */
export function versionOf(state: State, ledger: Ledger, request: Request): string {
  const r = state.regions[request.region];
  const p = state.persons[request.person];
  const ids = Object.values(request.rights).flat().sort();
  return JSON.stringify([
    r ? [r.controller, r.occupier, r.garrison, r.kokudaka, [...(r.resource_bases ?? [])].sort()] : null,
    p ? [p.alive, p.faction] : null,
    ids.map((id) => ledger.rights.find((x) => x.id === id) ?? null),
    ledger.consents[request.region] ?? null,
    ledger.controlEpoch[request.region] ?? 0,
    ledger.delegateEpoch[request.region] ?? 0,
  ]);
}

export function judge(state: State, ledger: Ledger, request: Request, month: number): Judged {
  const parts = Object.fromEntries(PARTS.map((part) =>
    [part, judgePart(state, ledger, request, part, month)])) as Record<Part, Judgement>;
  const consent = judgeConsent(state, ledger, request, month);
  // 地盤ごと独立は拠点・兵・収益・同意のすべて。地盤ごと移る場合は部分ごとで、全体の値は拠点の値。
  const overall = request.action === 'independent-with-base'
    ? every([parts.base.verdict, parts.troops.verdict, parts.revenue.verdict, consent.verdict])
    : parts.base.verdict;
  return { request, month, version: versionOf(state, ledger, request), parts, consent, overall };
}

/** 実行の直前。版が違えば候補を捨てて判定し直す。 */
export function recheck(state: State, ledger: Ledger, judged: Judged, month: number): Judged {
  return versionOf(state, ledger, judged.request) === judged.version && month === judged.month
    ? judged : judge(state, ledger, judged.request, month);
}

/** 支配の交代（盤面の操作）。代を進め、移した分は新しい支配者の今の量に戻す。 */
export function changeControl(state: State, ledger: Ledger, region: string, controller: string):
  { state: State; ledger: Ledger } {
  const s = structuredClone(state), l = structuredClone(ledger);
  s.regions[region].controller = controller;
  s.regions[region].resource_bases = [];
  l.controlEpoch[region] = (l.controlEpoch[region] ?? 0) + 1;
  for (const key of Object.keys(l.moved)) if (key.startsWith(`${region}:`)) delete l.moved[key];
  return { state: s, ledger: l };
}

const rootOf = (ledger: Ledger, id: string): string => {
  const seen = new Set<string>();
  let right = ledger.rights.find((r) => r.id === id)!;
  while (right.parent !== null) {
    if (seen.has(right.id)) throw Error('cyclic right');
    seen.add(right.id);
    const parent = ledger.rights.find((r) => r.id === right.parent);
    if (!parent) throw Error('missing parent right');
    right = parent;
  }
  return right.id;
};

/** 元の権利の量（親子の支払いの上限）。元の権利が使えなければ 0。 */
function rootCap(state: State, ledger: Ledger, j: Judged, part: Part, id: string): number {
  const root = ledger.rights.find((r) => r.id === rootOf(ledger, id))!;
  const v = judgeRight(state, ledger, { ...j.request, person: root.holder, need: undefined }, part, root.id, j.month);
  return v.verdict === '可' ? v.amount! : 0;
}

/** 支払いに使う権利。代わりの権利があれば、まだ払える方を選ぶ。 */
function usedRight(state: State, ledger: Ledger, j: Judged, part: Part): string {
  const usable = [...j.request.rights[part]!].sort().filter((id) => {
    const v = judgeRight(state, ledger, j.request, part, id, j.month);
    return v.verdict === '可' && v.amount === j.parts[part].amount;
  });
  return usable.find((id) => (ledger.spent[rootOf(ledger, id)] ?? 0) + j.parts[part].amount!
    <= rootCap(state, ledger, j, part, id)) ?? usable[0];
}

/**
 * 同じ月の請求を一括で決済する。before は決済前の盤面、after は離反を解決した後の盤面。
 * 本人が移り先へ移っていなければ何も移さない。同じ資源（親子の権利を含む）の合計が確定量を
 * 超えたら、その資源への請求をすべて保留する。渡した台帳は書き換えず、全部成功した場合だけ新しい台帳を返す。
 */
export function settle(before: State, after: State, ledger: Ledger, candidates: Judged[],
  month: number, failAt?: number): { ledger: Ledger; outcomes: Outcome[] } {
  const outcomes = new Map<string, Outcome>();
  type Claim = { j: Judged; part: Part; amount: number; right: string };
  let claims: Claim[] = [];
  // 実行の直前にもう一度確かめる。版が違う候補は判定し直したものに置き換える。
  const judged = candidates.map((j) => recheck(before, ledger, j, month));
  const ids = judged.map((j) => j.request.id);
  if (new Set(ids).size !== ids.length) throw Error('duplicate request');
  for (const j of judged) {
    const { request } = j;
    const outcome: Outcome = { id: request.id, status: 'settled', moved: {}, held: [] };
    outcomes.set(request.id, outcome);
    if (ledger.done.includes(request.id)) { outcome.status = 'already-done'; continue; }
    if (after.persons[request.person].faction !== request.to) { outcome.status = 'not-defected'; continue; }
    if (request.action === 'independent-with-base' && j.overall !== '可') { outcome.status = 'blocked'; continue; }
    for (const part of PARTS) {
      if (j.parts[part].verdict !== '可') continue;
      claims.push({ j, part, amount: j.parts[part].amount!, right: usedRight(before, ledger, j, part) });
    }
  }
  // 超過の判定は、保留を外す前の全請求で行う（順番に依存させない）。
  const byPool = new Map<string, number>(), byRight = new Map<string, number>(), byRoot = new Map<string, number>();
  const keyOf = (c: Claim) => pool(c.j.request.region, c.part, c.j.request.person);
  for (const c of claims) {
    byPool.set(keyOf(c), (byPool.get(keyOf(c)) ?? 0) + c.amount);
    byRight.set(c.right, (byRight.get(c.right) ?? 0) + 1);
    const root = rootOf(ledger, c.right);
    byRoot.set(root, (byRoot.get(root) ?? 0) + c.amount);
  }
  const over = (c: Claim) => {
    const root = rootOf(ledger, c.right);
    return byPool.get(keyOf(c))! > remaining(before, ledger, c.j.request.region, c.part, c.j.request.person)
      || byRight.get(c.right)! > 1
      || (ledger.spent[root] ?? 0) + byRoot.get(root)! > rootCap(before, ledger, c.j, c.part, c.right);
  };
  const held = claims.filter(over);
  for (const c of held) outcomes.get(c.j.request.id)!.held.push(c.part);
  for (const o of outcomes.values()) if (o.held.length) o.status = 'held';
  // 地盤ごと独立は全部そろわなければ何も移さない。
  const aborted = new Set(judged.filter((j) => j.request.action === 'independent-with-base'
    && outcomes.get(j.request.id)!.held.length).map((j) => j.request.id));
  claims = claims.filter((c) => !held.includes(c) && !aborted.has(c.j.request.id));
  const next = structuredClone(ledger);
  claims.forEach((c, i) => {
    if (i === failAt) throw Error('injected failure');
    const account = next.moved[keyOf(c)] ??= {};
    account[c.j.request.to] = (account[c.j.request.to] ?? 0) + c.amount;
    const root = rootOf(ledger, c.right);
    next.spent[root] = (next.spent[root] ?? 0) + c.amount;
    outcomes.get(c.j.request.id)!.moved[c.part] = c.amount;
  });
  for (const o of outcomes.values()) if (Object.keys(o.moved).length) next.done.push(o.id);
  return { ledger: next, outcomes: ids.map((id) => outcomes.get(id)!) };
}
