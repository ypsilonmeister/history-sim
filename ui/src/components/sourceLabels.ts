/** 史料の区分と確度の日本語表記。データの値（英語）は画面に出さない（Issue #307）。 */
const EVIDENCE: Record<string, string> = {
  primary_catalogue: '一次史料の目録', primary_transcription: '一次史料の翻刻', scholarly_paper: '学術論文',
  official_secondary: '公的機関の二次資料', official_summary: '公的機関の解説', compiled: '編纂物',
  compiled_secondary: '編纂された二次資料', secondary_web: 'ウェブの二次資料', secondary_wiki: 'Wiki',
  wikipedia_basic: 'Wikipedia（基本項目）', model: 'ゲーム上の仮定', unverified: '未確認',
};
const CONFIDENCE: Record<string, string> = {
  confirmed: '確実', probable: '有力', possible: '可能性あり', tradition: '伝承', uncertain: '不確か',
  model: 'ゲーム上の仮定', unverified: '未確認',
};

export const evidenceLabel = (value: string) => EVIDENCE[value] ?? value;
export const confidenceLabel = (value: string) => CONFIDENCE[value] ?? value;
/** 未検証の注記から、先頭の照合パターン ID と末尾の区分の英語を落とす。 */
export const scopeLabel = (text: string) => text.replace(/^pat-[^:]+: /, '').replace(/（evidence_type=[^）]*）/, '');
