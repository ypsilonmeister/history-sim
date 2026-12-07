/** 状態の参照ヘルパ、正規化ハッシュ、不変条件の検査（§11-2, §11-7）。 */
import { compareStr, compareTuple, pyJson, req, safeInt, sha256Strict, sortedKeys } from './pycompat.ts';
import type { Campaign, State } from './types.ts';

export const ACTIVE_PHASES: readonly string[] = ['marching', 'occupying', 'retreating'];
export const TERMINAL_PHASES: readonly string[] = ['completed', 'retreated', 'aborted'];
export const FRIENDLY_KINDS: readonly string[] = ['alliance', 'subordinate', 'truce'];

const DISPLAY_KEYS: readonly string[] = ['name', 'tuning_note', 'provisional_note', 'comment'];

export class InvariantViolationError extends Error {
  override name = 'InvariantViolationError';
}

/** [campaign_id, campaign] を ID 順で返す（呼び出し時点の一覧。要素は生きた参照）。 */
export function activeCampaigns(state: State): [string, Campaign][] {
  return sortedKeys(state.campaigns)
    .map((cid): [string, Campaign] => [cid, state.campaigns[cid]])
    .filter(([, c]) => ACTIVE_PHASES.includes(req(c, 'phase')));
}

export function factionTotalTroops(state: State, fid: string): number {
  let total = 0;
  for (const r of Object.values(state.regions)) {
    if (r.controller === fid) total = safeInt(total + safeInt(r.garrison + r.mobilizable_troops));
  }
  for (const [, c] of activeCampaigns(state)) {
    if (c.attacker === fid) total = safeInt(total + c.troops_active);
  }
  return total;
}

export function isFriendly(state: State, a: string, b: string): boolean {
  return req(state, 'relations').some((rel) => {
    if (!FRIENDLY_KINDS.includes(req(rel, 'kind'))) return false;
    const between = req(rel, 'between');
    return between.includes(a) && between.includes(b) && between.every((x) => x === a || x === b);
  });
}

/** 指揮を取れる成人の生存者を (leadership, valor, intellect) の高い順で返す。 */
export function freeCommanders(state: State, fid: string): string[] {
  return Object.entries(state.persons)
    .filter(([, p]) => req(p, 'alive') && p.faction === fid && p.active_campaign_id === null && !p.minor)
    .map(([pid, p]) => {
      const s = req(p, 'stats');
      return [-req(s, 'leadership'), -req(s, 'valor'), -req(s, 'intellect'), pid] as const;
    })
    .sort(compareTuple)
    .map((key) => key[3]);
}

function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).filter(([k]) => !DISPLAY_KEYS.includes(k)).map(([k, v]) => [k, strip(v)]),
    );
  }
  return value;
}

const sortByJson = <T>(items: T[], ensureAscii: boolean): T[] => items
  .map((item): [string, T] => [pyJson(item, { ensureAscii }), item])
  .sort((a, b) => compareStr(a[0], b[0]))
  .map(([, item]) => item);

