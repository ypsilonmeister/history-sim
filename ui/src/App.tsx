import type { WorldSource } from './data/worldDef.ts';
import { defaultWorldSource, type loadChubuGeo, type loadNationalGeo } from './data/worldSource.ts';
import { IncidentViewer, type LoadDialogs } from './components/IncidentViewer';

export function App({ worlds = defaultWorldSource, loadChubu, loadNational, loadDialogs }: {
  worlds?: WorldSource; loadChubu?: typeof loadChubuGeo; loadNational?: typeof loadNationalGeo;
  loadDialogs?: LoadDialogs;
}) {
  return <IncidentViewer worlds={worlds} loadChubu={loadChubu} loadNational={loadNational} loadDialogs={loadDialogs} />;
}
