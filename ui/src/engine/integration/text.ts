/** 年代記・標本・ダイジェストで共通に使う日本語の表記。 */
import type { Incident, Intervention, State, StateDiff } from '../incident/index.ts';
import { WORLD } from './world.ts';

const REGIONS: Record<string, string> = {
  'kaga-enuma-local': '江沼東組（仮説）', 'kaga-nomi-local': '能美南組（仮説）',
  'kaga-local-hypothesis': '大聖寺（仮説）',
  kiyosu:'清洲',iwakura:'岩倉',nagoya:'那古野',suemori:'末森',shobata:'勝幡',inuyama:'犬山',narumi:'鳴海',ogawa:'緒川',
  suruga: '駿河', mikawa: '三河', owari: '尾張', mino: '美濃',
  kai: '甲斐', shinano_south: '南信濃', shinano_north: '北信濃', echigo: '越後', kozuke: '上野', kozuke_west: '西上野', kozuke_north: '北上野', kozuke_east: '東上野', sagami: '相模',
  settsu_akutagawa: '芥川周辺', yamato_shigisan: '信貴山周辺',
  noto_nanao: '七尾周辺', etchu_matsukura: '松倉周辺',
  ise_south: '多気谷', shima_tashiro: '田城周辺',
  omi_north: '北近江', omi_south: '南近江', echizen: '越前', wakasa: '若狭',
  tosa_okou: '岡豊周辺', tosa_motoyama: '本山周辺', tosa_aki: '安芸城周辺', tosa_nakamura: '中村周辺',
  iyo_yuzuki: '湯築周辺', iyo_kurose: '黒瀬周辺', iyo_jizogatake: '地蔵嶽周辺',
  sanuki_amagiri: '天霧周辺', sanuki_sogo: '十河周辺', awa_shozui: '勝瑞周辺',
  satsuma_uchijo: '鹿児島内城周辺',
  oosumi_kouyama: '高山城周辺',
  hyuga_obi: '飫肥周辺',
  hyuga_miyakonojo: '都城周辺',
  bungo_funai: '府内周辺',
  chikuzen_gakuzan: '岳山城周辺',
  hizen_saga: '佐嘉周辺',
  hizen_omura: '大村周辺',
  hizen_hirado: '平戸周辺',
  higo_hitoyoshi: '人吉周辺',
  dewa_yonezawa: '米沢城周辺',
  dewa_yamagata: '山形城周辺',
  mutsu_kurokawa: '黒川城周辺',
  mutsu_miharu: '三春城周辺',
  mutsu_odaka: '小高城周辺',
  mutsu_sannohe: '三戸城周辺',
  dewa_hiyama: '檜山城周辺',
  dewa_numadate: '沼館城周辺',
  hida_hagiwara: '萩原周辺',
  buzen_myokendake: '妙見岳城周辺',
  chikugo_takao: '鷹尾城周辺',
  tamba_kuroi: '黒井城周辺',
  harima_tatsuno: '龍野古城周辺',
  bizen_tenjinyama: '天神山城周辺',
  bitchu_tsurukubi: '成羽鶴首城周辺',
  hoki_kawaoka: '河岡周辺',
  bingo_kannabe: '神辺城周辺',
  iwami_yamabuki: '山吹城周辺',
  inaba_fuse_tenjin: '布施天神山城周辺', iki_tateishi: '立石周辺',
  iga_momochi: '百地砦周辺', oki_kounoo: '国府尾城周辺',
  izumi: '和泉', kii: '紀伊', tajima: '但馬', mimasaka: '美作', iki: '壱岐', tsushima: '対馬',
  izu: '伊豆', ise_north: '北伊勢', iga: '伊賀', sado: '佐渡', oki: '隠岐', tango: '丹後',
  izumi_kishiwada: '岸和田城周辺',
  kii_kameyama: '亀山城周辺',
  tajima_konosumiyama: '此隅山城周辺',
  mimasaka_takada: '高田城周辺',
  tsushima_kaneishi: '金石屋形周辺',
  ise_north_kanbe: '神戸城周辺',
  sado_hamochi: '羽茂城周辺',
  tango_fuchu: '丹後府中周辺',
  tamba: '丹波', harima: '播磨', bizen: '備前', aki: '安芸', suo: '周防', nagato: '長門', izumo: '出雲',
  bingo: '備後', iwami: '石見', hoki: '伯耆', inaba: '因幡', bitchu: '備中', tosa: '土佐', iyo: '伊予',
  awa: '阿波', sanuki: '讃岐', awaji: '淡路', satsuma: '薩摩', oosumi: '大隅', hyuga: '日向', buzen: '豊前',
  bungo: '豊後', chikuzen: '筑前', chikugo: '筑後', hizen: '肥前', higo: '肥後', mutsu: '陸奥', dewa: '出羽',
  etchu: '越中', noto: '能登', kaga: '加賀', hida: '飛騨', hitachi: '常陸', shimotsuke: '下野',
  shimousa: '下総', kazusa: '上総', awa_boso: '安房', musashi: '武蔵', yamashiro: '山城', kawachi: '河内',
};
const FACTION_NAMES: Record<string, string> = {
  'kaga-enuma-east': '江沼東組（仮説）', 'kaga-nomi-south': '能美南組（仮説）',
  'kaga-ikki': '加賀一揆（仮説）',
  oda_yamato:'清洲織田',oda_ise:'岩倉織田',shiba:'斯波',mizuno:'水野',
  mori: '毛利', amago: '尼子', miki: '三木（姉小路）', tajiri: '田尻',
  'yukawa-hidaka': '日高湯河',
  'yamana-tajima': '但馬山名',
  'miura-mimasaka': '美作三浦',
  'so-tsushima': '対馬宗',
  'kanbe-ise': '神戸',
  'honma-hamochi': '羽茂本間',
  'isshiki-tango': '丹後一色',
  'yamana-inaba': '因幡山名', 'tateishi-iki': '立石（壱岐）',
  'momochi-iga': '喰代百地', 'oki-kounoo': '隠岐（国府尾）',
  akai: '赤井（黒井）', 'akamatsu-tatsuno': '龍野赤松', uragami: '浦上（宗景）', mimura: '三村',
  oda: '織田', imagawa: '今川', saito: '斎藤', matsudaira: '松平', takeda: '武田', hojo: '北条',
  kitabatake: '北畠', kuki: '九鬼', miyoshi: '三好',
  azai: '浅井', asakura: '朝倉', rokkaku: '六角', 'wakasa-takeda': '若狭武田',
  'hatakeyama-noto': '能登畠山', 'hatakeyama-kawachi': '河内畠山', shiina: '椎名', uesugi: '越後長尾',
  shimazu: '島津', 'shimazu-hoshu': '豊州島津', hongo: '北郷', kimotsuki: '肝付', sagara: '相良',
  otomo: '大友', munakata: '宗像', ryuzoji: '龍造寺', omura: '大村', matsura: '松浦',
  date: '伊達', mogami: '最上', ashina: '蘆名', tamura: '田村', soma: '相馬', nanbu: '南部', 'ando-hiyama': '檜山安東', onodera: '小野寺',
  satake: '佐竹', yuki: '結城', chiba: '千葉', 'ota-iwatsuki': '岩付太田', satomi: '里見',
  'nagano-minowa': '箕輪長野',
  chosokabe: '長宗我部', motoyama: '本山', 'aki-tosa': '安芸', 'tosa-ichijo': '土佐一条',
  kono: '河野', 'saionji-iyo': '西園寺', 'utsunomiya-iyo': '伊予宇都宮', 'kagawa-sanuki': '香川',
  'oda-hitachi': '常陸小田', nasu: '那須', yura: '由良', numata: '沼田', narita: '成田',
};

