import { useState } from 'react';
import { IncidentViewer } from './components/IncidentViewer';
import { ScriptedApp } from './components/ScriptedApp';

const isScripted = () => new URLSearchParams(location.search).get('mode') === 'scripted';

/** 既定は発生型ビューア。?mode=scripted かボタンで台本型へ。 */
export function App() {
  const [scripted, setScripted] = useState(isScripted);
  const switchTo = (next: boolean) => {
    const url = new URL(location.href);
    if (next) url.searchParams.set('mode', 'scripted');
    else url.searchParams.delete('mode');
    history.replaceState(null, '', url);
    setScripted(next);
  };
  return scripted
    ? <ScriptedApp onModeSwitch={() => switchTo(false)} />
    : <IncidentViewer onScripted={() => switchTo(true)} />;
}
