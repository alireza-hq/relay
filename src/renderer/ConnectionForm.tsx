import { useState, type FormEvent } from 'react';
import { FolderOpen, FlaskConical, PlugZap, Save } from 'lucide-react';
import { blankTarget } from '../shared/defaults';
import type { Folder, Profile, ProfileInput, Target } from '../shared/contracts';
import { message, Modal, value } from './ui';

export type Editor = { kind: 'profile'; profile?: Profile; folderId?: string | null }
  | { kind: 'quick'; target?: Target; reconnectId?: string };

export function ConnectionForm({ editor, folders, onClose, save, connect, test, testState }: {
  editor: Editor;
  folders: Folder[];
  onClose: () => void;
  save: (profile: ProfileInput) => Promise<void>;
  connect: (target: Target, secret?: string, reconnectId?: string) => void;
  test: (target: Target, secret?: string, profileId?: string) => void;
  testState?: { text: string; waiting: boolean; success?: boolean };
}) {
  const profile = editor.kind === 'profile' ? editor.profile : undefined;
  const source = profile ?? (editor.kind === 'quick' ? editor.target : undefined) ?? blankTarget;
  const [auth, setAuth] = useState(source.auth);
  const [path, setPath] = useState(source.keyPath);
  const [remove, setRemove] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const quick = editor.kind === 'quick';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const form = new FormData(event.currentTarget);
    const get = (key: string) => String(form.get(key) ?? '');
    const optionalInt = (key: string) => get(key) ? Number(get(key)) : null;
    const target: Target = {
      name: get('name'), host: get('host'), port: Number(get('port')), username: get('username'), auth, keyPath: path,
      timeout: optionalInt('timeout'), keepalive: optionalInt('keepalive'), keepaliveCount: optionalInt('keepaliveCount'),
      initialDirectory: get('directory'), initialCommand: get('command'),
    };
    const secret = auth === 'agent' ? undefined : remove ? '' : get('secret') || undefined;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    if (submitter?.value === 'test') {
      const sameCredentialScope = profile && profile.host.toLowerCase() === target.host.trim().toLowerCase()
        && profile.port === target.port && profile.username === target.username.trim() && profile.auth === auth
        && (auth !== 'key' || profile.keyPath === target.keyPath);
      test(target, secret, secret === undefined && sameCredentialScope && profile.hasSecret ? profile.id : undefined);
      return;
    }
    if (editor.kind === 'quick') { connect(target, secret, editor.reconnectId); return; }
    setSaving(true);
    try {
      await save({
        ...target, id: profile?.id ?? crypto.randomUUID(), folderId: get('folder') || null,
        favorite: get('favorite') === 'on', notes: get('notes'), secret,
      });
    } catch (problem) {
      setError(message(problem));
    } finally { setSaving(false); }
  }

  return <Modal title={quick ? (editor.reconnectId ? 'Reconnect to host' : 'Quick connect') : profile ? 'Edit connection' : 'New connection'}
    onClose={onClose} wide>
    <form className="modal-form" onSubmit={submit}>
      <div className="modal-body form-body">
        {!quick && <label>Display name<input name="name" defaultValue={source.name} placeholder="Defaults to hostname" maxLength={120} /></label>}
        <div className="form-grid host-grid">
          <label>Host<input name="host" autoFocus required defaultValue={source.host} placeholder="server.example.com" maxLength={253} spellCheck={false} /></label>
          <label>Port<input name="port" type="number" defaultValue={source.port} min="1" max="65535" required /></label>
        </div>
        <div className="form-grid">
          <label>Username<input name="username" required defaultValue={source.username} placeholder="username" autoComplete="off" maxLength={128} /></label>
          <label>Authentication<select value={auth} onChange={event => { setAuth(event.target.value as Target['auth']); setRemove(false); }}>
            <option value="agent">SSH agent</option><option value="password">Password</option><option value="key">Private key</option>
          </select></label>
        </div>
        {auth === 'key' && <label>Private-key file<span className="input-group">
          <input value={path} onChange={event => setPath(event.target.value)} placeholder="Choose an OpenSSH private key" required maxLength={2048} />
          <button type="button" className="button" onClick={() => void value(window.relay.pickKey()).then(file => { if (file) setPath(file); }).catch(problem => setError(message(problem)))}>
            <FolderOpen size={15} /> Browse
          </button>
        </span></label>}
        {auth !== 'agent' && <label>{auth === 'password' ? 'Password' : 'Key passphrase'}
          <input key={auth} name="secret" type="password" autoComplete="new-password" maxLength={1023} disabled={remove}
            placeholder={profile?.hasSecret && profile.auth === auth ? 'Leave blank to keep existing credential' : auth === 'key' ? 'Optional' : undefined} />
        </label>}
        {auth !== 'agent' && profile?.hasSecret && profile.auth === auth &&
          <label className="checkbox"><input type="checkbox" checked={remove} onChange={event => setRemove(event.target.checked)} /> Remove saved credential</label>}
        {!quick && <div className="form-grid">
          <label>Folder<select name="folder" defaultValue={profile?.folderId ?? (editor.kind === 'profile' ? editor.folderId : null) ?? ''}>
            <option value="">All hosts</option>{folders.map(folder => <option key={folder.id} value={folder.id}>{folderPath(folder, folders)}</option>)}
          </select></label>
          <label className="checkbox aligned"><input type="checkbox" name="favorite" defaultChecked={profile?.favorite} /> Add to favorites</label>
        </div>}
        <details open={Boolean(source.initialDirectory || source.initialCommand || source.timeout || source.keepalive !== null || profile?.notes)}>
          <summary>Advanced options</summary>
          <div className="detail-fields">
            <label>Initial working directory<input name="directory" defaultValue={source.initialDirectory} placeholder="~/projects" maxLength={4096} /></label>
            <label>Initial command<textarea name="command" defaultValue={source.initialCommand} placeholder="Command for a POSIX remote shell" rows={2} maxLength={8192} /></label>
            <div className="form-grid three">
              <label>Timeout (s)<input name="timeout" type="number" defaultValue={source.timeout ?? ''} min="1" max="120" placeholder="Default" /></label>
              <label>Keepalive (s)<input name="keepalive" type="number" defaultValue={source.keepalive ?? ''} min="0" max="3600" placeholder="Default" /></label>
              <label>Missed probes<input name="keepaliveCount" type="number" defaultValue={source.keepaliveCount ?? ''} min="1" max="20" placeholder="Default" /></label>
            </div>
            {!quick && <label>Notes<textarea name="notes" defaultValue={profile?.notes} rows={2} maxLength={16000} /></label>}
          </div>
        </details>
        {error && <p className="form-feedback danger-text" role="alert">{error}</p>}
        {testState && <p className={'form-feedback ' + (testState.waiting ? '' : testState.success ? 'success-text' : 'danger-text')}
          role={testState.success || testState.waiting ? 'status' : 'alert'}>{testState.text}</p>}
      </div>
      <footer className="modal-footer">
        <button className="button mr-auto" type="submit" value="test" disabled={testState?.waiting || saving}><FlaskConical size={15} /> Test connection</button>
        <button className="button" type="button" onClick={onClose}>Cancel</button>
        <button className="button primary-button" type="submit" disabled={saving}>{quick ? <PlugZap size={15} /> : <Save size={15} />}
          {quick ? 'Connect' : 'Save connection'}</button>
      </footer>
    </form>
  </Modal>;
}

export function folderPath(folder: Folder, folders: Folder[]): string {
  const names = [folder.name];
  let parent = folder.parentId;
  while (parent) {
    const next = folders.find(item => item.id === parent);
    if (!next) break;
    names.unshift(next.name);
    parent = next.parentId;
  }
  return names.join(' / ');
}