export const regionLabel = (id: string | null | undefined) => (id ? REGIONS[id] ?? id : '所在不明');

/** 人物名と仮勢力を引ける状態（標本の要約でもよい）。 */
type Named = {
  persons: Record<string, { name?: string }>;
  factions?: Record<string, { name?: string; stub?: unknown; head?: string | null }>;
  /** 名跡継承による表示名の切替に使う。無い状態（標本の要約など）は静的な名前に落とす。 */
  lineage?: { memberships?: { person: string; house: string; from?: number | null; to?: number | null }[] };
  current_month?: number | null;
};

/**
 * 家 → 勢力の表示名。当主の所属のうち、その月に有効で `from` が最も新しいものの家がここにあれば、その名前を使う。
 * 表示用のメタデータで、史実の主張ではない（STR-02、Issue #87、§11-33）。
 */
export const HOUSE_FACTION_NAMES: Record<string, string> = {
  'nagao-fuchu-house': '越後長尾',
  'uesugi-house': '上杉',
};

function houseDisplayName(id: string, state?: Named): string | null {
  const month = state?.current_month;
  const head = state?.factions?.[id]?.head;
  const memberships = state?.lineage?.memberships;
  if (month == null || !head || !memberships) return null;
  let best: { house: string; from: number } | null = null;
  for (const m of memberships) {
    if (m.person !== head) continue;
    const from = m.from ?? -Infinity;
    if (from > month || (m.to != null && m.to < month)) continue;
    if (!best || from > best.from) best = { house: m.house, from };
  }
  return best ? HOUSE_FACTION_NAMES[best.house] ?? null : null;
}

