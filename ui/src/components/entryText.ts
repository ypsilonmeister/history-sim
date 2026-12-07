/** 年代記1件の表示文（戦況ログ・年表・HUD で同じ表記にする） */
import { eventDate } from '../data/calendar';
import { EVENT_GEO, SITES } from '../data/geography';
import { factionName, OUTCOME_LABELS, regionName, REVERSED_TEXT } from '../data/metadata';
import { EVENT_BY_ID } from '../engine/pack';
import { effectLabel } from '../engine/tools';
import type { TimelineStep } from '../engine/types';

const ACTORS: Record<string, string> = {
  'evt-1560-otaka-supply': '松平元康', 'evt-1560-marune-washizu': '今川勢', 'evt-1560-okehazama': '織田信長',
  'evt-1560-motoyasu-okazaki': '松平元康', 'evt-1560-motoyasu-mikawa': '松平元康',
  'evt-1560-imagawa-withdrawal': '今川方', 'evt-1561-yoshitatsu-death': '斎藤家', 'evt-1561-moribe': '織田勢',
  'evt-1561-hostage-killing': '今川方', 'evt-1561-oda-matsudaira-peace': '織田・松平',
  'evt-1562-moribe-withdrawal': '織田方', 'evt-1562-kiyosu-visit': '松平元康', 'evt-1562-kaminogo': '松平勢',
  'evt-1562-hostage-exchange': '松平・今川', 'evt-1562-morikazu-death': '遠藤盛数',
};

export function describeStep(step: TimelineStep) {
  const e = step.entry!;
  if (e.kind === 'event') {
    const ev = EVENT_BY_ID[e.event_id!];
    const at = EVENT_GEO[ev.id]?.at;
    const result = e.outcome === 'fired' ? '発火'
      : e.outcome === 'reversed' ? REVERSED_TEXT
        : e.outcome === 'fallback' ? `代替: ${e.fallback_title}` : '前提が崩れ消滅';
    return {
      date: eventDate(ev, step.year, step.month),
      place: at === 'gujo' ? '郡上八幡' : at ? SITES[at].name : '—',
      actor: ACTORS[ev.id] ?? '—', title: ev.title, result, tone: e.outcome!, tag: OUTCOME_LABELS[e.outcome!],
    };
  }
  if (e.kind === 'generic') {
    return {
      date: eventDate(undefined, step.year, step.month),
      place: e.region ? regionName(e.region) : '国境',
      actor: (e.actors ?? []).map(factionName).join('・'),
      title: e.title!.replace(/\b[a-z]+\b/g, (w) => (factionName(w) !== w ? factionName(w) : regionName(w))),
      result: '生成イベント（モデル創作）', tone: 'generic', tag: '生成',
    };
  }
  return {
    date: eventDate(undefined, step.year, step.month), place: '—', actor: '手入れ',
    title: effectLabel(e.effect!, step.state), result: '介入を適用', tone: 'intervention', tag: '手入れ',
  };
}
