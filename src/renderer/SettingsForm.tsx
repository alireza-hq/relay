import { useState, type FormEvent } from 'react';
import { Computer, Download, KeyRound, LayoutPanelLeft, Palette, Shield, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { HostKey, Settings, Shell } from '../shared/contracts';
import { schemes } from '../shared/defaults';
import { Confirm, IconButton, message, Modal, value } from './ui';

type Page = 'Terminal' | 'Connections' | 'Workspace' | 'Trusted hosts';
const pages = [
  { name: 'Terminal', icon: Palette }, { name: 'Connections', icon: SlidersHorizontal },
  { name: 'Workspace', icon: LayoutPanelLeft }, { name: 'Trusted hosts', icon: KeyRound },
] as const;

export function SettingsForm({ settings, shells, hostKeys, onClose, save, forget }: {
  settings: Settings; shells: Shell[]; hostKeys: HostKey[]; onClose: () => void;
  save: (settings: Settings) => Promise<void>; forget: (key: HostKey) => Promise<void>;
}) {
  const [draft, setDraft] = useState(settings);
  const [page, setPage] = useState<Page>('Terminal');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const [scan, setScan] = useState<Awaited<ReturnType<typeof readTerminal>>>();
  const [importId, setImportId] = useState('');
  const [notice, setNotice] = useState('');
  const [forgetKey, setForgetKey] = useState<HostKey>();
  const update = <K extends keyof Settings>(key: K, field: Settings[K]) => setDraft(previous => ({ ...previous, [key]: field }));
  const builtIn = schemes.findIndex(scheme => JSON.stringify(scheme) === JSON.stringify(draft.scheme));

  function numeric(label: string, key: 'fontSize' | 'opacity' | 'scrollback' | 'timeout' | 'keepalive' | 'keepaliveCount' | 'reconnect' | 'sidebarWidth',
    min: number, max: number, step = 1) {
    return <label>{label}<input type="number" value={Number.isNaN(draft[key]) ? '' : draft[key]} min={min} max={max} step={step} required
      onChange={event => update(key, event.target.valueAsNumber)} /></label>;
  }
  function toggle(label: string, key: 'copyOnSelect' | 'cursorBlink' | 'confirmClose' | 'sidebarCollapsed') {
    return <label className="checkbox"><input type="checkbox" checked={draft[key]} onChange={event => update(key, event.target.checked)} /> {label}</label>;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSaving(true);
    try { await save(draft); } catch (problem) { setError(message(problem)); } finally { setSaving(false); }
  }

  async function inspect() {
    setError(''); setNotice(''); setReading(true);
    try {
      const result = await readTerminal();
      setScan(result);
      setImportId(result.profiles[0]?.id ?? '');
    } catch (problem) { setError(message(problem)); } finally { setReading(false); }
  }

  return <>
    <Modal title="Settings" wide onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <div className="settings-layout">
          <nav className="settings-nav" aria-label="Settings sections">{pages.map(({ name, icon: Icon }) =>
            <button type="button" key={name} aria-current={page === name ? 'page' : undefined} onClick={() => setPage(name)}><Icon size={16} />{name}</button>)}</nav>
          <div className="settings-panel">
            {page === 'Terminal' && <>
              <div className="settings-heading"><h3>Appearance</h3></div>
              <div className="form-grid">
                <label>Font family<input list="installed-fonts" required maxLength={160} value={draft.fontFamily} onChange={event => update('fontFamily', event.target.value)} />
                  <datalist id="installed-fonts">{scan?.fonts.map(font => <option key={font} value={font} />)}</datalist>
                </label>
                {numeric('Font size (px)', 'fontSize', 8, 40, 0.1)}
              </div>
              <label>Color scheme<select value={builtIn < 0 ? 'imported' : builtIn} onChange={event => {
                const next = schemes[Number(event.target.value)];
                if (next) update('scheme', next);
              }}>
                {builtIn < 0 && <option value="imported">{draft.scheme.name} (imported)</option>}
                {schemes.map((scheme, index) => <option key={scheme.name} value={index}>{scheme.name}</option>)}
              </select></label>
              <div className="scheme-preview" aria-label="Selected color palette" style={{ background: draft.scheme.background }}>
                {draft.scheme.colors.map((color, index) => <span key={index} style={{ background: color }} />)}
              </div>
              <div className="form-grid">
                <label>Cursor shape<select value={draft.cursor} onChange={event => update('cursor', event.target.value as Settings['cursor'])}>
                  <option value="bar">Bar</option><option value="block">Block</option><option value="underline">Underline</option>
                </select></label>
                {numeric('Background opacity (%)', 'opacity', 35, 100)}
              </div>
              {toggle('Blinking cursor', 'cursorBlink')}
              <div className="settings-heading"><h3>Windows Terminal import</h3></div>
              <p className="muted">Read local Windows Terminal profiles and installed font names.</p>
              <div><button className="button" type="button" disabled={reading} onClick={() => void inspect()}><Computer size={15} />{reading ? 'Reading…' : 'Read Windows Terminal settings'}</button></div>
              {scan && (scan.profiles.length ? <div className="input-group">
                <select aria-label="Windows Terminal profile" value={importId} onChange={event => { setImportId(event.target.value); setNotice(''); }}>
                  {scan.profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
                </select>
                <button className="button" type="button" onClick={() => {
                  const selected = scan.profiles.find(profile => profile.id === importId);
                  if (selected) { setDraft(previous => ({ ...previous, ...selected.settings })); setNotice('Profile imported into this draft. Save to apply it.'); }
                }}><Download size={15} /> Import</button>
              </div> : <p className="muted">No Windows Terminal settings file was found. Installed fonts are available in the font field.</p>)}
              {notice && <p className="success-text" role="status">{notice}</p>}
              <div className="settings-heading"><h3>Terminal behavior</h3></div>
              <div className="form-grid">
                {numeric('Scrollback lines', 'scrollback', 0, 100000)}
                <label>Right-click action<select value={draft.rightClick} onChange={event => update('rightClick', event.target.value as Settings['rightClick'])}>
                  <option value="menu">Open context menu</option><option value="paste">Copy selection or paste</option>
                </select></label>
              </div>
              {toggle('Copy on selection', 'copyOnSelect')}
            </>}
            {page === 'Connections' && <>
              <div className="settings-heading"><h3>SSH defaults</h3></div>
              <div className="form-grid">
                {numeric('Connect timeout (seconds)', 'timeout', 1, 120)}
                {numeric('Keepalive interval (seconds)', 'keepalive', 0, 3600)}
                {numeric('Maximum missed keepalives', 'keepaliveCount', 1, 20)}
                {numeric('Automatic reconnect attempts', 'reconnect', 0, 5)}
              </div>
              <p className="muted">Set keepalive or reconnect attempts to 0 to turn them off. Auto-reconnect applies to saved connections after an unexpected loss.</p>
            </>}
            {page === 'Workspace' && <>
              <div className="settings-heading"><h3>Sessions</h3></div>
              <label>Default local shell<select value={draft.defaultShell} onChange={event => update('defaultShell', event.target.value)}>
                <option value="">First available shell</option>
                {draft.defaultShell && !shells.some(shell => shell.id === draft.defaultShell) && <option value={draft.defaultShell}>Previously selected shell (unavailable)</option>}
                {shells.map(shell => <option value={shell.id} key={shell.id}>{shell.label}</option>)}
              </select></label>
              {toggle('Confirm before closing live sessions', 'confirmClose')}
              <div className="settings-heading"><h3>Sidebar</h3></div>
              {numeric('Sidebar width (px)', 'sidebarWidth', 204, 440)}
              {toggle('Collapse the sidebar', 'sidebarCollapsed')}
            </>}
            {page === 'Trusted hosts' && <>
              <div className="settings-heading"><h3>Pinned SSH host keys</h3></div>
              <p className="muted"><Shield size={14} /> Verify any host-key change independently before forgetting a key.</p>
              {!hostKeys.length && <p className="muted">No trusted host keys yet.</p>}
              {hostKeys.map(key => <div className="trusted-row" key={key.host + ':' + key.port}>
                <span><strong>{key.host} · {key.port}</strong><small>{key.type}</small><code>{key.fingerprint}</code></span>
                <IconButton label={'Forget host key for ' + key.host} onClick={() => setForgetKey(key)}><Trash2 size={16} /></IconButton>
              </div>)}
            </>}
          </div>
        </div>
        {error && <p className="form-feedback settings-feedback danger-text" role="alert">{error}</p>}
        <footer className="modal-footer">
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="button primary-button" disabled={saving}>Save settings</button>
        </footer>
      </form>
    </Modal>
    {forgetKey && <Confirm title="Forget trusted host key?" text={'Relay will ask for approval on the next connection to ' + forgetKey.host + '.'}
      label="Forget key" danger onClose={() => setForgetKey(undefined)} onConfirm={() => {
        void forget(forgetKey).then(() => setForgetKey(undefined)).catch(problem => { setError(message(problem)); setForgetKey(undefined); });
      }} />}
  </>;
}

function readTerminal() { return value(window.relay.inspectTerminal()); }