const INDEPENDENT = 'fac_ind_';
export const isIndependent = (id: string | null | undefined): id is string => !!id?.startsWith(INDEPENDENT);

const isStubIn = (id: string | null | undefined, state?: Named): boolean =>
  !!id && state?.factions?.[id]?.stub != null;

/** 「（仮）」を含まない名前。独立勢力（fac_ind_<人物ID>）は「<人物名>方」で、内部 ID は画面に出さない。 */
function bareLabel(id: string | null | undefined, state?: Named): string {
  if (!id) return 'なし';
  const byHouse = houseDisplayName(id, state);
  if (byHouse) return byHouse;
  if (isStubIn(id, state)) return state!.factions![id!].name ?? FACTION_NAMES[id!] ?? id!;
  if (!isIndependent(id)) return FACTION_NAMES[id] ?? id;
  const pid = id.slice(INDEPENDENT.length);
  const name = state?.persons[pid]?.name ?? WORLD.persons[pid]?.name;
  return name ? `${name}方` : '独立勢力';
}

/** 仮勢力は色に頼らず「（仮）」で分かるようにする。 */
const stubMark = (id: string | null | undefined, state?: Named) => (isStubIn(id, state) ? '（仮）' : '');

export const factionLabel = (id: string | null | undefined, state?: Named) =>
  `${bareLabel(id, state)}${stubMark(id, state)}`;

/** 「織田家」「上杉家（仮）」。独立勢力には「家」を付けない。 */
export const factionFullLabel = (id: string | null | undefined, state?: Named) => {
  if (isIndependent(id)) return factionLabel(id, state);
  const name = bareLabel(id, state);
  // 仮勢力の名前には「家」まで含むものがある
  return `${name}${name.endsWith('家') ? '' : '家'}${stubMark(id, state)}`;
};

/** 片方の世界線にしかない独立勢力は「未成立」。 */
export const factionStatusLabel = (state: Pick<State, 'factions'>, id: string) => {
  const faction = state.factions[id];
  return !faction ? '未成立' : faction.exists ? '存続' : '断絶';
};

export const personLabel = (state: Named, id: string | null | undefined) =>
  (id ? state.persons[id]?.name ?? id : '不明');

export const monthLabel = (index: number) => `${Math.floor((index - 1) / 12)}-${String(((index - 1) % 12) + 1).padStart(2, '0')}`;

export const KIND_LABELS: Record<string, string> = {
  lord_killed:'主殺し',nominal_restrained:'自制',nominal_refuge:'寄寓',house_absorbed:'吸収',house_usurped:'簒奪',
  battle: '合戦', person_died: '死亡', faction_extinct: '勢力断絶', control_changed: '支配変化',
  invasion_launched: '出陣', retreat: '撤退', succession: '継承', abdication: '生前譲渡', authority_transferred: '実権移行', supply_exhausted: '兵站切れ', foraging: '現地調達',
  siege_surrendered: '開城', siege_lifted: '囲みの解除', siege_base_turned: '囲まれた城の家臣の寝返り',
  intervention: '手入れ', intent_rejected: '出陣見送り', conflict_resolved: '作戦競合の解消',
  person_born: '誕生', birth_cancelled: '出生の取り消し',
  succession_unknown: '後継不明', succession_pending_birth: '出生待ちの摂政',
  alliance_formed: '同盟成立', alliance_rejected: '同盟不成立', alliance_dissolved: '同盟解消',
  alliance_broken: '盟約破棄', faction_dispersed: '勢力離散',
  defection_succeeded: '離反', defection_failed: '離反未遂',
  intrigue_succeeded: '調略成功', intrigue_failed: '調略失敗', intrigue_exposed: '調略発覚',
  infiltration_started: '浸透開始', infiltration_progressed: '浸透進展', infiltration_stalled: '浸透停滞',
  infiltration_exposed: '浸透発覚', infiltration_completed: '浸透完了', infiltration_resisted: '浸透不成立', infiltration_aborted: '浸透中断',
  infiltration_retargeted: '浸透対象変更',
  vassal_independence: '自立', loyalty_wavered: '忠誠の揺らぎ', relation_changed: '関係の変化', service_entered: '仕官',
  rebellion_succeeded: '謀反', rebellion_failed: '謀反失敗', rebellion_reconciled: '謀反の和解',
};

