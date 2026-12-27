import { IncidentConfig, IncidentEngine } from '../engine/incident';
import { measure, sample, type Job } from './model';

/** 期末だけを見る。命名・月次の写し・キーコマは生成しない。 */
export function runJob({ world, plan, settings }: Job, progress: (attempted: number) => void) {
  const config = new IncidentConfig(settings.configOverrides);
  return sample(plan, settings.interventions.length > 0, (seed, edited) => {
    const engine = new IncidentEngine(world, { worldSeed: seed, amplitude: plan.amplitude, config,
      interventions: edited ? settings.interventions : [] });
    return measure(engine.run(), plan);
  }, progress);
}
