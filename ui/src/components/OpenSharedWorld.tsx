import { Component, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { openShareLink } from '../state/shareWorldline.ts';
import { IncidentViewer } from './IncidentViewer';

function Blocked({ message }: { message: string }) {
  return <div className="boot" role="alert"><p>{message}</p><p>共有世界線は開いていません。保存済みの標本は変更していません。</p>
    <a href={location.pathname}>共有条件を使わず通常表示を開く</a></div>;
}
// 作戦・同盟など条件の一部は、その月に到達するまで存在を判断できない。
// 再演の例外や結果不一致を通常の初期世界にすり替えない。
class ReplayBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <Blocked message="共有元の条件または再演結果が一致しません。" /> : this.props.children; }
}

export default function OpenSharedWorld({ page, ...props }: ComponentProps<typeof IncidentViewer> & { page: string }) {
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof openShareLink>> | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    openShareLink(page, props.worlds).then(
      value => { if (!cancelled) setLoaded(value); },
      err => { if (!cancelled) setError(err instanceof Error ? err.message : '共有世界を読み込めませんでした。'); },
    );
    return () => { cancelled = true; };
  }, [page, props.worlds]);
  if (error) return <Blocked message={error} />;
  if (!loaded) return <p className="boot" role="status">共有条件を確認しています…</p>;
  return <ReplayBoundary><IncidentViewer {...props} shared={loaded} /></ReplayBoundary>;
}