/** intent_rejected は outcome.kind で行動を分ける（侵攻は kind なし）。 */
const REJECTED_LABELS: Record<string, string> = {
  invasion: '出陣見送り', defection: '離反見送り', intrigue: '調略見送り', infiltration: '浸透見送り',
  vassal_independence: '自立見送り', rebellion: '謀反見送り',
  withdraw: '撤収見送り', relation: '関係変更見送り', intervention: '手入れ見送り',
};

export const RELATION_LABELS: Record<string, string> = {
  war: '交戦', alliance: '同盟', subordinate: '従属', truce: '停戦', hostile: '敵対',
};

const ROLE_LABELS: Record<string, string> = {
  head: '当主', retainer: '家臣', former_head: '先代当主', deceased: '故人', de_facto_leader: '実権者', house_authority: '家中権力者',
  exiled: '亡命',
};

const PHASE_LABELS: Record<string, string> = {
  active: '進行中', completed: '完了', aborted: '中断', exposed: '発覚',
  marching: '進軍中', occupying: '占領中', besieging: '攻囲中', retreating: '撤退中', retreated: '撤退済み',
};

export const OUTCOME_LABELS: Record<string, string> = {
  attacker_victory: '攻撃側の勝利', defender_victory: '守備側の勝利', stalemate: '引き分け',
};

export const REASON_LABELS: Record<string, string> = {
  battle: '戦死', wipeout: '全滅に伴う戦死', intervention: '手入れによる死亡', illness: '病死',
  rebellion: '謀反による死亡', lord_killed: '家臣による殺害',
};

export const STAT_LABELS: Record<string, string> = {
  ambition: '野心', leadership: '統率', valor: '武勇', intellect: '知略', politics: '政治', loyalty: '忠誠',
  vitality: '丈夫さ',
};

export const FIELD_LABELS: Record<string, string> = {
  population: '人口', kokudaka: '石高', devastation: '荒廃', garrison: '守備兵', mobilizable_troops: '動員可能兵',
  supply_stock: '備蓄兵糧', treasury_supply: '蔵の兵糧', maintainable_troops: '維持可能兵', exhaustion: '疲弊',
  troops_active: '作戦兵力', supply_carried: '携行兵糧', siege_months: '攻囲月数',
  faction: '所属', role: '立場', subverted_by: '調略元', controller: '支配', occupier: '占領者',
  occupation_months: '占領月数', occupying_campaign_id: '占領作戦', active_campaign_id: '出陣中の作戦',
  phase: '状況', progress: '進捗', months_active: '経過月数', target_faction: '対象勢力', last_incident_id: '直近の記録',
  dispersed_troops: '離散兵', dispersed_garrison: '離散した守備兵', dispersed_mobilizable: '離散した動員兵',
  dispersed_supply: '失った兵糧',
  overlord: '宗主', home_region: '本拠', seat_region: '本領', head_changed_month: '当主交代の月',
  head_change_incident_id: '当主交代の記録', independent_since_month: '自立の月',
  relief_preparation: '新領の援軍準備', late_base: '死んだ家臣の地盤',
  mortality_load: '病の積算', mortality_limit: '寿命の限度', favored_heir: '寵愛する後継',
  leadership_head_changed_month: '指導者交代の月', leadership_head_change_incident_id: '指導者交代の記録',
  abdication_progress: '生前譲渡の進捗', retainer_burden_progress: '家臣団の負担の積算', de_facto_leader: '実権者', authority_transferred_month: '実権移行の月',
  authority_transfer_incident_id: '実権移行の記録',
  head: '当主', heirs: '後継候補', location: '所在',
};

