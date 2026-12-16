import { useState, type FormEvent } from 'react';
import { Archive, Computer, Download, Highlighter, Keyboard, KeyRound, LayoutPanelLeft, Palette, Shield, SlidersHorizontal, Trash2 } from 'lucide-react';
import { shortcutActions, type HostKey, type Settings, type Shell, type ShortcutAction, type TerminalProfile } from '../shared/contracts';
import { appearanceOf, defaultShortcuts, schemes } from '../shared/defaults';
import { shortcutConflicts, shortcutFor, shortcutLabels, validShortcut } from '../shared/shortcuts';
import { Confirm, IconButton, message, Modal, value } from './ui';
import { HighlightSettings, highlightDraftError } from './HighlightSettings';
import type { HighlightConfig } from '../shared/highlighting';

type Page = 'Terminal' | 'Terminal Highlighting' | 'Connections' | 'Workspace' | 'Shortcuts' | 'Backups' | 'Trusted hosts';
const pages = [
  { name: 'Terminal', icon: Palette }, { name: 'Terminal Highlighting', icon: Highlighter }, { name: 'Connections', icon: SlidersHorizontal },
  { name: 'Workspace', icon: LayoutPanelLeft }, { name: 'Shortcuts', icon: Keyboard }, { name: 'Backups', icon: Archive },
  { name: 'Trusted hosts', icon: KeyRound },
] as const;