export function canonicalStateHash(state: object): string {
  const data = strip(state) as Partial<State>;
  data.relations = sortByJson(
    (data.relations ?? []).map((rel) => ({ ...rel, between: [...req(rel, 'between')].sort(compareStr) })),
    true,
  );
  for (const region of Object.values(data.regions ?? {})) {
    region.neighbors = [...req(region, 'neighbors')].sort(compareStr);
  }
  const lin = data.lineage;
  if (lin !== null && typeof lin === 'object' && !Array.isArray(lin)) {
    if (lin.unions !== undefined) {
      lin.unions = sortByJson(lin.unions.map((u) => {
        const [a, b] = [req(u, 'a'), req(u, 'b')];
        return compareStr(a, b) <= 0 ? { ...u, a, b } : { ...u, a: b, b: a };
      }), false);
    }
    if (lin.memberships !== undefined) lin.memberships = sortByJson(lin.memberships, false);
  }
  const digest = sha256Strict(pyJson(data, { compact: true, ensureAscii: false }));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function validateInvariants(state: State): void {
  const factions = req(state, 'factions');
  const persons = req(state, 'persons');
  const regions = req(state, 'regions');
  const campaigns = req(state, 'campaigns');

  const require = (ok: boolean, message: string) => {
    if (!ok) throw new InvariantViolationError(message);
  };
  const exists = (fid: string) => Object.hasOwn(factions, fid) && req(factions[fid], 'exists');

  for (const [rid, r] of Object.entries(regions)) {
    for (const field of ['population', 'kokudaka', 'devastation', 'garrison',
      'mobilizable_troops', 'supply_stock', 'occupation_months'] as const) {
      require(req(r, field) >= 0, `negative regions.${rid}.${field}`);
    }
    require(r.devastation <= 100, `regions.${rid}.devastation > 100`);
    for (const field of ['controller', 'occupier'] as const) {
      const fid = req(r, field);
      require(fid === null || exists(fid), `regions.${rid}.${field} is not an existing faction`);
    }
    const cid = req(r, 'occupying_campaign_id');
    require((r.occupier === null) === (cid === null), `regions.${rid} occupier/campaign mismatch`);
    if (r.occupier === null) {
      require(r.occupation_months === 0, `regions.${rid} occupation_months without occupier`);
    } else {
      const c = cid !== null && Object.hasOwn(campaigns, cid) ? campaigns[cid] : null;
      require(
        c !== null && req(c, 'phase') === 'occupying' && req(c, 'attacker') === r.occupier
          && req(c, 'target') === rid && r.occupation_months >= 1,
        `regions.${rid} occupation is inconsistent`,
      );
    }
  }

  for (const [fid, f] of Object.entries(factions)) {
    for (const field of ['treasury_supply', 'maintainable_troops', 'exhaustion'] as const) {
      require(req(f, field) >= 0, `negative factions.${fid}.${field}`);
    }
    require(f.exhaustion <= 100, `factions.${fid}.exhaustion > 100`);
    const head = req(f, 'head');
    if (head !== null) {
      require(Object.hasOwn(persons, head), `factions.${fid} head ${head} not in persons`);
      require(req(persons[head], 'alive'), `factions.${fid} has a dead head`);
      require(req(persons[head], 'faction') === fid, `factions.${fid} head ${head} of another faction`);
    }
    for (const hid of f.heirs ?? []) {
      require(Object.hasOwn(persons, hid), `factions.${fid} heir ${hid} not in persons`);
    }
    if (!req(f, 'exists')) {
      require(req(f, 'status') === 'extinct' && head === null, `factions.${fid} extinct but has status/head`);
    }
  }

  for (const [cid, c] of Object.entries(campaigns)) {
    require(req(c, 'troops_active') >= 0 && req(c, 'supply_carried') >= 0, `negative campaign ${cid}`);
    if (ACTIVE_PHASES.includes(req(c, 'phase'))) {
      const commander = req(persons, req(c, 'commander'));
      require(c.troops_active > 0, `active campaign ${cid} has no troops`);
      require(exists(req(c, 'attacker')), `active campaign ${cid} of a non-existing faction`);
      require(req(commander, 'alive'), `active campaign ${cid} has a dead commander`);
      require(!commander.minor, `active campaign ${cid} has a minor commander`);
      require(req(commander, 'faction') === c.attacker, `campaign ${cid} commander of another faction`);
      require(req(commander, 'active_campaign_id') === cid, `campaign ${cid} commander link broken`);
      if (c.phase === 'occupying') {
        require(req(regions, req(c, 'target')).occupying_campaign_id === cid, `campaign ${cid} holds no region`);
      }
    } else {
      require(TERMINAL_PHASES.includes(c.phase), `campaign ${cid} unknown phase`);
      require(c.troops_active === 0 && c.supply_carried === 0, `terminal campaign ${cid} holds forces`);
    }
  }

  for (const [pid, p] of Object.entries(persons)) {
    if (req(p, 'alive') && req(p, 'faction') !== null) {
      require(exists(p.faction!), `living person ${pid} belongs to non-existing faction ${p.faction}`);
    }
    const cid = req(p, 'active_campaign_id');
    if (cid !== null) {
      require(p.alive, `dead person ${pid} is on a campaign`);
      const c = Object.hasOwn(campaigns, cid) ? campaigns[cid] : null;
      require(
        c !== null && ACTIVE_PHASES.includes(c.phase) && c.commander === pid,
        `persons.${pid}.active_campaign_id is stale`,
      );
    }
  }

  for (const rel of state.relations ?? []) {
    for (const fid of req(rel, 'between')) {
      require(exists(fid), `relation includes non-existing faction ${fid}`);
    }
  }

  for (const [bid, b] of Object.entries(state.births ?? {})) {
    if (req(b, 'status') === 'pending') {
      require(!Object.hasOwn(persons, bid), `pending birth ${bid} already exists in persons`);
    }
  }

  const parentage = state.lineage?.parentage ?? {};
  const color = new Map<string, number>();
  const checkCycle = (node: string) => {
    color.set(node, 1);
    const entry = Object.hasOwn(parentage, node) ? parentage[node] : null;
    if (entry) {
      for (const field of ['father', 'mother'] as const) {
        const parent = entry[field] ?? null;
        if (parent !== null) {
          require(color.get(parent) !== 1, `lineage cycle involving ${parent}`);
          if ((color.get(parent) ?? 0) === 0 && Object.hasOwn(parentage, parent)) checkCycle(parent);
        }
      }
    }
    color.set(node, 2);
  };
  for (const child of sortedKeys(parentage)) {
    if ((color.get(child) ?? 0) === 0) checkCycle(child);
  }
}