/** 作戦・浸透の ID（cmp-月-勢力-地域）。独立勢力を含むときだけ読み替える。 */
function operationLabel(prefix: string, id: string, state?: Named): string {
  const match = /^[a-z]+-\d+-(.+)-([^-]+)$/.exec(id);
  if (!id.includes(INDEPENDENT)) return `${prefix} ${id}`;
  return match ? `${prefix} ${factionLabel(match[1], state)}→${regionLabel(match[2])}` : prefix;
}

const text = (v: string | string[] | null | undefined) => (typeof v === 'string' ? v : null);

/** 1件の出来事の要約（命名を使わない生成名）。 */
export function incidentTitle(incident: Incident, named: Named): string {
  // 出来事の月の勢力名で書く（最終状態を渡されても名跡継承の前後が合う）
  const state: Named = { persons: named.persons, factions: named.factions, lineage: named.lineage, current_month: incident.month_index };
  const { kind, outcome } = incident;
  const region = regionLabel(incident.region_id);
  const role = (key: string) => text(incident.roles[key]);
  const faction = (key: string) => factionLabel(role(key), state);
  const person = (key: string) => personLabel(state, role(key));
  // 支配勢力のいない地域の守り手は勢力を持たない
  const defender = () => (role('defender') ? faction('defender') : '在地の守兵');
  const intrigueTarget = () => (role('target_kind') === 'person' ? person('target') : regionLabel(role('target')));
  switch (kind) {
    case 'battle':
      return `${region}の合戦（${faction('attacker')}対${defender()}・${OUTCOME_LABELS[String(outcome.battle_outcome)] ?? '結果不明'}${
        typeof outcome.attacker_losses === 'number' ? `・損害 ${outcome.attacker_losses}/${outcome.defender_losses}` : ''}）`;
    case 'person_born':
      return `${person('person')}の誕生`;
    case 'person_died':
      return `${person('person')}の${REASON_LABELS[String(outcome.reason)] ?? '死亡'}`;
    case 'faction_extinct':
      return `${factionFullLabel(role('faction'), state)}の断絶`;
    case 'faction_dispersed':
      return `${factionFullLabel(role('faction'), state)}の離散`;
    case 'succession_unknown':
    case 'succession_pending_birth':
      return `${factionFullLabel(role('faction'), state)}の${KIND_LABELS[kind]}`;
    case 'lord_killed': return `${faction('host')}の主殺し（${person('head')}）`;
    case 'nominal_restrained': return `${faction('host')}が主殺しを思いとどまる`;
    case 'nominal_refuge': return `${faction('faction')}が${faction('host')}に寄寓`;
    case 'house_absorbed': return `${faction('attacker')}が${faction('defender')}を吸収`;
    case 'house_usurped': return `${faction('attacker')}が${faction('defender')}の領地を簒奪`;
    case 'control_changed':
      return `${region}の支配変化${incident.state_diffs.filter((d) => d.path.endsWith('.controller'))
        .map((d) => `（${factionLabel(d.before as string | null, state)}→${factionLabel(d.after as string | null, state)}）`).join('')}`;
    case 'invasion_launched':
      return `${faction('attacker')}が${region}へ出陣`;
    case 'service_entered': return `${person('person')}が${faction('faction')}に仕官（${region}）`;
    case 'retreat':
      return `${faction('attacker')}の撤退（${region}）`;
    case 'authority_transferred':
      return `${factionFullLabel(role('faction'), state)}の実権移行: ${person('predecessor')} → ${person('successor')}${outcome.reason ? '（後見）' : ''}`;
    case 'abdication':
      return `${factionFullLabel(role('faction'), state)}の家督譲渡: ${person('predecessor')} → ${person('successor')}`;
    case 'succession':
      return `${factionFullLabel(role('faction'), state)}の継承: ${person('successor')}`;
    case 'siege_surrendered':
      return `${region}の開城（${defender()}対${faction('attacker')}）`;
    case 'siege_base_turned':
      return `${region}の${person('person')}が${faction('attacker')}に付く`;
    case 'siege_lifted':
      return `${faction('attacker')}が${region}の囲みを解く`;
    case 'supply_exhausted':
      return `${faction('attacker')}の兵站切れ`;
    case 'foraging':
      return `${faction('attacker')}の現地調達（${region}・調達 ${outcome.foraged}・損失 ${outcome.lost}）`;
    case 'alliance_formed':
    case 'alliance_rejected':
    case 'alliance_dissolved':
    case 'alliance_broken': {
      const pair = incident.roles.factions;
      const names = Array.isArray(pair) ? pair.map((f) => factionLabel(f, state)).join('と') : '不明';
      return `${names}の${KIND_LABELS[kind]}`;
    }
    case 'relation_changed': {
      const pair = incident.roles.factions;
      const names = Array.isArray(pair) ? pair.map((f) => factionLabel(f, state)).join('と') : '不明';
      const relation = outcome.relation ? RELATION_LABELS[String(outcome.relation)] ?? '不明' : '解消';
      return `${names}の${KIND_LABELS[kind]}（${relation}）`;
    }
    case 'defection_succeeded':
      return outcome.mode === 'independence'
        ? `${person('person')}の独立（${faction('faction')}から・${region}）`
        : outcome.mode === 'house_split' ? `${person('person')}の自立（代替わり後の${faction('faction')}から・${region}）`
        : `${person('person')}の離反（${faction('faction')}→${faction('target_faction')}）`;
    case 'vassal_independence':
      return `${faction('faction')}の自立（${faction('overlord')}から・${region}）`;
    case 'loyalty_wavered':
      return `${person('person')}の忠誠の揺らぎ（${faction('faction')}・忠誠 ${outcome.loyalty}）`;
    case 'rebellion_succeeded':
      return `${person('person')}の謀反（${faction('faction')}・${person('head')}を${
        outcome.fate === 'killed' ? '討つ' : outcome.destination
          ? `追放し${factionLabel(String(outcome.destination), state)}へ` : '追放'}）`;
    case 'rebellion_failed':
      return `${person('person')}の謀反失敗（${faction('faction')}・${
        outcome.fate === 'killed' ? '討ち死に' : `${factionLabel(String(outcome.destination), state)}へ逃亡`}）`;
    case 'rebellion_reconciled':
      return `${person('person')}の謀反は和解（${faction('faction')}）`;
    case 'defection_failed':
      return `${person('person')}の離反未遂（${faction('faction')}）`;
    case 'intrigue_succeeded':
    case 'intrigue_failed':
    case 'intrigue_exposed':
      return `${faction('actor')}の${KIND_LABELS[kind]}（${intrigueTarget()}）`;
    case 'infiltration_started':
    case 'infiltration_progressed':
    case 'infiltration_stalled':
    case 'infiltration_exposed':
    case 'infiltration_completed':
    case 'infiltration_resisted':
    case 'infiltration_aborted':
    case 'infiltration_retargeted':
      return `${faction('actor')}の${KIND_LABELS[kind]}（${region}${
        kind === 'infiltration_progressed' ? `・進捗 ${outcome.progress}` : ''}）`;
    case 'intent_rejected': {
      const action = String(outcome.kind ?? 'invasion');
      const who = action === 'invasion' ? faction('attacker')
        : action === 'defection' || action === 'rebellion' ? person('person')
        : ['vassal_independence', 'withdraw', 'relation', 'intervention'].includes(action) ? faction('faction')
        : faction('actor');
      const where = action === 'intrigue' ? intrigueTarget() : incident.region_id ? region : null;
      return `${who}の${REJECTED_LABELS[action] ?? '行動見送り'}${where ? `（${where}）` : ''}`;
    }
    default:
      return `${KIND_LABELS[kind] ?? kind}${incident.region_id ? `（${region}）` : ''}`;
  }
}

