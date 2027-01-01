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
/** 同意は要請ごと。主体・行動・移り先が違う要請には使えない。 */
export type Consent = {
  person: string; action: Request['action']; to: string;
  reason: LedgerReason; scope: string[]; epoch: number; delegateEpoch: number; expires: number;
};
export type Ledger = {
  controlEpoch: Record<string, number>;
  delegateEpoch: Record<string, number>;
  rights: Right[];
  /** 要請の ID ごと */
  consents: Record<string, Consent>;
  /** 資源ごとに、移した先と量。残りは今の支配者のもの。 */
  moved: Record<string, Record<string, number>>;
  /** 権利ごとの支払済みの量（親をたどった先にも数える） */
  spent: Record<string, number>;
  /** 移籍（人物と月）ごとに採った要請の ID */
  adopted: Record<string, string>;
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
/** 離反が成立した出来事。request は採った要請の ID（1回の移籍で決済するのは1件だけ）。
 * エンジンの defection_succeeded は要請を持たないので、呼ぶ側が与える。 */
export type Moved = { request: string; person: string; from: string; to: string; month: number };
export type Judged = {
  request: Request; month: number; version: string;
  parts: Record<Part, Judgement>; consent: Judgement; overall: Verdict;
};
export type Outcome = { id: string;
  status: 'settled' | 'not-defected' | 'not-adopted' | 'stale' | 'blocked' | 'held' | 'already-done';
  moved: Partial<Record<Part, number>>; held: Part[] };

export const emptyLedger = (): Ledger =>
  ({ controlEpoch: {}, delegateEpoch: {}, rights: [], consents: {}, moved: {}, spent: {}, adopted: {}, done: [] });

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
  const c = ledger.consents[request.id];
  if (!c) return judgement('不明', 'no-record');
  if (c.person !== request.person || c.action !== request.action || c.to !== request.to) {
    return judgement('不可', 'consent-mismatch');
  }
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

const count = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
const optional = (n: number | null) => n === null || count(n);
const wellFormed = (r: Right) => optional(r.amount) && optional(r.upper) && optional(r.reference)
  && (r.percent === null || (count(r.percent) && r.percent <= 100))
  && Number.isSafeInteger(r.from) && (r.to === null || (Number.isSafeInteger(r.to) && r.to >= r.from)) && count(r.epoch);

/** 権利とその親をたどった列。親がないか循環していれば null。 */
function chainOf(ledger: Ledger, right: Right): Right[] | null {
  const chain = [right];
  while (chain[chain.length - 1].parent !== null) {
    const parent = ledger.rights.find((r) => r.id === chain[chain.length - 1].parent);
    if (!parent || chain.includes(parent)) return null;
    chain.push(parent);
  }
  return chain;
}

/** 権利1件の有効性と量。親との関係は見ない。 */
function checkRight(ledger: Ledger, region: string, part: Part, right: Right, month: number): Judgement {
  if (!wellFormed(right)) return judgement('不可', 'invalid-record');
  if (right.kind !== part) return judgement('不明', 'no-record');
  if (right.region !== region) return judgement('不可', 'out-of-scope');
  if (right.epoch !== (ledger.controlEpoch[region] ?? 0)) return judgement('不可', 'stale-epoch');
  if (month < right.from || (right.to !== null && month > right.to)) return judgement('不可', 'expired');
  // 拠点と土地は分けられない1件。
  if (part === 'base' || part === 'land') return judgement('可', 'confirmed', 1);
  const share = right.percent !== null && right.reference !== null
    ? Math.floor(right.percent * right.reference / 100) : null;
  const amount = right.amount ?? share;
  if ((right.amount !== null && share !== null && right.amount !== share)
    || (amount !== null && right.upper !== null && amount > right.upper)) {
    return judgement('不明', 'contradictory-record');
  }
  if (amount === null) {
    return { verdict: '不明', reason: 'unknown-amount', amount: null,
      ...(right.upper !== null ? { range: [0, right.upper] as [number, number] } : {}) };
  }
  return judgement('可', 'confirmed', amount);
}

function judgeRight(state: State, ledger: Ledger, request: Request, part: Part, id: string, month: number): Judgement {
  const right = ledger.rights.find((r) => r.id === id);
  if (!right) return judgement('不明', 'no-record');
  if (right.holder !== request.person) return judgement('不可', 'not-holder');
  const need = request.need?.[part];
  if (need !== undefined && !count(need)) return judgement('不可', 'invalid-record');
  const own = checkRight(ledger, request.region, part, right, month);
  if (need !== undefined && right.upper !== null && count(right.upper) && right.upper < need && own.verdict !== '不可') {
    return judgement('不可', 'upper-below-need');
  }
  if (own.verdict !== '可') return own;
  // 委任の経路全体が有効で、各段が親の量を超えず、親の保有者が与えたものであること。
  const chain = chainOf(ledger, right);
  if (!chain) return judgement('不可', 'broken-chain');
  for (let i = 1; i < chain.length; i++) {
    const parent = chain[i];
    const v = checkRight(ledger, request.region, part, parent, month);
    if (v.verdict !== '可') return v;
    if (parent.kind !== part) return judgement('不可', 'broken-chain');
    if (chain[i - 1].grantor !== parent.holder) return judgement('不可', 'not-granted');
    const child = checkRight(ledger, request.region, part, chain[i - 1], month).amount!;
    if (child > v.amount!) return judgement('不可', 'exceeds-parent');
  }
  const amount = own.amount!;
  if (need !== undefined && amount < need) return judgement('不可', 'insufficient');
  if (amount > total(state, request.region, part)) return judgement('不可', 'exceeds-resource');
  return own;
}

function judgePart(state: State, ledger: Ledger, request: Request, part: Part, month: number): Judgement {
  const p = state.persons[request.person];
  if (!p?.alive) return judgement('不可', 'person-unavailable');
  // すでに移り先にいる人は、移籍にならない。
  if (p.faction === request.to) return judgement('不可', 'already-member');
  const right = either((request.rights[part] ?? []).map((id) => judgeRight(state, ledger, request, part, id, month)));
  // 拠点があることは State の記録、移してよいことは権利の記録で確かめる。失効などの不可は記録がなくても不可。
  if (part === 'base' && right.verdict !== '不可'
    && !state.regions[request.region]?.resource_bases?.includes(request.person)) {
    return judgement('不明', 'no-base-record');
  }
  return right;
}

/** 権限が頼る地域の状態。離反そのものが変える本人の所属と拠点の記録は含めない。 */
const authorityOf = (state: State, region: string): string => {
  const r = state.regions[region];
  return JSON.stringify(r ? [r.controller, r.occupier, r.garrison, r.kokudaka] : null);
};

/** 判定が頼る対象だけを写した版。無関係な対象の変化では変わらない。 */
export function versionOf(state: State, ledger: Ledger, request: Request): string {
  const r = state.regions[request.region];
  const p = state.persons[request.person];
  const rights = Object.values(request.rights).flat().sort().map((id) => {
    const right = ledger.rights.find((x) => x.id === id);
    return right ? chainOf(ledger, right) ?? [right] : null;
  });
  return JSON.stringify([
    authorityOf(state, request.region),
    [...(r?.resource_bases ?? [])].sort(),
    p ? [p.alive, p.faction] : null,
    rights,
    ledger.consents[request.id] ?? null,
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

/** 支払いが通る権利の列（本人の権利から元の権利まで）。判定で可になったものにだけ使う。 */
const pathOf = (ledger: Ledger, id: string): string[] =>
  chainOf(ledger, ledger.rights.find((r) => r.id === id)!)!.map((r) => r.id);

/** 権利1件が払える上限。判定で経路全体を確かめた後に使う。 */
const capOf = (ledger: Ledger, j: Judged, part: Part, id: string): number =>
  checkRight(ledger, j.request.region, part, ledger.rights.find((r) => r.id === id)!, j.month).amount!;

/** 支払いに使う権利。代わりの権利があれば、まだ払える方を選ぶ。 */
function usedRight(state: State, ledger: Ledger, j: Judged, part: Part): string {
  const amount = j.parts[part].amount!;
  const usable = [...j.request.rights[part]!].sort().filter((id) => {
    const v = judgeRight(state, ledger, j.request, part, id, j.month);
    return v.verdict === '可' && v.amount === amount;
  });
  return usable.find((id) => pathOf(ledger, id)
    .every((node) => (ledger.spent[node] ?? 0) + amount <= capOf(ledger, j, part, node))) ?? usable[0];
}

/**
 * 同じ月の請求を一括で決済する。before は決済前の盤面、after は離反を解決した後の盤面、events は成立した移籍。
 * 生きている本人が、この月に別の所属から移り先へ移った出来事がなければ何も移さない。
 * 移るのは出来事が採った要請だけ。同じ人の同じ月の移籍で採った要請が食い違えば保留する。
 * 判定の後に地域の権限が変わった請求も移さない。同じ資源（親子の権利を含む）の合計が確定量を
 * 超えたら、その資源への請求をすべて保留する。渡した台帳は書き換えず、全部成功した場合だけ新しい台帳を返す。
 */
export function settle(before: State, after: State, ledger: Ledger, candidates: Judged[],
  events: Moved[], month: number, failAt?: number): { ledger: Ledger; outcomes: Outcome[] } {
  const outcomes = new Map<string, Outcome>();
  type Claim = { j: Judged; part: Part; amount: number; right: string };
  let claims: Claim[] = [];
  const adopted: [string, string][] = [];
  // 実行の直前にもう一度確かめる。版が違う候補は判定し直したものに置き換える。
  const judged = candidates.map((j) => recheck(before, ledger, j, month));
  const ids = judged.map((j) => j.request.id);
  if (new Set(ids).size !== ids.length) throw Error('duplicate request');
  for (const j of judged) {
    const { request } = j;
    const outcome: Outcome = { id: request.id, status: 'settled', moved: {}, held: [] };
    outcomes.set(request.id, outcome);
    if (ledger.done.includes(request.id)) { outcome.status = 'already-done'; continue; }
    const from = before.persons[request.person]?.faction;
    const person = after.persons[request.person];
    const moves = events.filter((e) => e.person === request.person && e.month === month);
    const happened = moves.filter((e) => e.from === from && e.to === request.to);
    if (!happened.length || from === request.to || !person?.alive || person.faction !== request.to) {
      outcome.status = 'not-defected'; continue;
    }
    if (!happened.some((e) => e.request === request.id)) { outcome.status = 'not-adopted'; continue; }
    const move = JSON.stringify([request.person, month]);
    if (new Set(moves.map((e) => e.request)).size > 1 || (ledger.adopted[move] ?? request.id) !== request.id) {
      outcome.status = 'held'; continue;
    }
    adopted.push([move, request.id]);
    if (authorityOf(after, request.region) !== authorityOf(before, request.region)) { outcome.status = 'stale'; continue; }
    if (request.action === 'independent-with-base' && j.overall !== '可') { outcome.status = 'blocked'; continue; }
    for (const part of PARTS) {
      if (j.parts[part].verdict !== '可') continue;
      claims.push({ j, part, amount: j.parts[part].amount!, right: usedRight(before, ledger, j, part) });
    }
  }
  // 超過の判定は、保留を外す前の全請求で行う（順番に依存させない）。
  const byPool = new Map<string, number>(), byRight = new Map<string, number>(), byNode = new Map<string, number>();
  const keyOf = (c: Claim) => pool(c.j.request.region, c.part, c.j.request.person);
  for (const c of claims) {
    byPool.set(keyOf(c), (byPool.get(keyOf(c)) ?? 0) + c.amount);
    byRight.set(c.right, (byRight.get(c.right) ?? 0) + 1);
    for (const node of pathOf(ledger, c.right)) byNode.set(node, (byNode.get(node) ?? 0) + c.amount);
  }
  const over = (c: Claim) =>
    byPool.get(keyOf(c))! > remaining(before, ledger, c.j.request.region, c.part, c.j.request.person)
    || byRight.get(c.right)! > 1
    || pathOf(ledger, c.right).some((node) =>
      (ledger.spent[node] ?? 0) + byNode.get(node)! > capOf(ledger, c.j, c.part, node));
  const held = claims.filter(over);
  for (const c of held) outcomes.get(c.j.request.id)!.held.push(c.part);
  for (const o of outcomes.values()) if (o.held.length) o.status = 'held';
  // 地盤ごと独立は全部そろわなければ何も移さない。
  const aborted = new Set(judged.filter((j) => j.request.action === 'independent-with-base'
    && outcomes.get(j.request.id)!.held.length).map((j) => j.request.id));
  claims = claims.filter((c) => !held.includes(c) && !aborted.has(c.j.request.id));
  const next = structuredClone(ledger);
  for (const [move, id] of adopted) next.adopted[move] = id;
  claims.forEach((c, i) => {
    if (i === failAt) throw Error('injected failure');
    const account = next.moved[keyOf(c)] ??= {};
    account[c.j.request.to] = (account[c.j.request.to] ?? 0) + c.amount;
    for (const node of pathOf(ledger, c.right)) next.spent[node] = (next.spent[node] ?? 0) + c.amount;
    outcomes.get(c.j.request.id)!.moved[c.part] = c.amount;
  });
  for (const o of outcomes.values()) if (Object.keys(o.moved).length) next.done.push(o.id);
  return { ledger: next, outcomes: ids.map((id) => outcomes.get(id)!) };
}
