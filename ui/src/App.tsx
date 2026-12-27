import { lazy, Suspense, useSyncExternalStore } from 'react';
import type { WorldSource } from './data/worldDef.ts';
import { defaultWorldSource, type loadChubuGeo, type loadNationalGeo } from './data/worldSource.ts';
import { IncidentViewer, type LoadDialogs } from './components/IncidentViewer';

const OpenSharedWorld = lazy(() => import('./components/OpenSharedWorld'));

// 同じ世界の共有リンクをアドレスバーから開くと、ページを再読み込みせず hash だけが変わる。
// 共有以外のアンカーは通常のビューアを作り直す理由にしない。
const sharePage = () => typeof location !== 'undefined' && /^#worldline(?:=|$)/.test(location.hash) ? location.href : '';
const subscribeSharePage = (notify: () => void) => {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
};

export function App({ worlds = defaultWorldSource, loadChubu, loadNational, loadDialogs }: {
  worlds?: WorldSource; loadChubu?: typeof loadChubuGeo; loadNational?: typeof loadNationalGeo;
  loadDialogs?: LoadDialogs;
}) {
  const sharedPage = useSyncExternalStore(subscribeSharePage, sharePage, () => '');
  if (sharedPage) {
    return <Suspense fallback={<p className="boot" role="status">共有条件を読み込んでいます…</p>}>
      <OpenSharedWorld page={sharedPage} key={sharedPage} {...{worlds, loadChubu, loadNational, loadDialogs}} />
    </Suspense>;
  }
  return <IncidentViewer worlds={worlds} loadChubu={loadChubu} loadNational={loadNational} loadDialogs={loadDialogs} />;
}