export function SettingsForm({ settings, shells, hostKeys, terminalProfiles, highlighting, onClose, save, forget, refresh, backup }: {
  settings: Settings; shells: Shell[]; hostKeys: HostKey[]; onClose: () => void;
  terminalProfiles: TerminalProfile[]; refresh: () => Promise<void>; backup: (mode: 'export' | 'import') => void;
  highlighting: HighlightConfig; save: (settings: Settings, highlighting?: HighlightConfig) => Promise<void>; forget: (key: HostKey) => Promise<void>;
}) {
  const [draft, setDraft] = useState(settings);
  const [highlightDraft, setHighlightDraft] = useState(highlighting);
  const [highlightChanged, setHighlightChanged] = useState(false);
  const [page, setPage] = useState<Page>('Terminal');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const [scan, setScan] = useState<Awaited<ReturnType<typeof readTerminal>>>();
  const [importId, setImportId] = useState('');
  const [notice, setNotice] = useState('');
  const [forgetKey, setForgetKey] = useState<HostKey>();
  const [presetId, setPresetId] = useState('');
  const [presetName, setPresetName] = useState('');
  const [capture, setCapture] = useState<ShortcutAction>();
  const conflicts = shortcutConflicts(draft.shortcuts);
  const update = <K extends keyof Settings>(key: K, field: Settings[K]) => setDraft(previous => ({ ...previous, [key]: field }));
  const builtIn = schemes.findIndex(scheme => JSON.stringify(scheme) === JSON.stringify(draft.scheme));

  function numeric(label: string, key: 'fontSize' | 'fontWeight' | 'lineHeight' | 'letterSpacing' | 'opacity' | 'scrollback' | 'timeout' | 'keepalive' | 'keepaliveCount' | 'reconnect' | 'sidebarWidth',
    min: number, max: number, step = 1) {
    return <label>{label}<input type="number" value={Number.isNaN(draft[key]) ? '' : draft[key]} min={min} max={max} step={step} required
      onChange={event => update(key, event.target.valueAsNumber)} /></label>;
  }
  function toggle(label: string, key: 'copyOnSelect' | 'cursorBlink' | 'confirmClose' | 'sidebarCollapsed' | 'confirmMultiline') {
    return <label className="checkbox"><input type="checkbox" checked={draft[key]} onChange={event => update(key, event.target.checked)} /> {label}</label>;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      if (highlightChanged) {
        const issue = highlightDraftError(highlightDraft);
        if (issue) { setPage('Terminal Highlighting'); setError(issue); return; }
      }
      await save(draft, highlightChanged ? highlightDraft : undefined);
    } catch (problem) { setError(message(problem)); } finally { setSaving(false); }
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
              <details className="settings-presets"><summary>Font weight and spacing</summary>
                <div className="form-grid">
                  {numeric('Font weight', 'fontWeight', 100, 900)}
                  {numeric('Line height', 'lineHeight', 1, 1.6, 0.05)}
                  {numeric('Letter spacing (px)', 'letterSpacing', -1, 4, 0.1)}
                </div>
              </details>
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
              <details className="settings-presets"><summary>Relay terminal profiles</summary>
                <div className="input-group">
                  <select aria-label="Saved terminal profile" value={presetId} onChange={event => {
                    setPresetId(event.target.value);
                    setPresetName(terminalProfiles.find(profile => profile.id === event.target.value)?.name ?? '');
                  }}>
                    <option value="">New profile</option>
                    {terminalProfiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
                  </select>
                  <button type="button" className="button" disabled={!presetId} onClick={() => {
                    const selected = terminalProfiles.find(profile => profile.id === presetId);
                    if (selected) setDraft(previous => ({ ...previous, ...selected.appearance }));
                  }}>Load profile</button>
                  <IconButton label="Delete terminal profile" disabled={!presetId} onClick={() => {
                    void value(window.relay.deleteTerminalProfile(presetId)).then(refresh).then(() => {
                      setPresetId(''); setPresetName('');
                    }).catch(problem => setError(message(problem)));
                  }}><Trash2 size={14} /></IconButton>
                </div>
                <div className="input-group">
                  <label>Terminal profile name<input value={presetName} maxLength={100} onChange={event => setPresetName(event.target.value)} /></label>
                  <button className="button" type="button" disabled={!presetName.trim()} onClick={() => {
                    void value(window.relay.saveTerminalProfile({ id: presetId || crypto.randomUUID(), name: presetName,
                      appearance: appearanceOf(draft) })).then(async profile => {
                      await refresh(); setPresetId(profile.id);
                    }).catch(problem => setError(message(problem)));
                  }}>Save terminal profile</button>
                </div>
              </details>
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
                  <option value="menu">Open context menu</option><option value="paste">Paste</option>
                </select></label>
              </div>
              {toggle('Copy on selection', 'copyOnSelect')}
            </>}
            {page === 'Terminal Highlighting' && <HighlightSettings config={highlightDraft} settings={draft}
              change={config => { setHighlightDraft(config); setHighlightChanged(true); }} />}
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
              {toggle('Confirm execution of multiline snippets', 'confirmMultiline')}
              <div className="settings-heading"><h3>Sidebar</h3></div>
              {numeric('Sidebar width (px)', 'sidebarWidth', 204, 440)}
              {toggle('Collapse the sidebar', 'sidebarCollapsed')}
            </>}
            {page === 'Shortcuts' && <>
              <div className="settings-heading"><h3>Application shortcuts</h3></div>
              <p className="muted">Select a binding and press the new keys. Escape cancels. Terminal copy, paste, and find retain their shortcuts.</p>
              <div className="shortcut-options">
                {shortcutActions.map(action => <div key={action} className="shortcut-row">
                  <span>{shortcutLabels[action]}</span>
                  <button type="button" className={'button ' + (conflicts.includes(draft.shortcuts[action]) ? 'danger-text' : '')}
                    aria-label={'Set shortcut for ' + shortcutLabels[action]} onClick={() => { setCapture(action); setError(''); }}
                    onBlur={() => setCapture(current => current === action ? undefined : current)} onKeyDown={event => {
                      if (capture !== action) return;
                      event.preventDefault();
                      event.stopPropagation();
                      if (event.key === 'Escape') { setCapture(undefined); return; }
                      if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
                      const binding = shortcutFor(event.nativeEvent);
                      if (!binding || !validShortcut(binding)) {
                        setError('Choose an application chord that preserves terminal keys. Try Ctrl+Shift with a letter.');
                        return;
                      }
                      update('shortcuts', { ...draft.shortcuts, [action]: binding });
                      setCapture(undefined);
                      setError('');
                    }}>{capture === action ? 'Press keys…' : draft.shortcuts[action] || 'Unassigned'}</button>
                  <IconButton label={'Clear shortcut for ' + shortcutLabels[action]} onClick={() => update('shortcuts', {
                    ...draft.shortcuts, [action]: '',
                  })}>×</IconButton>
                </div>)}
              </div>
              {conflicts.length > 0 && <p className="danger-text" role="alert">Conflicting shortcuts: {conflicts.join(', ')}</p>}
              <div><button type="button" className="button" onClick={() => { update('shortcuts', defaultShortcuts); setError(''); }}>Restore defaults</button></div>
            </>}
            {page === 'Backups' && <>
              <div className="settings-heading"><h3>Portable backups</h3></div>
              <div className="backup-actions">
                <button type="button" className="button" onClick={() => backup('export')}>Export encrypted backup</button>
                <button type="button" className="button" onClick={() => backup('import')}>Import encrypted backup</button>
              </div>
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
          <button type="submit" className="button primary-button" disabled={saving || conflicts.length > 0}>Save settings</button>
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