/** 差分の値の表記。項目に応じて ID を名前にする。 */
function valueLabel(field: string, value: unknown, state: Named): string {
  if (value === null || value === undefined) return field in STAT_LABELS ? '未設定' : 'なし';
  const s = String(value);
  switch (field) {
    case 'faction': case 'subverted_by': case 'controller': case 'occupier': case 'target_faction': case 'overlord':
      return factionLabel(s, state);
    case 'home_region': case 'seat_region': case 'location': return regionLabel(s);
    case 'favored_heir': case 'head': case 'de_facto_leader': case 'late_base': return state.persons[s]?.name ?? s;
    case 'head_changed_month': case 'leadership_head_changed_month': case 'authority_transferred_month': case 'independent_since_month': return monthLabel(Number(value));
    case 'relief_preparation': {
      const plan = value as NonNullable<State['regions'][string]['relief_preparation']>;
      return `${plan.phase === 'acquired' ? '取得' : '準備開始'}（${monthLabel(plan.since_month)}）`;
    }
    case 'head_change_incident_id': case 'leadership_head_change_incident_id': case 'authority_transfer_incident_id': return 'あり';
    case 'abdication_progress': {
      const { load, limit } = value as NonNullable<State['factions'][string]['abdication_progress']>;
      return `${load} / ${limit}`;
    }
    case 'retainer_burden_progress': {
      const { load } = value as NonNullable<State['factions'][string]['retainer_burden_progress']>;
      return `${load} / 100`; // 限度は定数（§11-84）
    }
    case 'role': return ROLE_LABELS[s] ?? s;
    case 'phase': return PHASE_LABELS[s] ?? s;
    case 'occupying_campaign_id': case 'active_campaign_id': return operationLabel('作戦', s, state);
    default: return s;
  }
}

