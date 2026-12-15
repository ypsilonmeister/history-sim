/** 表示用メタデータ。紋・色はすべて本作オリジナル。 */
export interface FactionMeta { name: string; short: string; main: string; accent: string }

export const FACTIONS: Record<string, FactionMeta> = {
  oda_yamato: { name:'清洲織田',short:'清',main:'#874025',accent:'#ffd898' },
  oda_ise: { name:'岩倉織田',short:'岩',main:'#535182',accent:'#efe4ff' },
  shiba: { name:'斯波',short:'斯',main:'#63325b',accent:'#ffefe6' },
  mizuno: { name:'水野',short:'水',main:'#14685f',accent:'#defff4' },
  miyoshi: { name: '三好', short: '三', main: '#704a31', accent: '#fcdf9f' },
  oda: { name: '織田', short: '織', main: '#1d1e24', accent: '#d8b24c' },
  imagawa: { name: '今川', short: '今', main: '#9e242c', accent: '#f5efe2' },
  saito: { name: '斎藤', short: '斎', main: '#244c7c', accent: '#d0d8e4' },
  matsudaira: { name: '松平', short: '松', main: '#1e6b63', accent: '#f4f1e6' },
  takeda: { name: '武田', short: '武', main: '#b3461d', accent: '#f6e7c8' },
  uesugi: { name: '上杉', short: '上', main: '#3d5a8c', accent: '#f2f0e6' },
  hojo: { name: '北条', short: '北', main: '#6b3f86', accent: '#efe3b4' },
  kitabatake: { name: '北畠', short: '畠', main: '#735334', accent: '#fff0d1' },
  kuki: { name: '九鬼', short: '九', main: '#326878', accent: '#e3f2ee' },
  azai: { name: '浅井', short: '浅', main: '#52712f', accent: '#f0f4d9' },
  asakura: { name: '朝倉', short: '朝', main: '#743954', accent: '#ffe8f1' },
  rokkaku: { name: '六角', short: '六', main: '#90691e', accent: '#fff3c5' },
  'wakasa-takeda': { name: '若狭武田', short: '若', main: '#4a5b62', accent: '#e8f2f4' },
  // 九州の仮勢力（Issue #93）
  shimazu: { name: '島津', short: '島', main: '#2b2d42', accent: '#f2e8cf' },
  'shimazu-hoshu': { name: '豊州島津', short: '豊', main: '#4f5d75', accent: '#edf2f4' },
  hongo: { name: '北郷', short: '郷', main: '#3a606e', accent: '#e8f1f2' },
  kimotsuki: { name: '肝付', short: '肝', main: '#7f3328', accent: '#f8e6dc' },
  sagara: { name: '相良', short: '相', main: '#2c6e49', accent: '#edf6ee' },
  otomo: { name: '大友', short: '友', main: '#8c5a18', accent: '#fdf3dc' },
  munakata: { name: '宗像', short: '宗', main: '#5b4b7a', accent: '#f2ecf8' },
  ryuzoji: { name: '龍造寺', short: '龍', main: '#3f6a34', accent: '#edf4e6' },
  omura: { name: '大村', short: '村', main: '#1e5c82', accent: '#e6f2fa' },
  matsura: { name: '松浦', short: '浦', main: '#247380', accent: '#e5f5f7' },
  // 奥羽の仮勢力（Issue #94）。仮の色（本統合で紋と色を決める）
  date: { name: '伊達', short: '伊', main: '#3b4a6b', accent: '#e9edf5' },
  mogami: { name: '最上', short: '最', main: '#8a2f3c', accent: '#f8e7ea' },
  ashina: { name: '蘆名', short: '蘆', main: '#2f5d62', accent: '#e4f0f1' },
  tamura: { name: '田村', short: '田', main: '#6f7a2d', accent: '#f1f4dc' },
  soma: { name: '相馬', short: '馬', main: '#a0522d', accent: '#f9e9de' },
  nanbu: { name: '南部', short: '南', main: '#4b3f72', accent: '#eceaf6' },
  'ando-hiyama': { name: '檜山安東', short: '檜', main: '#205a8c', accent: '#e3eff9' },
  onodera: { name: '小野寺', short: '小', main: '#7a5a1e', accent: '#f6efd9' },
  'hatakeyama-noto': { name: '能登畠山', short: '能', main: '#3f5f4e', accent: '#e6f0ea' },
  shiina: { name: '椎名', short: '椎', main: '#7d4d63', accent: '#f5e8ef' },
  // 全国の仮置き（Issue #127）の仮勢力。仮の色（本統合で紋と色を決める）
  mori: { name: '毛利', short: '毛', main: '#2d7a4a', accent: '#eef3e2' },
  amago: { name: '尼子', short: '尼', main: '#a35f2b', accent: '#f6ead8' },
  // 四国・長宗我部データ統合（Issue #92）の仮勢力8家
  chosokabe: { name: '長宗我部', short: '長', main: '#3c6e47', accent: '#edf4e4' },
  motoyama: { name: '本山', short: '本', main: '#7d5b2b', accent: '#f6edd9' },
  'aki-tosa': { name: '安芸', short: '安', main: '#2f6c82', accent: '#e5f2f5' },
  'tosa-ichijo': { name: '土佐一条', short: '条', main: '#7b3e6b', accent: '#f7e9f3' },
  kono: { name: '河野', short: '河', main: '#2b5876', accent: '#e6eff6' },
  'saionji-iyo': { name: '西園寺', short: '西', main: '#8a4b58', accent: '#f9ebee' },
  'utsunomiya-iyo': { name: '伊予宇都宮', short: '宇', main: '#5a6338', accent: '#f0f2e4' },
  'kagawa-sanuki': { name: '香川', short: '香', main: '#436972', accent: '#e7f1f3' },
};

export const ROLE_LABELS: Record<string, string> = {
  head: '当主', former_head: '前当主', de_facto_leader: '実権者', house_authority: '家中権力者', castellan: '城主', lord: '城主',
  retainer: '家臣', heir: '嗣子', wife: '正室', daughter: '息女', deceased: '故人',
  exiled: '亡命',
};
