/** 地図の部品テスト（L3）。状態は fixture（世界の初期状態に手を加えたもの）を props で渡し、世界は走らせない。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../styles/tokens.css';
import '../styles/layout.css';
import '../styles/animations.css';
import '../styles/incident.css';
import type { State } from '../engine/incident/index.ts';
import { INITIAL_STATE as WORLD } from '../test-fixtures/uiState.ts';
import { IncidentMap } from './StrategicMap';

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  host.remove();
});

describe('レイアウト', () => {
  it('全種類の関係線が描かれる', async () => {
    const kinds = ['war', 'alliance', 'subordinate', 'truce', 'hostile'];
    const state = { ...WORLD, relations: kinds.map((kind) => ({ between: ['oda', 'saito'], kind })) } as State;
    const ghost = { ...WORLD, relations: [{ between: ['oda', 'imagawa'], kind: 'alliance' }] } as State;
    root.render(<IncidentMap state={state} ghost={ghost} monthEvents={[]} changedRegions={[]} />);
    await expect.poll(() => host.querySelectorAll('.relation')).toHaveLength(6);
    for (const kind of [...kinds, 'lost']) {
      const path = host.querySelector(`.relation.${kind} path:not(.relation-hit)`)!;
      expect(getComputedStyle(path).stroke, kind).not.toBe('none');
    }
  });
});

describe('発生型ビューア', () => {
  it('同じ向きの作戦が複数あってもチップが重ならない', async () => {
    const campaign = { attacker: 'imagawa', origin: 'mikawa', target: 'owari', phase: 'marching', troops_active: 1, supply_line_ok: true };
    const state = { ...WORLD, campaigns: { a: campaign, b: campaign, c: campaign } } as unknown as State;
    root.render(<IncidentMap state={state} monthEvents={[]} changedRegions={[]} />);
    await expect.poll(() => host.querySelectorAll('.campaign .chip rect')).toHaveLength(3);
    const boxes = [...host.querySelectorAll('.campaign .chip rect')].map((r) => r.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    boxes.slice(1).forEach((box, i) => expect(box.top).toBeGreaterThanOrEqual(boxes[i].bottom));
  });
});
