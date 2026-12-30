import assert from 'node:assert/strict';
import type { Incident } from '../src/engine/incident/index.ts';
import { launch } from './horizon.ts';

export type Fight = {
  actor: string; region: string; defender: string; month: number; origin: string; commander: string;
  attack: number; defense: number; result: string;
};
const key = (actor: string, region: string, defender: string) => JSON.stringify([actor, region, defender]);

// 初戦だけを記録する。支配・占領が変わった地域では以前の相手への記憶を使わない。
export function retryHistory() {
  const last = new Map<string, Fight>();
  const fights: Fight[] = [], retries: Fight[] = [];
  let cursor = 0;
  function read(log: Incident[], before: number) {
    const orders = new Map<string, Incident>();
    while (cursor < log.length && log[cursor].month_index < before) {
      const i = log[cursor++];
      for (const d of i.state_diffs) {
        const region = /^regions\.(.+)\.(controller|occupier)$/.exec(d.path)?.[1];
        if (region) for (const [k, x] of last) if (x.region === region) last.delete(k);
      }
      if (!i.campaign_id) continue;
      if (launch(i)?.kind === 'invasion') orders.set(i.campaign_id, i);
      if (i.kind !== 'battle') continue;
      const order = orders.get(i.campaign_id);
      orders.delete(i.campaign_id);
      const { attacker: actor, defender } = i.roles;
      const region = i.region_id, p = i.pre_state_ref;
      if (!order || order.month_index !== i.month_index || !region || typeof actor !== 'string'
        || typeof defender !== 'string' || p.controller !== defender || p.occupier) continue;
      const x = {
        actor, region, defender, month: i.month_index, origin: String(order.pre_state_ref.origin),
        commander: String(order.roles.attacker_commander), attack: Number(p.attacker_troops),
        defense: Number(p.defender_troops), result: String(i.outcome.objective_outcome),
      };
      assert(x.attack > 0 && x.defense >= 0);
      const k = key(actor, region, defender);
      if (last.get(k)?.result === 'repulsed') retries.push(x);
      fights.push(x);
      last.set(k, x);
    }
  }
  return { read, last, fights, retries };
}
