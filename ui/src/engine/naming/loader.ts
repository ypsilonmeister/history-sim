/** engine/naming/loader.py の移植。定義を静的に検証して PatternRegistry を作る。 */
import patternData from '@data/patterns/s0_patterns.json';
import { compareStr, pyJson, sha256Strict } from '../incident/pycompat.ts';
import type { CompositeChain, HistoryPattern, PatternRegistry, Predicate } from './schema.ts';

const ENTITY_KINDS = ['regions', 'factions', 'persons'] as const;

const PARAMS: Record<string, string[]> = {
  incident_kind: ['kind'],
  party_role: ['role', 'entity', 'equals'],
  party_set: ['role', 'entity', 'equals'],
  location: ['exact_regions', 'allow_neighbor_hops'],
  time_window: ['start_month_index', 'end_month_index'],
  pre_state: [],
};
const OUTCOME_PARAMS: Record<string, string[]> = {
  battle_outcome: ['equals'],
  causal_person_death: ['target_person', 'allowed_reasons'],
  outcome_field: ['field', 'equals'],
  causal_succession: ['faction', 'successor'],
};

export class PatternValidationError extends Error {
  override name = 'PatternValidationError';
}

function require_(ok: unknown, message: string): void {
  if (!ok) throw new PatternValidationError(message);
}

const has = (obj: unknown, key: string) => typeof obj === 'object' && obj !== null && Object.hasOwn(obj, key);

function predicate(raw: any, patternId: string): Predicate {
  for (const key of ['id', 'category', 'exact_required', 'partial_core', 'params']) {
    require_(has(raw, key), `${patternId}: predicate lacks ${key}`);
  }
  const where = `${patternId}.${raw.id}`;
  const { category, params } = raw;
  let needed: string[];
  if (category === 'outcome') {
    require_(Object.hasOwn(OUTCOME_PARAMS, params.type), `${where}: unknown outcome type`);
    needed = OUTCOME_PARAMS[params.type];
  } else {
    require_(Object.hasOwn(PARAMS, category), `${where}: unknown category ${category}`);
    needed = PARAMS[category];
  }
  for (const key of needed) require_(has(params, key), `${where}: params lacks ${key}`);
  if (category === 'party_role' || category === 'party_set') {
    require_(['factions', 'persons'].includes(params.entity), `${where}: bad entity`);
  }
  if (category === 'party_set') {
    require_(Array.isArray(params.equals) && params.equals.length, `${where}: equals must be a non-empty array`);
  }
  if (category === 'time_window') {
    require_(params.start_month_index <= params.end_month_index, `${where}: empty window`);
  }
  if (category === 'pre_state') {
    require_(params.persons_alive?.length || params.relation_not_friendly?.length, `${where}: no sub-condition`);
  }
  return {
    predicate_id: raw.id, category, exact_required: !!raw.exact_required, partial_core: !!raw.partial_core,
    params: structuredClone(params),
  };
}

