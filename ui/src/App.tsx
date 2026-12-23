import type { WorldSource } from './data/worldDef.ts';
import { defaultWorldSource, type loadChubuGeo, type loadNationalGeo } from './data/worldSource.ts';
import { IncidentViewer } from './components/IncidentViewer';

export function App({ worlds = defaultWorldSource, loadChubu, loadNational }: {
  worlds?: WorldSource; loadChubu?: typeof loadChubuGeo; loadNational?: typeof loadNationalGeo;
}) {
  return <IncidentViewer worlds={worlds} loadChubu={loadChubu} loadNational={loadNational} />;
}
