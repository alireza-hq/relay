import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { deviceTypes, type Settings } from '../shared/contracts';
import { builtInHighlightProfile, compileHighlightProfile, compileHighlightRule, highlightBuiltIns, matchHighlightLine,
  maxHighlightProfiles, maxHighlightRules, type HighlightConfig, type HighlightProfile, type HighlightRule } from '../shared/highlighting';
import { IconButton, message } from './ui';

const samples = [
  'Port      Name             Status       Vlan   Duplex Speed',
  'Gi1/0/1   uplink           connected    trunk  a-full a-1000',
  'Gi1/0/2   user desk        notconnect   20     auto   auto',
  'Te1/0/1   distribution     err-disabled 30     auto   auto',
  'Interface       IP-Address      OK? Method Status                Protocol',
  'GigabitEthernet0/0 192.0.2.10    YES manual up                    up',
  'Vlan20         192.0.2.20       YES manual administratively down down',
  'Gi1/0/4 is administratively down, line protocol is down',
  'MAC 00:25:96:12:34:56 on VLAN 20, IPv6 2001:db8::20',
  'systemd: active (running)    worker: failed    warning: retry',
  'api    Up 2 minutes (healthy)    job Exited (1)    db restarting',
];

export function HighlightOptions({ profiles }: { profiles: HighlightProfile[] }) {
  return <>{profiles.map(profile => <option key={profile.id} value={profile.id}>
    {profile.name + (profile.enabled ? '' : ' (disabled)')}
  </option>)}</>;
}

export function HighlightAssignment({ profiles, name, initial }: { profiles: HighlightProfile[]; name: string; initial?: string }) {
  return <label>Terminal highlighting<select name={name} defaultValue={initial ?? ''}>
    <option value="">Inherit</option><option value="off">Disabled</option><HighlightOptions profiles={profiles} />
  </select></label>;
}

function freshRule(): HighlightRule {
  return { id: crypto.randomUUID(), pattern: '', mode: 'literal', enabled: true, wholeWord: true,
    caseSensitive: false, foreground: '#9ece6a', bold: false };
}

function patternError(rule: HighlightRule) {
  if (!rule.pattern.trim()) return 'Enter a keyword or pattern.';
  try { compileHighlightRule(rule); } catch (problem) { return message(problem); }
}

export function highlightDraftError(config: HighlightConfig) {
  for (const profile of config.profiles) {
    if (!profile.name.trim()) return 'Enter a name for each highlighting profile.';
    for (const rule of profile.rules) {
      const error = patternError(rule);
      if (error) return profile.name + ' · ' + error;
    }
  }
}

function HighlightPreview({ profile, settings }: { profile: HighlightProfile; settings: Settings }) {
  const [sample, setSample] = useState(samples.join('\n'));
  const lines = useMemo(() => {
    const rules = compileHighlightProfile(profile);
    return sample.split('\n').slice(0, 40).map((line, index) => {
      let start = 0;
      const fragments = matchHighlightLine(line, rules).map(match => {
        const before = line.slice(start, match.start);
        start = match.end;
        return <span key={match.start}>{before}<span style={{ color: match.rule.foreground, background: match.rule.background,
          fontWeight: match.rule.bold ? 700 : undefined }}>{line.slice(match.start, match.end)}</span></span>;
      });
      return <div key={index}>{fragments}{line.slice(start)}</div>;
    });
  }, [profile, sample]);
  return <>
    <pre className="highlight-preview" aria-label="Highlighting preview"
      style={{ background: settings.scheme.background, color: settings.scheme.foreground }}>{lines}</pre>
    <details><summary>Edit sample output</summary>
      <label className="detail-fields">Sample output<textarea value={sample} rows={5} maxLength={8192}
        onChange={event => setSample(event.target.value)} /></label>
    </details>
  </>;
}

