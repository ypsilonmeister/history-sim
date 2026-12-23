/** 名目上の権威（寄寓・庇護・下剋上）の月次の進行。 */
import type { State } from './types.ts';
import { real, root, factionPower, share, protectionGain, internalShare } from './authority.ts';
import type { Context } from './context.ts';
import { setPairRelation } from './relations.ts';
import { effectiveAuthority } from './state.ts';
import { killPerson, resolveDeathsAndSuccession } from './succession.ts';

function strongest(s: State, id: string, except?: string) {
  return Object.keys(s.factions)
    .sort()
    .filter((k) => k !== except && real(s, k) && root(s, k) === id)
    .sort((a, b) => factionPower(s, b) - factionPower(s, a))[0];
}

function refuge(ctx: Context, id: string, against: string, cause: string) {
  const { state: s } = ctx;
  const host = strongest(s, id);
  const n = s.factions[id].nominal_house!;
  if (!host) {
    ctx.set(null, 'factions', id, 'nominal_house', { ...n, pending_refuge: null });
    return;
  }
  const event = ctx.emit('nominal_refuge', { roles: { faction: id, host, against }, causalLinks: [cause] });
  const d = event.state_diffs;
  ctx.set(d, 'factions', id, 'nominal_house', { host, lean_to: null, lean: 0 });
  if (!real(s, against)) return;
  ctx.set(d, 'factions', host, 'nominal_cause', {
    against,
    incident_id: event.incident_id,
    expires_month: ctx.month_index + ctx.config.NOMINAL_CAUSE_MONTHS,
  });
  setPairRelation(ctx, d, host, against, 'war');
}

export function resolveNominalAuthority(ctx: Context) {
  const { state: s, config: c } = ctx;
  for (const id of Object.keys(s.factions).sort()) {
    const f = s.factions[id],
      n = f.nominal_house;
    if (!f.exists || !n || !f.head) continue;
    if (n.pending_refuge) {
      refuge(ctx, id, n.pending_refuge.against, n.pending_refuge.incident_id);
      continue;
    }
    const h = n.host;
    if (!h) continue;
    const rival = strongest(s, id, h);
    const ratio = rival ? share(factionPower(s, rival), factionPower(s, h)) : null;
    const lean = Math.max(
      0,
      (rival === n.lean_to ? n.lean : 0) + (ratio && ratio > 50 ? protectionGain(s, rival, ratio - 50) : -c.NOMINAL_LEAN_DECAY),
    );
    ctx.set(null, 'factions', id, 'nominal_house', { ...n, lean, lean_to: rival ?? null });
    if (!c.LORD_KILL_ENABLED || lean < c.NOMINAL_LEAN_LIMIT || ratio === null) continue;
    const host = s.factions[h];
    const leader =
      effectiveAuthority(s, h) ??
      Object.keys(s.persons)
        .sort()
        .find(
          (pid) => s.persons[pid].faction === h && s.persons[pid].alive && (internalShare(s, h, pid)?.[0] ?? 0) > 50,
        ) ??
      host.head;
    if (!leader) continue;
    const stats = s.persons[leader].stats;
    const roll = ctx.amplitude ? ctx.rng.roll('lord_killing', id) : null;
    const margin =
      stats.ambition -
      stats.politics +
      ratio -
      50 +
      Math.floor(host.exhaustion / 4) +
      (roll ? Math.floor(((roll[0] - 500) * ctx.amplitude) / 500) : 0);
    const kill = margin >= c.LORD_KILL_MARGIN;
    const event = ctx.emit(kill ? 'lord_killed' : 'nominal_restrained', {
      roles: { faction: id, host: h, head: f.head, person: leader },
      outcome: { margin, ratio },
    });
    if (roll) event.rng_traces.push(roll[1]);
    const d = event.state_diffs;
    if (!kill) {
      ctx.set(d, 'factions', id, 'nominal_house', { ...n, lean_to: rival, lean: Math.floor(lean / 2) });
      continue;
    }
    killPerson(ctx, f.head, event.incident_id, 'lord_killed');
    resolveDeathsAndSuccession(ctx);
    if (!f.exists) continue;
    ctx.set(d, 'factions', h, 'nominal_superior', null);
    ctx.set(d, 'factions', h, 'nominal_cause', null);
    for (const [key, other] of Object.entries(s.factions))
      if (other.nominal_superior === h) ctx.set(d, 'factions', key, 'nominal_superior', id);
    ctx.set(d, 'factions', id, 'nominal_house', {
      host: null,
      lean_to: null,
      lean: 0,
      pending_refuge: f.head ? null : { against: h, incident_id: event.incident_id },
    });
    if (f.head) refuge(ctx, id, h, event.incident_id);
  }
}
