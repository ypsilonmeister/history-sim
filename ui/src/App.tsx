import type { WorldSource } from './data/worldDef.ts';
import { defaultWorldSource, type loadChubuGeo } from './data/worldSource.ts';
import { IncidentViewer } from './components/IncidentViewer';

export function App({ worlds = defaultWorldSource, loadChubu }: {
  worlds?: WorldSource; loadChubu?: typeof loadChubuGeo;
}) {
  return <IncidentViewer worlds={worlds} loadChubu={loadChubu} />;
}
