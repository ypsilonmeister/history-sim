import type { WorldSource } from '../data/worldDef.ts';
import type { IncidentSettings } from '../state/specimens.ts';
import { activeMechanismLabels, MECHANISM_GROUPS, MECHANISM_SWITCHES, mechanismField, overridesFromForm } from '../state/mechanismSwitches.ts';

export function SettingsForm({ settings, worldId, worlds, onApply }: {
  settings: IncidentSettings;
  worldId: string;
  worlds: WorldSource;
  onApply: (world: string, next: IncidentSettings, suffix: string) => void;
}) {
  return (
    <form className="form" onSubmit={(e) => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      const next = { ...settings, worldSeed: Number(data.get('seed')), amplitude: Number(data.get('amplitude')),
        configOverrides: overridesFromForm(data) };
      const active = activeMechanismLabels(next);
      const suffix = active.length ? `（実験機構: ${active.join('、')}）` : '';
      const world = String(data.get('world'));
      onApply(world, next, suffix);
    }}>
      <label>seed <input name="seed" type="number" min={0} step={1} required defaultValue={settings.worldSeed} /></label>
      <label>世界
        <select name="world" defaultValue={worldId}>
          {worlds.ids().map((id) => <option key={id} value={id}>{worlds.label(id)}</option>)}
        </select>
      </label>
      <label>振幅 <input name="amplitude" type="number" min={0} max={500} step={1} required defaultValue={settings.amplitude} /></label>
      <fieldset className="mech">
        <legend>実験機構（既定OFF）</legend>
        {MECHANISM_GROUPS.map((group) => (
          <div className="mech-group" key={group}>
            <h4>{group}</h4>
            {MECHANISM_SWITCHES.filter((sw) => sw.group === group).map((sw) => (
              <div className="mech-row" key={sw.key}>
                {sw.kind === 'flag' ? (
                  <label className="mech-main">
                    <input type="checkbox" name={mechanismField(sw.key)} defaultChecked={!!settings.configOverrides?.[sw.key]} />
                    <span>{sw.label}</span>
                  </label>
                ) : (
                  <label className="mech-main">
                    <span>{sw.label}</span>
                    <input type="number" name={mechanismField(sw.key)} min={0} max={sw.max} step={1}
                      defaultValue={settings.configOverrides?.[sw.key] ?? 0} />
                  </label>
                )}
                <p className="mech-note">{sw.note}</p>
              </div>
            ))}
          </div>
        ))}
      </fieldset>
      <div className="modal-actions"><button type="submit" className="gold">再実行</button></div>
    </form>
  );
}
