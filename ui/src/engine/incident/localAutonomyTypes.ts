import type { Choice, Identity, Ledger } from './mediatedDiplomacy.ts';
export interface LocalUnit {
  id:string; seat:string; share:number; route:boolean; contact:boolean;
  aid:Choice; petition:Choice; localPerformance:Choice;
}
export interface LocalAutonomyInput { units:LocalUnit[]; receiveAid:Choice; civilGrant:Choice; civilPerformance:Choice }
export interface LocalAid {
  source:Identity; recipient:Identity; from:string; to:string;
  proposed:number; month:number; stage:'proposed'|'agreed'|'fulfilled'|'refused'|'held'|'ended';
  offered:number; amount:number; reason:string; history:{month:number;stage:LocalAid['stage'];reason:string}[];
}
export interface LocalUnitState {
  id:string; rights:'restricted'|'permitted'; activity:boolean; civil:Ledger; civilEpoch:string|null;
  aid:LocalAid[]; aidEpoch:string|null; threat:boolean; threatSince:number|null; serial:number;
}
export interface LocalAutonomyState { input:LocalAutonomyInput; units:LocalUnitState[] }
