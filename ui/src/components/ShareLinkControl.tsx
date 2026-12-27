import { useState } from 'react';
import type { WorldDef } from '../data/worldDef.ts';
import type { IntegrationResult } from '../engine/integration/runner.ts';
import type { IncidentSettings } from '../state/specimens.ts';
import { makeShareLink } from '../state/shareWorldline.ts';

export default function ShareLinkControl({ def, settings, run }: {
  def: WorldDef; settings: IncidentSettings; run: IntegrationResult;
}) {
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState('');
  async function copy() {
    let link: string;
    try { link = makeShareLink(location.href, def, settings, run); }
    catch (error) { setUrl(''); setMessage(error instanceof Error ? error.message : 'リンクを作れませんでした。'); return; }
    setUrl(link);
    try { await navigator.clipboard.writeText(link); setMessage('リンクをコピーしました。'); }
    catch { setMessage('下のリンクを選択してコピーしてください。'); }
  }
  return <section aria-label="世界線の共有">
    <button type="button" onClick={() => void copy()}>この世界線の共有リンクをコピー</button>
    <p>実行済みの条件を共有します。未適用の設定や端末の標本は含めません。</p>
    {message && <p role="status">{message}</p>}
    {url && <label>共有リンク <input readOnly type="text" value={url} onFocus={e => e.target.select()} /></label>}
  </section>;
}