export function HighlightSettings({ config, change, settings }: {
  config: HighlightConfig; change: (config: HighlightConfig) => void; settings: Settings;
}) {
  const [selected, setSelected] = useState(config.profiles[0]?.id ?? '');
  const profile = config.profiles.find(item => item.id === selected) ?? config.profiles[0];
  const builtIn = highlightBuiltIns.find(id => id === profile?.id);

  function update(patch: Partial<HighlightProfile>) {
    if (profile) change({ ...config, profiles: config.profiles.map(item => item.id === profile.id ? { ...item, ...patch } : item) });
  }
  function create(copy?: HighlightProfile) {
    const id = crypto.randomUUID();
    const next = copy ? { ...copy, id, name: copy.name.slice(0, 94) + ' copy' }
      : { id, name: 'New profile', enabled: true, preserveAnsi: true, rules: [] };
    change({ ...config, profiles: [...config.profiles, next] });
    setSelected(id);
  }
  function remove() {
    if (!profile || builtIn) return;
    const devices = { ...config.devices };
    for (const device of deviceTypes) if (devices[device] === profile.id) delete devices[device];
    change({ ...config, devices, global: config.global === profile.id ? 'off' : config.global,
      profiles: config.profiles.filter(item => item.id !== profile.id) });
    setSelected(config.profiles[0]?.id ?? '');
  }
  function editRule(index: number, patch: Partial<HighlightRule>) {
    if (profile) update({ rules: profile.rules.map((rule, position) => position === index ? { ...rule, ...patch } : rule) });
  }
  function moveRule(index: number, offset: number) {
    if (!profile) return;
    const rules = [...profile.rules];
    const item = rules[index];
    if (!item) return;
    rules.splice(index, 1);
    rules.splice(index + offset, 0, item);
    update({ rules });
  }
  const atLimit = config.profiles.length >= maxHighlightProfiles;

  return <>
    <div className="settings-heading"><h3>Terminal highlighting</h3></div>
    <p>Connection overrides take precedence over the nearest folder, then device type, then the global default. A disabled selection stops inheritance.</p>
    <label>Global default<select value={config.global} onChange={event => change({ ...config, global: event.target.value })}>
      <option value="off">Disabled</option><HighlightOptions profiles={config.profiles} />
    </select></label>
    <details>
      <summary>Device defaults</summary>
      <div className="form-grid detail-fields">{deviceTypes.map(kind => <label key={kind}>{kind[0]?.toUpperCase()}{kind.slice(1)}
        <select value={config.devices[kind] ?? ''} onChange={event => change({ ...config,
          devices: { ...config.devices, [kind]: event.target.value || undefined } })}>
          <option value="">{kind === 'switch' || kind === 'router' ? 'Automatic (Cisco)' : 'Automatic (global)'}</option>
          <option value="global">Use global default</option><option value="off">Disabled</option><HighlightOptions profiles={config.profiles} />
        </select></label>)}</div>
    </details>
    <label>Highlighting profile<select value={profile?.id ?? ''} onChange={event => setSelected(event.target.value)}>
      <HighlightOptions profiles={config.profiles} />
    </select></label>
    <div className="highlight-actions">
      <button className="button" type="button" disabled={atLimit} onClick={() => create()}><Plus size={14} /> New profile</button>
      <button className="button" type="button" disabled={!profile || atLimit} onClick={() => create(profile)}><Copy size={14} /> Duplicate</button>
      {builtIn ? <button className="button" type="button" onClick={() => update(builtInHighlightProfile(builtIn))}>
        <RotateCcw size={14} /> Reset built-in
      </button> : <button className="button danger-text" type="button" onClick={remove}><Trash2 size={14} /> Delete profile</button>}
    </div>
    {profile && <>
      <label>Profile name<input value={profile.name} maxLength={100} onChange={event => update({ name: event.target.value })} /></label>
      <div className="highlight-flags">
        <label className="checkbox"><input type="checkbox" checked={profile.enabled}
          onChange={event => update({ enabled: event.target.checked })} /> Enable profile</label>
        <label className="checkbox"><input type="checkbox" checked={profile.preserveAnsi}
          onChange={event => update({ preserveAnsi: event.target.checked })} /> Preserve ANSI colors</label>
      </div>
      <div className="settings-heading"><h3>Rules</h3><button className="button" type="button"
        disabled={profile.rules.length >= maxHighlightRules} onClick={() => update({ rules: [...profile.rules, freshRule()] })}><Plus size={14} /> Add rule</button></div>
      <p>Rules are evaluated from top to bottom. Patterns use RE2 syntax.</p>
      <div className="highlight-rules">
        {profile.rules.map((rule, index) => {
          const error = rule.pattern ? patternError(rule) : undefined;
          return <div key={rule.id} className="highlight-rule">
            <div className="highlight-rule-head">
              <label className="checkbox"><input type="checkbox" aria-label={'Enable rule ' + (index + 1)} checked={rule.enabled}
                onChange={event => editRule(index, { enabled: event.target.checked })} /></label>
              <label><select aria-label={'Match type for rule ' + (index + 1)} value={rule.mode}
                onChange={event => editRule(index, { mode: event.target.value as HighlightRule['mode'] })}>
                <option value="literal">Literal</option><option value="regex">Regex</option>
              </select></label>
              <label className="highlight-pattern"><input aria-label={'Pattern for rule ' + (index + 1)} value={rule.pattern}
                placeholder="Keyword or pattern" maxLength={192} aria-invalid={Boolean(error)}
                onChange={event => editRule(index, { pattern: event.target.value })} /></label>
              <IconButton label={'Move rule ' + (index + 1) + ' up'} disabled={index === 0} onClick={() => moveRule(index, -1)}><ArrowUp size={13} /></IconButton>
              <IconButton label={'Move rule ' + (index + 1) + ' down'} disabled={index === profile.rules.length - 1} onClick={() => moveRule(index, 1)}><ArrowDown size={13} /></IconButton>
              <IconButton label={'Delete rule ' + (index + 1)} onClick={() => update({ rules: profile.rules.filter(item => item.id !== rule.id) })}>
                <Trash2 size={13} /></IconButton>
            </div>
            <div className="highlight-flags">
              <label className="checkbox"><input type="checkbox" checked={rule.wholeWord}
                onChange={event => editRule(index, { wholeWord: event.target.checked })} /> Whole word</label>
              <label className="checkbox"><input type="checkbox" checked={rule.caseSensitive}
                onChange={event => editRule(index, { caseSensitive: event.target.checked })} /> Case sensitive</label>
              <label className="checkbox"><input type="checkbox" checked={rule.bold}
                onChange={event => editRule(index, { bold: event.target.checked })} /> Bold</label>
              <label className="checkbox">Text<input type="color" aria-label={'Foreground for rule ' + (index + 1)} value={rule.foreground}
                onChange={event => editRule(index, { foreground: event.target.value })} /></label>
              <label className="checkbox"><input type="checkbox" checked={Boolean(rule.background)} onChange={event =>
                editRule(index, { background: event.target.checked ? '#343b58' : undefined })} /> Background</label>
              {rule.background && <input type="color" aria-label={'Background for rule ' + (index + 1)} value={rule.background}
                onChange={event => editRule(index, { background: event.target.value })} />}
              {rule.context && <small>{rule.context === 'cisco-status' ? 'Cisco status field' : rule.context === 'cisco-vlan' ? 'Cisco VLAN column'
                : rule.context === 'ipv6' ? 'Valid IPv6 only' : 'Valid IPv4 only'}</small>}
            </div>
            {error && <p className="danger-text">{error}</p>}
          </div>;
        })}
      </div>
      <div className="settings-heading"><h3>Live preview</h3></div>
      <HighlightPreview profile={profile} settings={settings} />
    </>}
  </>;
}
