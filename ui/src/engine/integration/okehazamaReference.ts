/** 桶狭間（縦切り）の参照事実データ。入口チャンクから分離するため独立モジュールに置く（#156）。 */
import referenceData from '@data/integration/okehazama_reference.json';
import type { Reference } from './referenceFacts.ts';

export const REFERENCE = referenceData as unknown as Reference;
