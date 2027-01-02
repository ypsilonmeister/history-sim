import type { Choice } from './mediatedDiplomacy.ts';
/** Policy is an explicit counterfactual input, not an attested historical signature. */
export interface CollectiveMilitaryPolicy{
 faction:string;commander:string;origin:string;target:string;opponent:string;
 council:Choice;commanderAssent:Choice;relationAssent:Choice;defenseAssent:Choice;
}
export interface CollectiveDefense{
 faction:string;commander:string;region:string;generation:string;revision:string;month:number;assent:Choice;
}
export interface CollectiveOrder{
 id:string;faction:string;commander:string;origin:string;target:string;opponent:string;generation:string;revision:string;
 proposed:number;approved:number|null;until:number;maxTroops:number;maxSupply:number;
 stage:'proposed'|'approved'|'used'|'ended'|'held'; reason:string;launch?:string;
 history:{month:number;stage:CollectiveOrder['stage'];reason:string}[];
}
export interface CollectiveMilitaryState{
 policy:CollectiveMilitaryPolicy;defense?:CollectiveDefense;orders:CollectiveOrder[];
 epoch:string|null;serial:number;regionScale:number;
}
