import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentValueError } from './index.ts';
import { ageGripPercent, personAgeMonths, tenureConsentPercent, tenureMonths } from './aging.ts';
import type { Faction, Person } from './types.ts';

const cfg = (o = {}) => new IncidentConfig(o);
const person = (birth?: number | null) => ({ birth_month: birth }) as Person;
const faction = (o: Record<string, unknown>) => o as unknown as Faction;

describe('加齢・在位期間の純粋関数（Issue #63 試行）', () => {
  it('personAgeMonths: 欠測は null、通常は月数、未来の生年は 0', () => {
    expect(personAgeMonths(person(undefined), 100)).toBeNull();
    expect(personAgeMonths(person(null), 100)).toBeNull();
    expect(personAgeMonths(person(40), 100)).toBe(60);
    expect(personAgeMonths(person(200), 100)).toBe(0);
  });

  it('ageGripPercent: 欠測は100、境界値と代表値', () => {
    const c = cfg();
    expect(ageGripPercent(null, c)).toBe(100);
    expect(ageGripPercent(14 * 12, c)).toBe(70);
    expect(ageGripPercent(15 * 12, c)).toBe(70);
    expect(ageGripPercent(17 * 12 + 4, c)).toBe(74);
    expect(ageGripPercent(20 * 12, c)).toBe(80);
    expect(ageGripPercent(30 * 12, c)).toBe(100);
    expect(ageGripPercent(55 * 12, c)).toBe(100);
    expect(ageGripPercent(60 * 12, c)).toBe(90);
    expect(ageGripPercent(65 * 12, c)).toBe(80);
    expect(ageGripPercent(80 * 12, c)).toBe(50);
    expect(ageGripPercent(120 * 12, c)).toBe(50);
  });

  it('ageGripPercent: 若年は非減少、晩年は非増加', () => {
    const c = cfg();
    for (let m = 15 * 12; m < 30 * 12; m++) expect(ageGripPercent(m + 1, c)).toBeGreaterThanOrEqual(ageGripPercent(m, c));
    for (let m = 55 * 12; m < 100 * 12; m++) expect(ageGripPercent(m + 1, c)).toBeLessThanOrEqual(ageGripPercent(m, c));
  });

  it('ageGripPercent: 壮年開始が成人年齢と等しくてもゼロ除算しない', () => {
    const c = cfg({ AGING_PRIME_START_AGE: 15 });
    expect(ageGripPercent(15 * 12, c)).toBe(100);
    expect(ageGripPercent(16 * 12, c)).toBe(100);
  });

  it('tenureMonths: 履歴の新しい方を使い、全欠測は null', () => {
    expect(tenureMonths(faction({}), 100)).toBeNull();
    expect(tenureMonths(faction({ head_changed_month: 40 }), 100)).toBe(60);
    expect(tenureMonths(faction({ leadership_head_changed_month: 70, head_changed_month: 10 }), 100)).toBe(30);
    expect(tenureMonths(faction({ leadership_head_changed_month: 70, authority_transferred_month: 90 }), 100)).toBe(10);
    expect(tenureMonths(faction({ head_changed_month: 200 }), 100)).toBe(0);
  });

  it('tenureConsentPercent: 欠測100、0か月100、線形減衰、定着後は settled', () => {
    const c = cfg();
    expect(tenureConsentPercent(null, c)).toBe(100);
    expect(tenureConsentPercent(0, c)).toBe(100);
    expect(tenureConsentPercent(13, c)).toBe(79);
    expect(tenureConsentPercent(30, c)).toBe(50);
    expect(tenureConsentPercent(60, c)).toBe(0);
    expect(tenureConsentPercent(500, c)).toBe(0);
    const s = cfg({ TENURE_SETTLED_PERCENT: 25 });
    expect(tenureConsentPercent(30, s)).toBe(63);
    expect(tenureConsentPercent(60, s)).toBe(25);
  });

  it('IncidentConfig: 既定は全フラグ0、不正値は IncidentValueError', () => {
    const c = cfg();
    expect([c.AGING_ENABLED, c.TENURE_AUTHORITY_ENABLED, c.HOUSE_CONSENT_ENABLED]).toEqual([0, 0, 0]);
    const bad: Record<string, unknown>[] = [
      { AGING_ENABLED: 2 }, { TENURE_AUTHORITY_ENABLED: -1 },
      { AGING_YOUTH_PERCENT: 101 }, { AGING_YOUTH_PERCENT: 1.5 },
      { AGING_PRIME_START_AGE: 14 }, { AGING_PRIME_START_AGE: 121 },
      { AGING_PRIME_START_AGE: 40, AGING_PRIME_END_AGE: 39 },
      { AGING_DECLINE_SPAN_YEARS: 0 }, { AGING_FLOOR_PERCENT: -1 },
      { TENURE_MATURE_MONTHS: 0 }, { TENURE_MATURE_MONTHS: 1201 },
      { TENURE_SETTLED_PERCENT: 101 },
    ];
    for (const o of bad) expect(() => cfg(o), JSON.stringify(o)).toThrow(IncidentValueError);
  });
});
