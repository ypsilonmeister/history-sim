/** エンジンの層に循環がないことを固定する（Issue #211、DESIGN_11 §11-77）。型だけの import も数える。 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const DIR = dirname(fileURLToPath(import.meta.url));

function importGraph(): Map<string, string[]> {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  const modules = new Set(files.map((f) => f.slice(0, -3)));
  return new Map(files.map((file) => {
    const source = readFileSync(resolve(DIR, file), 'utf8');
    const imports = ts.preProcessFile(source, true, true).importedFiles
      .filter(({ fileName }) => fileName.startsWith('.') && dirname(resolve(DIR, fileName)) === DIR)
      .map(({ fileName }) => resolve(DIR, fileName).slice(DIR.length + 1).replace(/\.ts$/, ''))
      .filter((name) => modules.has(name));
    return [file.slice(0, -3), imports];
  }));
}

/** 見つかった循環の経路。なければ空。 */
function cycles(graph: Map<string, string[]>): string[] {
  const found: string[] = [];
  const done = new Set<string>();
  const path: string[] = [];
  const visit = (name: string) => {
    const at = path.indexOf(name);
    if (at >= 0) { found.push([...path.slice(at), name].join(' → ')); return; }
    if (done.has(name)) return;
    path.push(name);
    for (const next of graph.get(name)!) visit(next);
    path.pop();
    done.add(name);
  };
  for (const name of graph.keys()) visit(name);
  return found;
}

describe('engine/incident の import', () => {
  it('型の import を含めて循環がない', () => {
    const graph = importGraph();
    // 読み取りが空振りすると循環0件で通ってしまう
    expect(graph.get('processes')).toContain('succession');
    expect(cycles(graph)).toEqual([]);
  });
});
