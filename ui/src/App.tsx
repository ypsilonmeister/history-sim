import { defaultWorldSource, type WorldSource } from './data/worlds.ts';
import { IncidentViewer } from './components/IncidentViewer';

export function App({ worlds = defaultWorldSource }: { worlds?: WorldSource }) {
  return <IncidentViewer worlds={worlds} />;
}
