import { useEffect, useState, type FormEvent } from 'react';
import { FolderOpen, FlaskConical, PlugZap, Save } from 'lucide-react';
import { blankTarget } from '../shared/defaults';
import { deviceTypes, type Folder, type Profile, type ProfileInput, type SerialSettings, type SshCompatibility, type Target } from '../shared/contracts';
import { message, Modal, value } from './ui';
import { optionLabel } from './connection-display';
import { HighlightAssignment } from './HighlightSettings';
import type { HighlightProfile } from '../shared/highlighting';

export type Editor = { kind: 'profile'; profile?: Profile; folderId?: string | null }
  | { kind: 'quick'; target?: Target; reconnectId?: string };

export function ConnectionForm({ editor, folders, highlighting, onClose, save, connect, test, testState }: {
  editor: Editor;
  folders: Folder[];
  highlighting: HighlightProfile[];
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
  const [transport, setTransport] = useState(profile?.serial ? 'serial' : 'ssh');
  const [device, setDevice] = useState<Target['deviceType']>(source.deviceType);
  const [compatibility, setCompatibility] = useState<SshCompatibility['mode']>(source.compatibility?.mode ?? 'config');
  const custom = source.compatibility?.mode === 'custom' ? source.compatibility : undefined;
  const [startup, setStartup] = useState<Target['startupMode']>(source.startupMode ??
    (profile && !profile.serial && !profile.deviceType && (source.initialDirectory || source.initialCommand) ? 'posix' : undefined));
  const serial = transport === 'serial';
  const credentials = !serial && (auth === 'password' || auth === 'key');
  const posix = startup === 'posix' || (startup !== 'none' && (!device || device === 'server'));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const form = new FormData(event.currentTarget);
    const get = (key: string) => String(form.get(key) ?? '');
    const optionalInt = (key: string) => get(key) ? Number(get(key)) : null;
    const serialConfig: SerialSettings | undefined = serial ? {
      path: get('comPort').trim().toUpperCase(), baudRate: Number(get('baudRate')), dataBits: Number(get('dataBits')) as SerialSettings['dataBits'],
      parity: get('parity') as SerialSettings['parity'], stopBits: Number(get('stopBits')) as SerialSettings['stopBits'],
      flowControl: get('flowControl') as SerialSettings['flowControl'],
    } : undefined;
    const target: Target = {
      compatibility: serial || compatibility === 'config' ? undefined : compatibility === 'custom'
        ? { mode: 'custom', kex: get('kex') || undefined, hostKey: get('hostKey') || undefined, mac: get('mac') || undefined } : { mode: compatibility },
      deviceType: device, startupMode: serial ? undefined : startup,
      name: get('name').trim() || serialConfig?.path || '', host: serialConfig?.path ?? get('host'), port: serial ? 22 : Number(get('port')),
      username: serial ? 'serial' : get('username'), auth: serial ? 'agent' : auth, keyPath: serial ? '' : path,
      timeout: optionalInt('timeout'), keepalive: optionalInt('keepalive'), keepaliveCount: optionalInt('keepaliveCount'),
      initialDirectory: !serial && !posix ? source.initialDirectory : get('directory'),
      initialCommand: !serial && !posix ? source.initialCommand : get('command'),
    };
    const secret = !credentials ? undefined : remove ? '' : get('secret') || undefined;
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
        favorite: get('favorite') === 'on', notes: get('notes'), secret, serial: serialConfig, highlight: get('highlight') || undefined,
      });
    } catch (problem) {
      setError(message(problem));
    } finally { setSaving(false); }
  }

  return <Modal title={quick ? (editor.reconnectId ? 'Reconnect to host' : 'Quick connect') : profile ? 'Edit connection' : 'New connection'}
    onClose={onClose} wide>
    <form className="modal-form" onSubmit={submit}>
      <div className="modal-body form-body">
        {!quick && <>
          <label>Display name<input name="name" defaultValue={source.name} placeholder={serial ? 'Defaults to COM port' : 'Defaults to hostname'} maxLength={120} /></label>
          <div className="form-grid">
            <label>Connection type<select value={transport} onChange={event => setTransport(event.target.value)} disabled={Boolean(profile)}>
              <option value="ssh">SSH</option><option value="serial">Serial console</option>
            </select></label>
            <label>Device type<select value={device ?? ''} onChange={event => setDevice(event.target.value as Target['deviceType'] || undefined)}>
              <option value="">Unspecified</option>{deviceTypes.map(kind => <option key={kind} value={kind}>{optionLabel(kind)}</option>)}
            </select></label>
          </div>
        </>}
        {serial ? <SerialFields initial={profile?.serial} /> : <>
        <div className="form-grid host-grid">
          <label>Host<input name="host" autoFocus required defaultValue={source.host} placeholder="server.example.com" maxLength={253} spellCheck={false} /></label>
          <label>Port<input name="port" type="number" defaultValue={source.port} min="1" max="65535" required /></label>
        </div>
        <div className="form-grid">
          <label>Username<input name="username" defaultValue={source.username} placeholder="OpenSSH default" autoComplete="off" maxLength={128} /></label>
          <label>Authentication<select value={auth} onChange={event => { setAuth(event.target.value as Target['auth']); setRemove(false); }}>
            <option value="agent">SSH agent</option><option value="password">Password</option><option value="key">Private key</option>
            <option value="keyboard">Keyboard-interactive</option>
          </select></label>
        </div>
        {auth === 'key' && <label>Private-key file<span className="input-group">
          <input value={path} onChange={event => setPath(event.target.value)} placeholder="Choose an OpenSSH private key" required maxLength={2048} />
          <button type="button" className="button" onClick={() => void value(window.relay.pickKey()).then(file => { if (file) setPath(file); }).catch(problem => setError(message(problem)))}>
            <FolderOpen size={15} /> Browse
          </button>
        </span></label>}
        {credentials && <label>{auth === 'password' ? 'Password' : 'Key passphrase'}
          <input key={auth} name="secret" type="password" autoComplete="new-password" maxLength={1023} disabled={remove}
            placeholder={profile?.hasSecret && profile.auth === auth ? 'Leave blank to keep existing credential' : auth === 'key' ? 'Optional' : undefined} />
        </label>}
        {credentials && profile?.hasSecret && profile.auth === auth &&
          <label className="checkbox"><input type="checkbox" checked={remove} onChange={event => setRemove(event.target.checked)} /> Remove saved credential</label>}
        </>}
        {!quick && <div className="form-grid">
          <label>Folder<select name="folder" defaultValue={profile?.folderId ?? (editor.kind === 'profile' ? editor.folderId : null) ?? ''}>
            <option value="">All hosts</option>{folders.map(folder => <option key={folder.id} value={folder.id}>{folderPath(folder, folders)}</option>)}
          </select></label>
          <label className="checkbox aligned"><input type="checkbox" name="favorite" defaultChecked={profile?.favorite} /> Add to favorites</label>
        </div>}
        {!quick && <HighlightAssignment profiles={highlighting} name="highlight" initial={profile?.highlight} />}
        {!serial && <details open={Boolean(source.compatibility || source.initialDirectory || source.initialCommand || source.timeout || source.keepalive !== null || profile?.notes)}>
          <summary>Advanced options</summary>
          <div className="detail-fields">
            <label>SSH compatibility<select value={compatibility} onChange={event => setCompatibility(event.target.value as SshCompatibility['mode'])}>
              <option value="config">OpenSSH config (default)</option><option value="modern">OpenSSH algorithm defaults</option>
              <option value="cisco">Legacy Cisco</option><option value="custom">Custom</option>
            </select></label>
            {compatibility === 'cisco' && <p className="compact-help">Allows SHA-1 key exchange, RSA host signatures, and HMAC-SHA1 for this connection only.</p>}
            <fieldset hidden={compatibility !== 'custom'} disabled={compatibility !== 'custom'} className="detail-fields">
              <label>KEX algorithms<input name="kex" defaultValue={custom?.kex} maxLength={1024} placeholder="Inherit OpenSSH config" spellCheck={false} /></label>
              <label>Host key algorithms<input name="hostKey" defaultValue={custom?.hostKey} maxLength={1024} placeholder="Inherit OpenSSH config" spellCheck={false} /></label>
              <label>MAC algorithms<input name="mac" defaultValue={custom?.mac} maxLength={1024} placeholder="Inherit OpenSSH config" spellCheck={false} /></label>
            </fieldset>
            {!quick && <label>Remote startup<select value={startup ?? ''} onChange={event => setStartup(event.target.value as Target['startupMode'] || undefined)}>
              <option value="">Automatic</option><option value="none">Interactive CLI only</option><option value="posix">POSIX startup options</option>
            </select></label>}
            <fieldset hidden={!posix} disabled={!posix} className="detail-fields">
            <label>Initial working directory<input name="directory" defaultValue={source.initialDirectory} placeholder="~/projects" maxLength={4096} /></label>
            <label>Initial command<textarea name="command" defaultValue={source.initialCommand} placeholder="Command for a POSIX remote shell" rows={2} maxLength={8192} /></label>
            </fieldset>
            <div className="form-grid three">
              <label>Timeout (s)<input name="timeout" type="number" defaultValue={source.timeout ?? ''} min="1" max="120" placeholder="Default" /></label>
              <label>Keepalive (s)<input name="keepalive" type="number" defaultValue={source.keepalive ?? ''} min="0" max="3600" placeholder="Default" /></label>
              <label>Missed probes<input name="keepaliveCount" type="number" defaultValue={source.keepaliveCount ?? ''} min="1" max="20" placeholder="Default" /></label>
            </div>
            {!quick && <label>Notes<textarea name="notes" defaultValue={profile?.notes} rows={2} maxLength={16000} /></label>}
          </div>
        </details>}
        {serial && <label>Notes<textarea name="notes" defaultValue={profile?.notes} rows={2} maxLength={16000} /></label>}
        {error && <p className="form-feedback danger-text" role="alert">{error}</p>}
        {testState && <p className={'form-feedback ' + (testState.waiting ? '' : testState.success ? 'success-text' : 'danger-text')}
          role={testState.success || testState.waiting ? 'status' : 'alert'}>{testState.text}</p>}
      </div>
      <footer className="modal-footer">
        {!serial && auth !== 'keyboard' ? <button className="button mr-auto" type="submit" value="test" disabled={testState?.waiting || saving}><FlaskConical size={15} /> Test connection</button> : <span className="mr-auto" />}
        <button className="button" type="button" onClick={onClose}>Cancel</button>
        <button className="button primary-button" type="submit" disabled={saving}>{quick ? <PlugZap size={15} /> : <Save size={15} />}
          {quick ? 'Connect' : 'Save connection'}</button>
      </footer>
    </form>
  </Modal>;
}

