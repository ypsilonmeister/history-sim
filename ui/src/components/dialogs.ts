/** ボタンを押すか、カットイン・結末が出るか、年代記のほかのタブを開くまで要らない画面。1つのチャンクにまとめ、IncidentViewer が動的に読む（Issue #156, #422）。 */
export { IncidentEndingModal } from './IncidentEndingModal';
export { IncidentToolDialog } from './IncidentToolDialog';
export { IncidentSpecimenBoxModal } from './SpecimenBoxModal';
export { WorldCompareModal } from './WorldCompareModal';
export { WhatIfDialog } from './WhatIfDialog';
export { SettingsForm } from './SettingsForm';
export { IncidentCutIn } from './incident/CutIn';
export { IncidentPersonInspector } from './incident/PersonInspector';
export { IncidentFactions, IncidentRegions, IncidentStatus } from './incident/StateTabs';
export { corpsChronicle } from '../adapter/corpsView.ts';
export { successionCutInsFor } from '../adapter/successionView.ts';
export { makeIncidentSpecimen } from '../state/specimens.ts';
export { deleteSpecimen, isPersistent, listSpecimens, saveSpecimen } from '../state/specimenDb.ts';

export { default as People } from './incident/People.tsx';