function pattern(raw: any): HistoryPattern {
  for (const key of ['pattern_id', 'version', 'display_name', 'partial_display_template',
    'primary_kind', 'unique_per_world', 'source_confidence', 'predicates']) {
    require_(has(raw, key), `pattern ${raw?.pattern_id}: lacks ${key}`);
  }
  const where: string = raw.pattern_id;
  const predicates = (raw.predicates as unknown[]).map((p) => predicate(p, where));
  require_(new Set(predicates.map((p) => p.predicate_id)).size === predicates.length, `${where}: duplicate predicate id`);
  require_(predicates.some((p) => p.exact_required), `${where}: exact_required is empty`);
  require_(predicates.some((p) => p.partial_core), `${where}: partial_core is empty`);
  require_(predicates.every((p) => !p.partial_core || p.exact_required),
    `${where}: partial_core must be a subset of exact_required`);

  let chain: CompositeChain | null = null;
  const rawChain = raw.composite_chain;
  if (rawChain !== undefined && rawChain !== null) {
    require_((has(rawChain, 'require_causal_link') ? rawChain.require_causal_link : true) === true,
      `${where}: only causal-link chaining is supported`);
    const months = rawChain.max_chain_months;
    require_(Number.isInteger(months) && months >= 0, `${where}: bad max_chain_months`);
    require_(!rawChain.chain_kinds.includes(raw.primary_kind), `${where}: chain_kinds must not contain primary_kind`);
    chain = {
      chain_kinds: [...rawChain.chain_kinds],
      max_chain_months: months,
      max_causal_depth: has(rawChain, 'max_causal_depth') ? rawChain.max_causal_depth : 4,
    };
  }
  if (predicates.some((p) => p.params.type === 'causal_person_death')) {
    require_(chain !== null && chain.chain_kinds.includes('person_died'),
      `${where}: causal_person_death needs a person_died composite_chain`);
  }
  if (predicates.some((p) => p.params.type === 'causal_succession')) {
    require_(chain !== null && chain.chain_kinds.includes('succession'),
      `${where}: causal_succession needs a succession composite_chain`);
  }

  const source = raw.source_confidence;
  return {
    pattern_id: where,
    version: raw.version,
    display_name: raw.display_name,
    partial_display_template: raw.partial_display_template,
    primary_kind: raw.primary_kind,
    unique_per_world: !!raw.unique_per_world,
    composite_chain: chain,
    source_confidence: {
      evidence_type: source.evidence_type,
      confidence: source.confidence,
      claims_ref: [...source.claims_ref],
      source_note: source.source_note,
    },
    predicates,
  };
}

function mergeTable(base: Record<string, unknown> = {}, extra: Record<string, unknown> = {}, where: string) {
  for (const [key, value] of Object.entries(extra)) {
    require_(!Object.hasOwn(base, key) || base[key] === value, `${where}.${key}: conflicting values`);
  }
  return { ...base, ...extra };
}

/** 定義に追加分を足す（パターンと辞書）。pattern_id の重複は buildRegistry が検出する。入力は変更しない。 */
export function mergePatternData(base: any, extra: any): any {
  const a = base.dictionaries ?? {};
  const b = extra.dictionaries ?? {};
  const kinds = [...new Set([...Object.keys(a.aliases ?? {}), ...Object.keys(b.aliases ?? {})])];
  return {
    ...base,
    dictionaries: {
      ...a,
      aliases: Object.fromEntries(kinds.map((k) => [k, mergeTable(a.aliases?.[k], b.aliases?.[k], `aliases.${k}`)])),
      geography_hierarchy: mergeTable(a.geography_hierarchy, b.geography_hierarchy, 'geography_hierarchy'),
    },
    patterns: [...(base.patterns ?? []), ...(extra.patterns ?? [])],
  };
}

/** 辞書形式の定義から PatternRegistry を作る。入力は変更しない。 */
export function buildRegistry(data: any): PatternRegistry {
  const patterns = ((data.patterns ?? []) as unknown[]).map(pattern)
    .sort((a, b) => compareStr(a.pattern_id, b.pattern_id));
  require_(new Set(patterns.map((p) => p.pattern_id)).size === patterns.length, 'duplicate pattern_id');
  const dictionaries = data.dictionaries ?? {};
  const aliases = dictionaries.aliases ?? {};
  require_(Object.keys(aliases).every((k) => (ENTITY_KINDS as readonly string[]).includes(k)), 'unknown alias kind');
  const digest = [...sha256Strict(pyJson(data, { compact: true, ensureAscii: false }))]
    .map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
  return {
    patterns,
    dictionaries: {
      aliases: Object.fromEntries(ENTITY_KINDS.map((k) => [k, { ...(aliases[k] ?? {}) }])) as
        PatternRegistry['dictionaries']['aliases'],
      geography_hierarchy: { ...(dictionaries.geography_hierarchy ?? {}) },
    },
    registry_version: `${data.version ?? 'unversioned'}+sha256:${digest}`,
  };
}

let cached: PatternRegistry | null = null;
/** data/patterns/s0_patterns.json（正本）のレジストリ。 */
export const defaultRegistry = (): PatternRegistry => (cached ??= buildRegistry(patternData));