/** state_diffs の before / after がオブジェクトになる区分の要約。 */
function recordLabel(path: string, record: any, state: Named): string {
  if (path === 'relations') {
    return `${record.between.map((f: string) => factionLabel(f, state)).join('と')} ${RELATION_LABELS[record.kind] ?? record.kind}`;
  }
  if (path === 'lineage.memberships') {
    const house = String(record.house);
    const name = house.startsWith('house_ind_')
      ? factionLabel(`${INDEPENDENT}${house.slice('house_ind_'.length)}`, state)
      : `${bareLabel(house.replace(/^house[-_]/, ''), state)}家`;
    return `${state.persons[record.person]?.name ?? record.person} ${name}（${
      record.from === null || record.from === undefined ? '' : monthLabel(record.from)}〜${
      record.to === null || record.to === undefined ? '' : monthLabel(record.to)}）`;
  }
  if (path.startsWith('infiltrations.')) {
    return `${factionLabel(record.actor, state)}→${regionLabel(record.target_region)} ${
      PHASE_LABELS[record.phase] ?? record.phase}・進捗 ${record.progress}`;
  }
  const fid = path.split('.')[1];
  return `${factionFullLabel(fid, state)}（当主 ${state.persons[record.head]?.name ?? '不在'}）`;
}

/** 手入れの記録（state_diffs）の表記。path は「区分.対象.項目」。 */
export function diffLabel({ path, before, after }: StateDiff, state: Named): string {
  const parts = path.split('.');
  const [section, id] = parts;
  const field = parts[parts.length - 1];
  if (field === 'heirs') {
    const names = (v: unknown) => (Array.isArray(v) && v.length
      ? v.map((pid) => personLabel(state, pid)).join('・') : 'なし');
    return `${factionFullLabel(id, state)} ${FIELD_LABELS.heirs} ${names(before)} → ${names(after)}`;
  }
  if ([before, after].some((v) => v !== null && typeof v === 'object')) {
    const head = path === 'relations' ? '関係' : path === 'lineage.memberships' ? '家の所属'
      : section === 'infiltrations' ? '浸透' : '勢力';
    const side = (v: unknown) => (v === null ? 'なし' : recordLabel(path, v, state));
    return `${head} ${side(before)} → ${side(after)}`;
  }
  const target = section === 'persons' ? personLabel(state, id) : section === 'regions' ? regionLabel(id)
    : section === 'factions' ? factionFullLabel(id, state)
      : operationLabel(section === 'infiltrations' ? '浸透' : '作戦', id, state);
  return `${target} ${STAT_LABELS[field] ?? FIELD_LABELS[field] ?? field} ${
    valueLabel(field, before, state)} → ${valueLabel(field, after, state)}`;
}

