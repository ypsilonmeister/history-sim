/** `npm run gates` と gates.integration.test.ts が共有する既定値。 */
export const GATE_DEFAULTS = { seeds: '0:20', amplitudes: '0,10,20,40,80' } as const;

type GateLike = {
  generation: { amplitude_zero_exact_gate: { passed: boolean }; trace: { amplitude_zero: { passed: boolean } } };
  classification: { misclassified: number };
  world: { invariant_violation_count: number; counterfactual: { passed: boolean } };
  determinism: Record<string, boolean>;
};

/** 4軸ゲートの合否。落ちた項目の名前を返す（空なら合格）。`npm run gates -- --check` と統合テストが共有する。 */
export function gateFailures(r: GateLike): string[] {
  const checks: [string, boolean][] = [
    ['amplitude_zero_exact_gate.passed', r.generation.amplitude_zero_exact_gate.passed],
    ['trace.amplitude_zero.passed', r.generation.trace.amplitude_zero.passed],
    ['invariant_violation_count == 0', r.world.invariant_violation_count === 0],
    ['counterfactual.passed', r.world.counterfactual.passed],
    ['misclassified == 0', r.classification.misclassified === 0],
    ...Object.entries(r.determinism).map(([k, v]): [string, boolean] => [`determinism.${k}`, v === true]),
  ];
  return checks.filter(([, ok]) => !ok).map(([name]) => name);
}
