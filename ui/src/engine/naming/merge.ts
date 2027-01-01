/** パターン定義の併合。全国版と尾張版の世界だけが使うので、入口に含めない（Issue #156）。 */
import { require_ } from './loader.ts';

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
