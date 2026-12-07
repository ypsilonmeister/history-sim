import { eventResults } from '../engine/timeline';
import type { SimulationRun } from '../engine/types';

export interface Challenge {
  id: string;
  title: string;
  hint: string;
  achieved: (run: SimulationRun, stepIndex: number) => boolean;
}

const passed = (run: SimulationRun, stepIndex: number, id: string) => {
  const r = eventResults(run)[id];
  return r && r.stepIndex <= stepIndex ? r.outcome : undefined;
};

export const CHALLENGES: Challenge[] = [
  {
    id: 'save-yoshimoto', title: '義元を桶狭間から帰す', hint: '開始前に剪定か水やりを試す',
    achieved: (run, i) => {
      const o = passed(run, i, 'evt-1560-okehazama');
      return !!o && o !== 'fired';
    },
  },
  {
    id: 'kiyosu', title: '清洲の和睦を見届ける', hint: '永禄四年九月まで見守る',
    achieved: (run, i) => passed(run, i, 'evt-1561-oda-matsudaira-peace') === 'fired',
  },
  {
    id: 'save-udono', title: '鵜殿長照を生き延びさせる', hint: '上之郷城に支柱を立てる',
    achieved: (run, i) => run.steps[i].monthPos >= 31 && run.steps[i].state.persons['udono-nagateru'].alive,
  },
];