/** 手入れ1件の表記。before があれば変更前後を併記する。 */
export function interventionLabel(
  iv: Intervention, state: Named, before?: unknown,
): string {
  const change = (value: unknown, word: (v: unknown) => unknown = (v) => v ?? '未設定') =>
    (before === undefined ? `→ ${word(value)}` : `${word(before)} → ${word(value)}`);
  if (iv.kind === 'kill_person') return `${monthLabel(iv.month_index)} 投入: ${personLabel(state, iv.person_id)}を死亡させる`;
  if (iv.kind === 'set_stat') {
    return `${monthLabel(iv.month_index)} 投入: ${personLabel(state, iv.person_id)} ${STAT_LABELS[iv.stat!] ?? iv.stat}(${iv.stat}) ${
      change(iv.value, (v) => v ?? (iv.stat === 'vitality' ? 50 : '未設定'))}`;
  }
  if (iv.kind === 'set_relation') {
    // before は差分のオブジェクト（{between, kind}）か、関係なしの null
    const word = (v: unknown) => {
      const kind = typeof v === 'object' && v !== null ? (v as { kind: string }).kind : v as string | null;
      return kind ? RELATION_LABELS[kind] ?? kind : 'なし';
    };
    return `${monthLabel(iv.month_index)} 投入: ${iv.between!.map((f) => factionLabel(f, state)).join('と')}の関係 ${
      change(iv.relation, word)}`;
  }
  const target = iv.target_type === 'region' ? regionLabel(iv.target_id)
    : iv.target_type === 'faction' ? factionFullLabel(iv.target_id, state) : operationLabel('作戦', iv.target_id!, state);
  return `${monthLabel(iv.month_index)} 投入: ${target} ${FIELD_LABELS[iv.field!] ?? iv.field} ${change(iv.value)}`;
}

/** 命名の差分1件を「項目: 史実は…、この世界は…」にする。項目は期待値の形から決める。 */
export function formatDiff(expected: unknown, observed: unknown, state: Named): string {
  const word = (v: unknown) => {
    const s = String(v);
    if (isIndependent(s) || isStubIn(s, state)) return factionLabel(s, state);
    return OUTCOME_LABELS[s] ?? state.persons[s]?.name ?? FACTION_NAMES[s] ?? REGIONS[s] ?? WORLD.persons[s]?.name ?? s;
  };
  const e = expected as any;
  const o = observed as any;
  const known = (v: unknown) => (v === null || v === undefined ? '不明' : word(v));
  const differs = (label: string, history: string, here: string) => `${label}: 史実は${history}、この世界は${here}`;
  if (Array.isArray(e)) {
    const list = (v: unknown) => (Array.isArray(v) ? v.map(known).join('・') : known(v));
    return differs('当事者', list(e), list(o));
  }
  if (e?.field !== undefined) {
    const [label, names] = e.field === 'reason' ? ['死因', REASON_LABELS] as const : ['結果', OUTCOME_LABELS] as const;
    const name = (v: unknown) => names[String(v)] ?? known(v);
    return differs(label, name(e.equals), name(o));
  }
  if (e?.successor !== undefined) {
    const person = (v: unknown) => (typeof v === 'string' ? state.persons[v]?.name ?? WORLD.persons[v]?.name ?? v : '不明');
    const actual = o === 'no_succession_record' ? '継承なし'
      : Array.isArray(o) ? o.map((s) => person(s.successor)).join('、') : '不明';
    return differs('継承', `${factionFullLabel(e.faction, state)}を${person(e.successor)}が継ぐ`, actual);
  }
  if (e?.target_person) {
    const actual = o === 'alive' || o === 'no_death_record' ? '生存'
      : Array.isArray(o) ? o.map((d) => `${REASON_LABELS[d.reason] ?? d.reason}（別の経緯）`).join('、') : word(o);
    return differs('結果', `${word(e.target_person)}が戦死`, actual);
  }
  if (e?.exact_regions) return differs('場所', e.exact_regions.map(word).join('・'), (o as unknown[]).map(word).join('・'));
  if (e?.start_month_index !== undefined) {
    return differs('時期', `${monthLabel(e.start_month_index)}〜${monthLabel(e.end_month_index)}`,
      typeof o?.month_index === 'number' ? monthLabel(o.month_index) : '不明');
  }
  if (e?.persons_alive) return differs('前提', '当事者が生きていて敵対', 'そうなっていない');
  const label = OUTCOME_LABELS[String(e)] ? '勝敗' : state.persons[String(e)] ? '人物' : '当事者';
  return differs(label, word(e), word(o));
}
