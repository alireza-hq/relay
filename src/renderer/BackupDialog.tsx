import { useState, type FormEvent } from 'react';
import { Shield } from 'lucide-react';
import { backupSections, type BackupPreview, type BackupSections, type Snapshot } from '../shared/contracts';
import { Confirm, message, Modal, value } from './ui';

const labels: Record<typeof backupSections[number], string> = {
  connections: 'Saved connections', folders: 'Folders', favorites: 'Favorites', snippets: 'Command snippets',
  settings: 'Application settings', terminalProfiles: 'Terminal appearance and profiles',
  highlighting: 'Terminal highlighting profiles',
  workspace: 'Workspace layout and window position', credentials: 'Saved credentials',
};
const base: BackupSections = {
  connections: true, folders: true, favorites: true, snippets: true, settings: true,
  terminalProfiles: true, highlighting: true, workspace: true, credentials: false,
};

export function BackupDialog({ mode, close, applied }: {
  mode: 'export' | 'import'; close: () => void; applied: (snapshot: Snapshot, preview: BackupPreview) => void;
}) {
  const [sections, setSections] = useState(base);
  const [preview, setPreview] = useState<BackupPreview>();
  const [waiting, setWaiting] = useState(false);
  const [replace, setReplace] = useState(false);
  const [error, setError] = useState('');

  function dismiss() {
    if (waiting) return;
    if (preview) void value(window.relay.cancelBackup()).catch(() => undefined);
    close();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get('password'));
    setError('');
    if (mode === 'export' && password !== fields.get('repeatPassword')) { setError('The passwords do not match.'); return; }
    setWaiting(true);
    try {
      if (mode === 'export') {
        if (await value(window.relay.exportBackup(sections, password))) close();
      } else {
        const next = await value(window.relay.previewBackup(password));
        if (next) setPreview(next);
      }
    } catch (reason) { setError(message(reason)); } finally { setWaiting(false); }
  }

  async function apply(behavior: 'merge' | 'replace') {
    if (!preview) return;
    setReplace(false);
    setWaiting(true);
    setError('');
    try { applied(await value(window.relay.applyBackup(preview.token, behavior)), preview); }
    catch (reason) { setError(message(reason)); } finally { setWaiting(false); }
  }

  return <>
    <Modal title={mode === 'export' ? 'Export encrypted backup' : 'Import encrypted backup'} onClose={dismiss}>
      {preview ? <>
        <div className="modal-body form-body">
          <ul className="backup-summary">
            {backupSections.filter(key => preview.sections[key]).map(key => {
              const count = key === 'workspace' ? preview.counts.tabs : key in preview.counts
                ? preview.counts[key as keyof BackupPreview['counts']] : undefined;
              const duplicate = key in preview.duplicates ? preview.duplicates[key as keyof BackupPreview['duplicates']] : 0;
              return <li key={key}><span>{labels[key]}</span>{count !== undefined && <span>{count}{duplicate ? ' · ' + duplicate + ' duplicates' : ''}</span>}</li>;
            })}
          </ul>
          <p>Merge keeps existing duplicates. Replace overwrites the included sections.</p>
          {(preview.sections.connections || preview.sections.workspace) && <p>Importing these sections closes current terminals.</p>}
          {error && <p className="form-feedback danger-text" role="alert">{error}</p>}
        </div>
        <footer className="modal-footer">
          <button type="button" className="button" disabled={waiting} onClick={dismiss}>Cancel</button>
          <button type="button" className="button" disabled={waiting} onClick={() => setReplace(true)}>Replace</button>
          <button type="button" className="button primary-button" disabled={waiting} onClick={() => void apply('merge')}>Merge backup</button>
        </footer>
      </> : <form className="modal-form" onSubmit={submit}>
        <div className="modal-body form-body">
          {mode === 'export' && <div className="backup-options">
            {backupSections.map(key => <label className="checkbox" key={key}>
              <input type="checkbox" checked={sections[key]} disabled={key === 'credentials' && !sections.connections}
                onChange={event => {
                  const checked = event.target.checked;
                  setSections(previous => ({ ...previous, [key]: checked,
                    ...(key === 'connections' && !checked ? { credentials: false } : {}) }));
                }} />{labels[key]}
            </label>)}
          </div>}
          {sections.credentials && mode === 'export' && <p className="muted">Anyone with the backup and its password can recover the included credentials.</p>}
          <label>Backup password<input type="password" name="password" autoComplete="new-password" minLength={12}
            maxLength={1024} required autoFocus placeholder="At least 12 characters" /></label>
          {mode === 'export' && <label>Repeat password<input type="password" name="repeatPassword" autoComplete="new-password"
            minLength={12} maxLength={1024} required /></label>}
          {error && <p className="form-feedback danger-text" role="alert">{error}</p>}
        </div>
        <footer className="modal-footer">
          <button type="button" className="button" onClick={dismiss} disabled={waiting}>Cancel</button>
          <button type="submit" className="button primary-button" disabled={waiting}><Shield size={15} />
            {waiting ? 'Working…' : mode === 'export' ? 'Save backup' : 'Choose backup'}</button>
        </footer>
      </form>}
    </Modal>
    {replace && <Confirm title="Replace configuration?" text="Relay will replace the sections listed in the preview with the backup contents."
      label="Replace included sections" danger onClose={() => setReplace(false)} onConfirm={() => void apply('replace')} />}
  </>;
}
