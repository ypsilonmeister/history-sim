/** §11-41（Issue #63）家中の実権と同意の項の統合検査（E4・E11・全国版の匿名/年号シフト対照）。 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import worldData from '@data/national/world_1560.json';
import owariData from '@data/owari/world_1552.json';
import okehazamaData from '@data/integration/okehazama_world.json';
import {
  IncidentConfig, IncidentEngine, PurposeRNG, canonicalStateHash, monthIndex, type State,
} from '../engine/incident/index.ts';
import { evaluateDecisions } from '../engine/incident/processes.ts';
import { type InvasionEvaluation } from '../engine/incident/probes.ts';
import {
  anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld,
} from '../engine/integration/transforms.ts';

const national = worldData as unknown as State;
/** 全地域の拠点の記録を空にする（斎藤の美濃と、Issue #264 で足した浅井の北近江）。 */
const clearBases = (state: State): void => {
  for (const region of Object.values(state.regions)) delete region.resource_bases;
};

describe('§11-41 家中の実権と同意の項の統合対照（Issue #63）', () => {
  it('E4: 拠点の記録を空にすると、有効時でも基準（無効）と年代記・状態が完全に一致する', () => {
    const emptyBases = structuredClone(national);
    clearBases(emptyBases);

    const base = new IncidentEngine(emptyBases, {
      amplitude: 0, worldSeed: 0, config: new IncidentConfig({ HOUSE_CONSENT_ENABLED: 0 }),
    });
    base.run();

    for (const p of [10, 15, 20]) {
      const enabled = new IncidentEngine(emptyBases, {
        amplitude: 0, worldSeed: 0,
        config: new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: p }),
      });
      enabled.run();
      expect(enabled.chronicle, `P=${p}`).toStrictEqual(base.chronicle);
      expect(canonicalStateHash(enabled.state), `P=${p}`).toBe(canonicalStateHash(base.state));
    }
  });

  it('E11: 帰属が全量既知の合成対照では両端が一致し、掌握の差だけで同じ判断月の採否が分かれる', () => {
    // 力量もある龍興の世界を 1563-02 の月初判断直前まで進める
    const w = structuredClone(national);
    // 対照は美濃の拠点だけを持つ世界で作る。他家の拠点（Issue #264）は有効時の 1563-02 までの経過を変えるため外す
    for (const [rid, region] of Object.entries(w.regions)) if (rid !== 'mino') delete region.resource_bases;
    Object.assign(w.persons['saito-tatsuoki'].stats, {
      ambition: 90, leadership: 95, valor: 90, intellect: 90, politics: 80,
    });
    // 下準備の走行から Issue #264 工程2 の尾張・駿河・三河の拠点を外す（拠点があると 1563-02 の盤面が変わり、前提の侵攻が閾値に届かない）
    for (const rid of ['owari', 'suruga', 'mikawa']) delete w.regions[rid].resource_bases;
    const cfg = new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: 20 });
    const engine = new IncidentEngine(w, { amplitude: 0, worldSeed: 0, config: cfg });
    const targetMonth = monthIndex(1563, 2);
    engine.run(null, targetMonth - 1);

    // 1563-02 の月初（経済・忠誠更新後）と同じ条件で、斎藤の全兵を resource_holder で全量既知（本人600・家臣2人各200）にする
    const baseState = structuredClone(engine.state);
    delete baseState.regions.mino.resource_bases;
    baseState.regions.mino.resource_holder = { kind: 'head' };
    // mino の出撃可能兵は維持して尾張候補の勝算・当主の項を固定しつつ、合計を600兵に揃える
    const minoMobile = baseState.regions.mino.mobilizable_troops;
    baseState.regions.mino.garrison = 600 - minoMobile;
    // 斎藤の他地域（尾張の隣接・評価に影響しない2地域）を家臣2人の私領 200 兵ずつにする
    const vassals = [
      ['hida', 'ando-morinari'],
      ['dewa', 'inaba-yoshimichi'],
    ] as const;
    for (const [rid, pid] of vassals) {
      baseState.regions[rid].controller = 'saito';
      baseState.regions[rid].occupier = null;
      baseState.regions[rid].occupying_campaign_id = null;
      baseState.regions[rid].occupation_months = 0;
      baseState.regions[rid].garrison = 200;
      baseState.regions[rid].mobilizable_troops = 0;
      baseState.regions[rid].resource_holder = { kind: 'person', person: pid };
      delete baseState.regions[rid].resource_bases;
    }
    baseState.factions.saito.maintainable_troops = 2000;

    // まず無効で減点前の点と当主の項を確認する
    const preEvals: InvasionEvaluation[] = [];
    evaluateDecisions(
      structuredClone(baseState), new IncidentConfig({ HOUSE_CONSENT_ENABLED: 0 }),
      new PurposeRNG(0), 0, targetMonth, undefined, (ev) => {
        if (ev.attacker === 'saito' && ev.target === 'owari') preEvals.push(ev);
      },
    );
    expect(preEvals).toHaveLength(1);
    const preScore = preEvals[0].score;
    const leaderScore = preEvals[0].terms.leader;
    expect(leaderScore).toBe(91);

    const headGrip = Math.floor((95 + 80) / 2); // 87 -> factor 187
    const results: { grip: number; share: number; score: number; reason: string }[] = [];
    for (const gripVal of [0, 40, 80, 100]) {
      const s = structuredClone(baseState);
      for (const [, pid] of vassals) {
        s.persons[pid].stats.leadership = gripVal;
        s.persons[pid].stats.politics = gripVal;
      }
      const evals: InvasionEvaluation[] = [];
      const [, trace] = evaluateDecisions(s, cfg, new PurposeRNG(0), 0, targetMonth, undefined, (ev) => {
        if (ev.attacker === 'saito' && ev.target === 'owari') evals.push(ev);
      });
      const entry = trace.find((t) => t.faction === 'saito')!;
      const expectedShare = Math.floor((100 * 600 * (100 + headGrip)) / (600 * (100 + headGrip) + 400 * (100 + gripVal)));
      const expectedConsent = -Math.floor((leaderScore * (100 - expectedShare)) / 100);
      expect(entry.authority, `grip=${gripVal}`).toEqual({ lower: expectedShare, upper: expectedShare });
      expect(entry.authority_undetermined, `grip=${gripVal}`).toBeUndefined();
      expect(evals[0].terms.consent, `grip=${gripVal}`).toBe(expectedConsent);
      expect(evals[0].score, `grip=${gripVal}`).toBe(preScore + expectedConsent);
      results.push({ grip: gripVal, share: expectedShare, score: evals[0].score, reason: entry.reason! });
    }
    expect(results[0].score).toBeGreaterThanOrEqual(cfg.INVASION_THRESHOLD);
    expect(results[0].reason).toBe('invade');
    expect(results.at(-1)!.score).toBeLessThan(cfg.INVASION_THRESHOLD);
    expect(results.at(-1)!.reason).toBe('below_threshold');
  });

  it('全国版で有効時も匿名化と100年移動の結果が一致する（U8 統合）', () => {
    const truncated = structuredClone(national);
    truncated.period.end = [1563, 12];
    const cfg = new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: 15 });
    const run = (w: State) => {
      const e = new IncidentEngine(w, { amplitude: 0, worldSeed: 0, config: cfg });
      return { state: e.run(), events: e.chronicle, log: e.decisionLog };
    };
    const orig = run(truncated);

    const anon = anonymizedWorld(truncated);
    const restoredAnon = restoreIds(run(anon.world), anon.maps);
    expect(stripDisplay(restoredAnon.events)).toStrictEqual(stripDisplay(orig.events));
    expect(restoredAnon.log).toStrictEqual(orig.log);
    const { meta: _a, ...actualState } = stripDisplay(restoredAnon.state);
    const { meta: _b, ...expectedState } = stripDisplay(orig.state);
    expect(actualState).toStrictEqual(expectedState);

    const shifted = timeShiftedWorld(truncated, 100);
    const restoredTime = restoreMonths(run(shifted.world), 100);
    expect(restoredTime).toStrictEqual(orig);
  });

  it('加齢・在位を含む3フラグON（Issue #63）でも全国版の匿名化と100年移動の結果が一致する', () => {
    const truncated = structuredClone(national);
    truncated.period.end = [1563, 12];
    // 在位の履歴を持たせ、絶対月の平行移動で在位期間が保たれることも確かめる
    for (const f of Object.values(truncated.factions)) {
      if (f.exists && f.status === 'active' && !(f as { stub?: unknown }).stub) {
        (f as unknown as Record<string, unknown>).head_changed_month = monthIndex(1560, 5) - 30;
      }
    }
    const cfg = new IncidentConfig({
      HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: 15, AGING_ENABLED: 1, TENURE_AUTHORITY_ENABLED: 1,
    });
    const run = (w: State) => {
      const e = new IncidentEngine(w, { amplitude: 0, worldSeed: 0, config: cfg });
      return { state: e.run(), events: e.chronicle, log: e.decisionLog };
    };
    const orig = run(truncated);
    // 診断フィールドが実際に出ている（対照が空振りでない）
    expect(orig.log.some((d) => d.factions.some((x) => typeof x.tenure_consent_percent === 'number'))).toBe(true);
    expect(orig.log.some((d) => d.factions.some((x) => x.authority_age_unknown === true))).toBe(true);

    const anon = anonymizedWorld(truncated);
    const restoredAnon = restoreIds(run(anon.world), anon.maps);
    expect(stripDisplay(restoredAnon.events)).toStrictEqual(stripDisplay(orig.events));
    expect(restoredAnon.log).toStrictEqual(orig.log);
    const { meta: _a, ...actualState } = stripDisplay(restoredAnon.state);
    const { meta: _b, ...expectedState } = stripDisplay(orig.state);
    expect(actualState).toStrictEqual(expectedState);

    const shifted = timeShiftedWorld(truncated, 100);
    expect(restoreMonths(run(shifted.world), 100)).toStrictEqual(orig);
  }, 600_000);

  it('家臣の兵の不参加100（§11-85）でも匿名化と100年移動が一致し、拠点の記録が空なら既定と一致する', () => {
    const truncated = structuredClone(national);
    truncated.period.end = [1563, 12];
    const run = (w: State, percent = 100) => {
      const config = new IncidentConfig({ VASSAL_LEVY_WITHHELD_PERCENT: percent });
      const e = new IncidentEngine(w, { amplitude: 0, worldSeed: 0, config });
      return { state: e.run(), events: e.chronicle, log: e.decisionLog };
    };
    const orig = run(truncated);
    // 対照が空振りでない: 記録が出て、既定とは違う世界になっている
    expect(orig.log.some((d) => d.factions.some((x) => x.cohesion !== undefined))).toBe(true);
    expect(orig.events).not.toStrictEqual(run(truncated, 0).events);

    const anon = anonymizedWorld(truncated);
    const restoredAnon = restoreIds(run(anon.world), anon.maps);
    expect(stripDisplay(restoredAnon.events)).toStrictEqual(stripDisplay(orig.events));
    expect(restoredAnon.log).toStrictEqual(orig.log);
    const { meta: _a, ...actualState } = stripDisplay(restoredAnon.state);
    const { meta: _b, ...expectedState } = stripDisplay(orig.state);
    expect(actualState).toStrictEqual(expectedState);

    const shifted = timeShiftedWorld(truncated, 100);
    expect(restoreMonths(run(shifted.world), 100)).toStrictEqual(orig);

    const empty = structuredClone(truncated);
    clearBases(empty);
    const on = run(empty);
    const off = run(empty, 0);
    expect(on.events).toStrictEqual(off.events);
    expect(on.state).toStrictEqual(off.state);
    expect(on.log.map((d) => ({ ...d, factions: d.factions.map(({ cohesion: _, ...f }) => f) }))).toStrictEqual(off.log);
  }, 600_000);

  it('全フラグ既定0では、全国版・尾張・桶狭間の年代記・判断ログ・状態が変更前（全国版は§11-110 の盤面、尾張・桶狭間は 04ad4df）と一致する', () => {
    // 同じ手順（振幅0・シード0・既定設定・全期間）により、変更前のエンジンで採取したハッシュ。
    // 全国版: 年代記・判断ログは 04ad4df と main 75d8f92 で同一。状態は、PR #232 が北近江・越前に
    //   snow_edges を加えたため入力が変わっており、入力と同じ版の main 75d8f92（PR #231 を含まない）で採取した
    //   785125b06f18d079 を基準にする（04ad4df の入力での値は 92e2d8abe542e473）。
    // 尾張・桶狭間: 入力が変わっていないため 04ad4df の値のまま。
    // 全国版は Issue #254 が当主の生年月と継承月を加えて入力が変わったため、エンジンを変えずに（main 9a1f753 と同一）
    //   新しい入力で採り直した。9a1f753 の入力では 483db42733e3ad57:ab0cbdfc8b54c684:785125b06f18d079。
    // 全国版は §11-88 で TERRAIN_DEFENSE.mountain の既定を 30→20 にしたため採り直した。mountain=30 を指定すると
    //   9b166094752d768d:f1fc9078398abb91:980b5c8b0042d247 に一致する。尾張・桶狭間は両方の値で同じ。
    // 全国版は Issue #264 工程2 で浅井の家臣3名と北近江の拠点を加えて入力が変わったため、エンジンを変えずに採り直した。
    //   変更前の入力（9d367ac）では e04f04f2e49d9010:84913d7943bfa603:80412db9aeeaf02b。判断ログは変わらない。
    // 全国版は Issue #264 工程2 で相模と南伊勢に拠点（北条3・北畠1）を加えたため、エンジンを変えずに採り直した。
    //   続けて今川・織田の拠点と松平の家臣5名も入った統合入力で採り直した。変更前の入力（533ee0c）では
    //   3b4e3a2769ca34c6:84913d7943bfa603:5ba42a646858ce13。人物が増えたため判断ログも変わる。
    // 全国版は Issue #264 工程2 の全担当分（東海・関東伊勢・近畿・甲信越若狭）を統合した入力で採り直した。
    //   変更前の入力（1a99195）では a716d22002178b16:acc2ef5e4087be3c:c087c2166f60f5f1。人物が増えたため判断ログも変わる。
    // 全国版は Issue #264 候補 B1（mikawa~suruga への渡河障害 river 追加、§11-92）で入力が変わったため、
    //   エンジンを変えずに採り直した。変更前の入力（539fb9e）では 7848106c43a7438f:37b6a4e8547f1460:1a2f524fea706ff9。
    // 全国版は、守備の下限が隣の自領の兵を脅威に数える不具合を直した（§11-96）ため採り直した。その1行だけを戻すと
    //   d89e84fde42bf384:1b8e256c519b58ef:2ccbed707b5cddf7 に一致する。尾張・桶狭間は直す前後で同じ。
    // 全国版は Issue #102（§11-97）で三好の資源と山城・河内・河内畠山を加えて入力が変わったため、エンジンを変えずに採り直した。
    //   変更前の入力（312ee86）では 776bdaae2eabd7d5:c1fc1da03b6b1b3a:c2f93ec3702b2c68。
    // 畠山高政の能力値を下書き W-159 の調整案にそろえ（§11-97 追記）、入力が変わったので採り直した。
    //   変更前の入力（f34cbc7）では f837d094f5e369ca:1bcbbb6286087a3c:0dd931051cbd0a81。
    // 全国版は Issue #32（§11-99）で越後と北上野の辺に三国峠の経路の格を加えて入力が変わったため採り直した。
    //   変更前の入力（5c493d0）では 52343cba2895bef1:d598b4d34d6b23d0:02e6f3bb8b4bbc50 に一致する。年代記と判断ログは変わらない。
    // 全国版は Issue #32（§11-106）で12家に本領（seat_region）を加えて入力が変わったため採り直した。
    //   変更前の入力（bf44470）では 52343cba2895bef1:d598b4d34d6b23d0:dc921722213e439f に一致する。年代記と判断ログは変わらない。
    // 全国版は Issue #102（§11-108）で阿波・淡路を三好の支配にし、海路と芥川の地形を変えて入力が変わったため、エンジンを変えずに採り直した。
    //   変更前の入力（199ed70）では 52343cba2895bef1:d598b4d34d6b23d0:1f5db267bae2d041。
    // #265 §11-110 で中国6地域・毛利・尼子を通常化。3d868bb の全国版は 87928b2f21e5688b:f433586f61bf33ed:d3e9c6e02de41899
    // 全国版は §11-113（Issue #312）で病死の初期値の圧縮を既定にしたため採り直した。MORTALITY_INIT_KNEE_MONTHS=0 を
    //   指定すると 9fed15c09208942d:009310716e07039c:84ee6b93649967ac に一致する。尾張は両方の値で同じ。
    //   桶狭間は年代記・判断ログが同じで、状態は今川義元の mortality_load だけが違う（圧縮なしでは d7a455879bbfb4a4）。
    // #264 §11-111（分割採用）で阿波の仮置きを解き三好実休を一門指揮官・阿波拠点へ移して入力が変わったため、
    //   エンジンを変えずに採り直した。c74700e の全国版は 2d44ab9dcab421ce:9c137b17aa038254:a5eb3e7048e38138 で、年代記と判断ログは変わらない。
    // #226 で関東4家＋里見を全国版盤面へ配置・非仮置き化し、続けて毛利(安芸)の拠点拡充で入力が変わったため、エンジンを変えずに採り直した（年代記と判断ログは 4cc1c51 と同一）。
    const baseline: Record<string, string> = {
      // #264 関東4人と3拠点のDraft入力追加。旧入力のハッシュは ec187f43ca7b4154:228d2517a2f21306:c0272866c82753ac。
      // #264 中国の家臣2名と2拠点のDraft入力追加。旧入力 9edbb48b4ea89ba8:72c14566efc6c916:e18f836c94867e93。
      // #264 四国・親泰の人物と養家。中国反映5db8ba6では末尾2d08dd8648ca8326、四国単独ではbb8bbb101e0f7ced。
      // 累積入力でも中国の年代記・判断ログは同じ。末尾の状態ハッシュだけを実測値にする。
      // #264 飛騨・土佐の面地形を変更。中国・四国と #339 を保持した 387f4d6 の旧状態は 369289b4fd96bc7e。
      // #264 肥前鍋島の出生家を1件追加。単独（25431f9）の旧状態 e18f836c94867e93 → 81aa34f8e8b1a0fa。
      // 中国・四国・地形・#339 を保持する b4a98ec の直前値は b4f9ff3fd2b4772d:ebbe4af08e94470d:9f4b0f6c7442c49c。
      // 累積入力の実測も年代記・判断ログが同じで、期末状態からその1家・1所属を除くと旧状態と完全一致。
      // #264 関東既存5名の出生家・養家6所属（小山家識別ID1件）を追加。単独入力の旧状態 e18f836c94867e93 → 47b896e60fb680b7。
      // 累積main 3ffc88cの旧入力 b4f9ff3fd2b4772d:ebbe4af08e94470d:4d9bd103064aaa88。
      // 年代記・判断ログ不変。期末状態から今回の6所属・1家を除くと旧状態のhashと完全一致。
      // #264 九州の外交関係3組を追加（W-783）。年代記・判断ログは同じで、期末状態だけが変わる。旧入力 b4f9ff3fd2b4772d:ebbe4af08e94470d:3ff12c3e8f148bac。
      // #264 関東の外交関係3組を追加（W-783）。結城と北条を同盟に置いたため、結城からの同盟の申し込みが断られる記録が年代記から消える。判断ログは同じ。旧入力 b4f9ff3fd2b4772d:ebbe4af08e94470d:b1a640e9c09c5a12。
      // #264 奥羽の外交関係4組を追加（W-783）。年代記・判断ログは同じで、期末状態だけが変わる。旧入力 2bdf7a81adb8a1b1:ebbe4af08e94470d:a3d2aad04a495b21。
      // #264 北陸の外交関係2組を追加（W-783）。年代記・判断ログは同じで、期末状態だけが変わる。旧入力 2bdf7a81adb8a1b1:ebbe4af08e94470d:d4895c70cf1c7ca3。
      // #264 岩付太田と由良を北条の従属に改めた（W-783、ゆうやの裁定 2026-12-27）。関東の動きが変わる。旧入力 2bdf7a81adb8a1b1:ebbe4af08e94470d:b71c4dc8f9919672。
      // 九州16人追加（2026-12-30、オーナー承認済み）。旧入力 23ed3bb: abd8d7e40367c7da:6d4808575226d39e:a49b43e650806cf2。
      // 年代記は御南のモデル上の病死1件増、判断ログは不変。e4-0.43の同一条件で再採取。
      // 奥羽8名追加（2026-12-30、オーナー承認済み）。旧入力 8df0acb: 2993385d8dfb6629:6d4808575226d39e:96cb96f1f4ac9673。
      // 年代記・判断ログは不変、期末状態に追加人物8名のみ。
      // 中国四国8名（2026-12-30、オーナー承認済み）。旧入力 dfcc855: 2993385d8dfb6629:6d4808575226d39e:2df5870ad0cf7842。
      // 全フラグOFFでも旧人物の月次支配・当主・生死、背骨判定は不変。新人物による判断と年代記を再採取。
      // #226 足利義昭の要請の記録（passage_requests）を1件追加。規則を切れば年代記・判断ログは同じで、期末状態だけが変わる。旧入力 cec5fb87314a449a:b5d0d0ac8923bb35:04fee988f4a0a5cc。
      // 関東3名先行（2026-12-30、オーナー承認済み）。e4-0.44の旧入力 513a3d4: cec5fb87314a449a:b5d0d0ac8923bb35:fdc82b118ab47644。
      // 年代記・判断ログ不変、追加人物の期末状態だけ再採取。
      // 九州の局地10拠点、7親国の10%資源保存分割、既存10家通常化（2026-12-30 オーナー承認）。
      // 旧盤面のハッシュを独立再現し、尾張・桶狭間は変更なし。全国だけ再採取。
      // 奥羽8局地を追加し、親2国から10%資源を保存分割。2026-12-31オーナー承認: 旧全国固定hashを独立再現、既定・他世界の合格条件は保持。
      // 旧入力 03752b3: 7ca1046798318c2c:30994f6ea692aa58:6550ca81b0a1e68c。C OFFの世界線差は docs/OU_LOCAL_SEATS_20261231.md。
      // 飛騨・豊前・筑後3局地、2当主の追加。旧奥羽入力 24c2995: 1c0428c8f2e12223:5c29884748bb3ced:c855a3281bab83cc（独立再現）。
      // 西方5局地・4勢力・5人物追加（2026-12-31 06:42 JSTオーナー承認）。直前 main 980cf38f の全国入力を独立再現。
      // 旧全国: 2ed2a115a979e2d8:7ed066c43fa91066:2f31a9c5fc3e10f1。既定の背骨・必須・旧93地域の月末支配は不変。
      // 背景12面・8局地・7勢力・4人物を追加（2026-12-31 07:11 JSTオーナー指示）。旧 #399 全国固定hashを独立再現。
      // 旧全国: 6392a7142e6683ce:72c685c9a5b0c109:ce0f42c9f2508243。既定の背骨・必須合格IDは不変、上総22地域月差を別記。
      // 神辺城局地1件（2026-12-31 09:56 JSTオーナー承認）。旧118地域固定hashを独立再現し、全国のみ再採取。
      // 山吹局地（2026-12-31 11:42 JSTオーナー承認）。旧119地域hashを独立再現: c4cff8d36dfc5401:b3042dbb0b434b6f:7b71ee6f1aaa2776。
      // 因幡・壱岐の局地2件（2026-12-31 11:53 JSTオーナー承認）。旧120地域hashを再現: f5b7aa5add697420:9476d51b962a6113:dc2235058aa1ada5。
      // #431 箕輪長野1家の通常化（2026-12-31 14:07 JST オーナー再採取承認）。旧入力のstub復元で年代記・判断・状態が完全一致。
      // 旧 f5b7aa5add697420:8c064fb0fa8c1f4f:ee44e01569a4a62d。旧フラグOFF対照で839地域月差を確認し、基準を新入力で固定する。
      // #421 伊豆―相模辺（箱根峠）へ crossings: "pass" を付与。旧フラグOFFでは年代記・判断ログ不変（b35ad9e421768485:d4f95a37a3531324）、
      // 期末状態ハッシュのみ crossings 追加分（36dd15d133c96aa5 → 41d92aee254cb7f3）で変化。
      // #450 伊賀・隠岐の局地2件（2027-01-01 JST オーナー再採取承認）。直前122地域hashを独立再現。
      // 年代記不変、判断ログ・期末状態のみ新入力由来。
      // #448 後継者12名（2027-01-01 JST）。12名と松平の家の登録1件を除いた盤面は旧入力と完全一致し、旧値は b35ad9e421768485:3d68731fa021e27a:84cc0d81d3c8e68c。
      // 当主が空いていた由良・南部・蘆名に後継が立ち、年代記・判断ログ・期末状態が変わる。
      // #430 残存仮勢力20家を一括通常化（2027-01-02 JST オーナー承認）。旧値は e309aa3fd66bad6e:b9db94de85c0f2d2:a88a3684abff2814。
      // 既定（層C ON）では全124地域・266か月で地域支配・生死・当主・背骨（16/43）ともに差0。
      // #448/#503 織田・森の1558年生3名（2027-01-02 JST）。旧値は 5f92f69de5f539ca:5c99b86b742dd77b:4441bd7d80ccd3ad。
      // 判断ログ（5c99b86b742dd77b）と3名を除いた期末状態（4441bd7d80ccd3ad）は旧値と完全一致。年代記は1573-01の成人後に追加3名の忠誠 state_diffs のみが加わる。
      // #430 土佐（岡豊・本山各20%保存分割・隣接・初期war、C-1承認）と REGION_SCALE_INCOME=3000 既定化（2027-01-02 JST）。
      // 全フラグOFF（REGION_SCALE_INCOME=0）では年代記ハッシュ不変（07cf6c146cbdce4f）、判断ログ・期末状態のみ旧 5c99b86b742dd77b:224698cf63471799 から更新。
      // #384 三法師の母（仮の人物、生年不明の未成年）と三法師の出生予定を追加（2027-01-02 JST）。旧値は 07cf6c146cbdce4f:be780fc4bc2a3670:4e069365440017c2。
      // 年代記・判断ログは不変で、足した母・婚姻・出生予定を除くと期末状態も旧値と完全一致する。
      // #448/#503 前田利家（1560-05 浪人・尾張）を追加（2027-01-02 JST）。maeda-toshiie を除くと旧値 07cf6c146cbdce4f:be780fc4bc2a3670:440a56c6835b139d と完全一致。
      // 判断ログ（be780fc4bc2a3670）は不変。年代記は 1717→1720（1560-05 の service_entered ほか）。
      national_1560: '4c43e251ba9aaade:be780fc4bc2a3670:a238d66285cadda3',
      owari_1552: 'eded5c65ea8bd9dd:893bccf111a021d0:9faede20bf3c7df4',
      okehazama: 'bb47ef2e91f148dc:a3de4aeb83f564b9:0e6e36a7e48c8b62',
    };
    // 同盟の提案側の規則（§11-93）と第三国への侵攻による解消（§11-94）は既定1なので切り、
    // 浸透の閾値は §11-96 で変える前の 120、後方からの合力（§11-98）・守る側の援軍（§11-99）・本領の抵抗（§11-106）、
    // e4-0.37 で既定化した人物調略の門・敗戦時非参戦軽減・交戦時浸透加点・本領抵抗記憶、
    // e4-0.39 で既定化した支配交代後の浸透冷却、e4-0.41 で既定化した敵対の冷却期間、
    // e4-0.42 で既定化した相互和睦・無領勢力の離散、e4-0.43 の新領の援軍準備、
    // e4-0.44 で既定化した理由のない出兵への減点・上洛の要請、
    // e4-0.45 で既定化した守将の同月別地域重複制限、
    // e4-0.46 で既定化した攻囲（最小1・比率75）・role=wife の非戦闘化、
    // e4-0.47 で既定化した当主統率による組織掌握上限（200%）、
    // e4-0.48 で既定化した籠城の兵糧、
    // e4-0.49 で既定化した和睦の持続（PEACE_HOLDS）、
    // e4-0.54 で既定化した攻め返してこない交戦相手への加点、
    // e4-0.55 で既定化した支配獲得時の余り兵帰還・攻囲中浸透の守備残置・上洛要請の目的地継続と浸透適用、
    // e4-0.56 で既定化した代替わり後の家の分裂は採用前の無効にして比べる
    const cfg = new IncidentConfig({
      ALLIANCE_MUTUAL_MOTIVE: 0, ALLIANCE_REFUSAL_MEMORY: 0, ALLIANCE_THIRD_PARTY_DISSOLUTION: 0,
      INFILTRATION_THRESHOLD: 120, REAR_LEVY_ENABLED: 0, DEFENSE_RELIEF_ENABLED: 0, SEAT_RESIST_ENABLED: 0,
      INTRIGUE_PERSON_GATE: 0, LOYALTY_DEFEAT_BYSTANDER_RELIEF_PERCENT: 0,
      INFILTRATION_WAR_BONUS: 0, INFILTRATION_RESIST_MEMORY: 0,
      INFILTRATION_CONTROL_COOLDOWN_MONTHS: 0, HOSTILE_SOFTEN_MONTHS: 0,
      MUTUAL_PEACE: 0, LANDLESS_DISPERSAL_MONTHS: 0, PREPARED_RELIEF_ENABLED: 0,
      UNMOTIVATED_INVASION_PENALTY: 0, PASSAGE_REQUEST: 0, DEFENDER_SINGLE_REGION_ENABLED: 0,
      SIEGE_MONTHS: 0, SIEGE_GARRISON_RATIO: 0, NON_COMBATANT_WIFE_ENABLED: 0, LORD_COMMAND_CAP_PERCENT: 0,
      SIEGE_SUPPLY_ENABLED: 0, PEACE_HOLDS: 0, THEATER_CORPS_ENABLED: 0, REGION_SCALE_INCOME: 0,
      INFILTRATION_WAR_YEAR_BONUS: 0,
      CONQUEST_RETURN_EXCESS: 0, SIEGE_INFILTRATION_GARRISON: 0,
      PASSAGE_REQUEST_DESTINATION: 0, PASSAGE_REQUEST_INFILTRATION: 0, HOUSE_SPLIT: 0,
    });
    expect([cfg.HOUSE_CONSENT_ENABLED, cfg.AGING_ENABLED, cfg.TENURE_AUTHORITY_ENABLED]).toEqual([0, 0, 0]);
    const h = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);
    // 固定ハッシュは 1573-12 までの盤面で採取した値。期間延長分（#448）は走らせない。
    const accepted = structuredClone(national) as State;
    accepted.period.end = [1573, 12];
    const worlds: [string, unknown][] = [
      ['national_1560', accepted], ['owari_1552', owariData], ['okehazama', okehazamaData],
    ];
    for (const [name, w] of worlds) {
      const e = new IncidentEngine(w as State, { amplitude: 0, worldSeed: 0, config: cfg });
      e.run();
      expect(`${h(e.chronicle)}:${h(e.decisionLog)}:${canonicalStateHash(e.state).slice(0, 16)}`, name).toBe(baseline[name]);
    }
  }, 600_000);
});