function SerialFields({ initial }: { initial?: SerialSettings }) {
  const [ports, setPorts] = useState<string[]>([]);
  const [portError, setPortError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    void value(window.relay.listSerialPorts()).then(result => {
      if (active) { setPorts(result); setPortError(''); }
    }).catch(problem => { if (active) setPortError(message(problem)); });
    return () => { active = false; };
  }, [refresh]);
  return <>
    <div className="form-grid">
      <label>COM port<span className="input-group">
        <input name="comPort" list="relay-com-ports" defaultValue={initial?.path} placeholder="COM1" pattern="[Cc][Oo][Mm][1-9][0-9]{0,3}" required />
        <button className="button" type="button" onClick={() => setRefresh(count => count + 1)}>Refresh</button>
      </span><datalist id="relay-com-ports">{ports.map(port => <option key={port} value={port} />)}</datalist></label>
      <label>Baud rate<input name="baudRate" type="number" defaultValue={initial?.baudRate ?? 9600} min="50" max="4000000" required /></label>
    </div>
    {portError && <p className="form-feedback danger-text" role="status">{portError}</p>}
    <div className="form-grid">
      <label>Data bits<select name="dataBits" defaultValue={initial?.dataBits ?? 8}>{[5, 6, 7, 8].map(bits => <option key={bits}>{bits}</option>)}</select></label>
      <label>Parity<select name="parity" defaultValue={initial?.parity ?? 'none'}>{['none', 'even', 'odd', 'mark', 'space'].map(parity => <option key={parity} value={parity}>{optionLabel(parity)}</option>)}</select></label>
      <label>Stop bits<select name="stopBits" defaultValue={initial?.stopBits ?? 1}>{[1, 1.5, 2].map(bits => <option key={bits}>{bits}</option>)}</select></label>
      <label>Flow control<select name="flowControl" defaultValue={initial?.flowControl ?? 'none'}>
        <option value="none">None</option><option value="hardware">RTS/CTS</option><option value="software">XON/XOFF</option>
      </select></label>
    </div>
  </>;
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
