import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowUpRight, CircleHelp, Copy, FolderPlus, PanelLeftOpen, Pencil, Plus, RotateCw, Search,
  Server, Settings2, ShieldCheck, Terminal, Unplug, X, Zap } from 'lucide-react';
import type { Folder, Profile, SessionRequest, SessionStart, Settings, Shell, Snapshot, State, Target, TrustRequest } from '../shared/contracts';
import { defaults } from '../shared/defaults';
import { ConnectionForm, folderPath, type Editor } from './ConnectionForm';
import { SettingsForm } from './SettingsForm';
import { Sidebar } from './Sidebar';
import { TabBar, type Tab } from './TabBar';
import { TerminalView, type TerminalHandle } from './TerminalView';
import { Confirm, IconButton, Menu, Modal, message, value, type MenuState } from './ui';

type TestState = { text: string; waiting: boolean; success?: boolean };
type Confirmation = { title: string; text: string; label: string; run: () => void };
type TextEdit = { title: string; label: string; initial: string; save: (text: string, parent: string | null) => Promise<void>;
  folder?: { id?: string; parentId: string | null } };
const live = (state: State) => state === 'active' || state === 'connecting' || state === 'reconnecting';

export function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [settings, setSettings] = useState<Settings>(defaults);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState('');
  const [menu, setMenu] = useState<MenuState>();
  const [editor, setEditor] = useState<Editor>();
  const [showSettings, setShowSettings] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation>();
  const [textEdit, setTextEdit] = useState<TextEdit>();
  const [approvals, setApprovals] = useState<TrustRequest[]>([]);
  const [problem, setProblem] = useState('');
  const [testState, setTestState] = useState<TestState>();
  const [dimensions, setDimensions] = useState<Record<string, string>>({});
  const handles = useRef(new Map<string, TerminalHandle>());
  const pending = useRef(new Map<string, SessionRequest>());
  const testId = useRef<string | undefined>(undefined);

  const toast = useCallback((error: unknown) => setProblem(message(error)), []);
  const clearMenu = useCallback(() => setMenu(undefined), []);

  const setSize = useCallback((id: string, cols: number, rows: number) => {
    const size = cols + ' × ' + rows;
    setDimensions(previous => previous[id] === size ? previous : { ...previous, [id]: size });
  }, []);

  const register = useCallback((id: string, terminal: TerminalHandle | null) => {
    if (!terminal) { handles.current.delete(id); return; }
    handles.current.set(id, terminal);
    const request = pending.current.get(id);
    if (!request) return;
    pending.current.delete(id);
    const { cols, rows } = terminal.dimensions();
    setSize(id, cols, rows);
    void value(window.relay.startSession({ id, request, cols, rows, test: false })).catch(error => {
      setTabs(previous => previous.map(tab => tab.id === id ? { ...tab, state: 'failed', message: message(error) } : tab));
    });
  }, [setSize]);

  const open = useCallback((title: string, request: SessionRequest, existingId?: string) => {
    const id = existingId ?? crypto.randomUUID();
    const publicRequest = request.kind === 'quick' ? { kind: 'quick' as const, target: request.target } : request;
    if (existingId) {
      const terminal = handles.current.get(id);
      const size = terminal?.dimensions() ?? { cols: 80, rows: 24 };
      void value(window.relay.closeSession(id)).then(() => value(window.relay.startSession({ id, request, ...size, test: false })))
        .catch(error => {
          setTabs(previous => previous.map(tab => tab.id === id ? { ...tab, state: 'failed', message: message(error) } : tab));
        });
      setTabs(previous => previous.map(tab => tab.id === id ? { ...tab, request: publicRequest, state: 'connecting', message: undefined } : tab));
    } else {
      pending.current.set(id, request);
      setTabs(previous => [...previous, { id, title, request: publicRequest, state: 'connecting' }]);
    }
    setActive(id);
  }, []);

  useEffect(() => {
    const unsubscribe = window.relay.onSession(event => {
      if (event.type === 'data') { handles.current.get(event.id)?.write(event.data); return; }
      if (event.id === testId.current) {
        const finished = event.state === 'closed' || event.state === 'failed';
        setTestState({
          text: event.message || 'Testing SSH authentication…', waiting: !finished,
          success: event.state === 'closed',
        });
        if (finished) testId.current = undefined;
        return;
      }
      setTabs(previous => previous.map(tab => tab.id === event.id ? { ...tab, state: event.state, message: event.message } : tab));
    });
    const onTrust = window.relay.onTrust(event => setApprovals(previous =>
      event.type === 'request' ? [...previous, event.request] : previous.filter(item => item.id !== event.id)));
    const onClose = window.relay.onWindowClose(() => {
      setConfirm({ title: 'Close Relay?', text: 'Closing Relay will end all live terminal sessions.', label: 'Close Relay',
        run: () => { void value(window.relay.approveWindowClose()).catch(toast); } });
    });
    void value(window.relay.snapshot()).then(data => {
      setSnapshot(data);
      setSettings(data.settings);
      const shell = data.shells.find(candidate => candidate.id === data.settings.defaultShell) ?? data.shells[0];
      if (shell) open(shell.label, { kind: 'local', shellId: shell.id });
    }).catch(toast);
    return () => { unsubscribe(); onTrust(); onClose(); };
  }, [open, toast]);

  async function refresh() { setSnapshot(await value(window.relay.snapshot())); }
  const action = (call: Promise<unknown>) => void call.then(refresh).catch(toast);

  function saveSettings(next: Settings) {
    setSettings(next);
    return value(window.relay.saveSettings(next)).catch(error => {
      void value(window.relay.snapshot()).then(record => setSettings(record.settings)).catch(toast);
      throw error;
    });
  }

  const current = tabs.find(tab => tab.id === active);
  const shells = snapshot?.shells ?? [];
  const profiles = snapshot?.profiles ?? [];
  const folders = snapshot?.folders ?? [];
  const displayName = (profile: Profile) => profile.name || profile.host;

  function openShell(shell?: Shell) {
    const selected = shell ?? shells.find(item => item.id === settings.defaultShell) ?? shells[0];
    if (selected) open(selected.label, { kind: 'local', shellId: selected.id });
    else if (snapshot) toast('No supported Windows shell is available.');
  }
  function chooseShells(x: number, y: number) {
    setMenu({ x, y, items: [
      ...shells.map(shell => ({ label: shell.label, icon: <Terminal size={14} />, run: () => openShell(shell) })),
      { label: 'Quick connect…', icon: <Zap size={14} />, run: () => setEditor({ kind: 'quick' }), divider: Boolean(shells.length) },
    ] });
  }

  function closeTab(id: string) {
    const index = tabs.findIndex(tab => tab.id === id);
    const tab = tabs[index];
    if (!tab) return;
    const run = () => {
      pending.current.delete(id);
      void value(window.relay.closeSession(id)).catch(toast);
      setTabs(previous => previous.filter(item => item.id !== id));
      setActive(previous => previous === id ? tabs[index + 1]?.id ?? tabs[index - 1]?.id ?? '' : previous);
      setDimensions(previous => { const next = { ...previous }; delete next[id]; return next; });
    };
    if (live(tab.state) && settings.confirmClose) {
      setConfirm({ title: 'Close this session?', text: 'Closing ' + tab.title + ' will end its terminal process.', label: 'Close session', run });
    } else run();
  }

  function reconnect(tab: Tab) {
    if (tab.request.kind === 'quick') setEditor({ kind: 'quick', target: tab.request.target, reconnectId: tab.id });
    else void value(window.relay.reconnect(tab.id)).catch(toast);
  }

  function tabContext(tab: Tab, x: number, y: number) {
    setMenu({ x, y, items: [
      { label: 'Rename tab', icon: <Pencil size={14} />, run: () => setTextEdit({
        title: 'Rename tab', label: 'Tab name', initial: tab.title, save: async title => {
          setTabs(previous => previous.map(item => item.id === tab.id ? { ...item, title } : item));
        },
      }) },
      { label: 'Duplicate tab', icon: <Copy size={14} />, run: () => {
        if (tab.request.kind === 'quick') setEditor({ kind: 'quick', target: tab.request.target });
        else open(tab.title, tab.request);
      } },
      { label: 'Disconnect', icon: <Unplug size={14} />, disabled: !live(tab.state), run: () => void value(window.relay.disconnect(tab.id)).catch(toast) },
      { label: 'Reconnect', icon: <RotateCw size={14} />, disabled: live(tab.state), run: () => reconnect(tab) },
      { label: 'Close tab', icon: <X size={14} />, divider: true, run: () => closeTab(tab.id) },
    ] });
  }

  function reorder(source: string, destination: string) {
    setTabs(previous => {
      const from = previous.findIndex(tab => tab.id === source);
      const to = previous.findIndex(tab => tab.id === destination);
      const moved = previous[from];
      if (!moved || to < 0 || from === to) return previous;
      const next = previous.filter(tab => tab.id !== source);
      next.splice(to, 0, moved);
      return next;
    });
  }

  function editFolder(folder?: Folder, parentId: string | null = null) {
    setTextEdit({ title: folder ? 'Edit folder' : 'New folder', label: 'Folder name', initial: folder?.name ?? '',
      folder: { id: folder?.id, parentId: folder?.parentId ?? parentId },
      save: async (name, parentId) => { await value(window.relay.saveFolder({ id: folder?.id ?? crypto.randomUUID(), name, parentId })); await refresh(); },
    });
  }

  function dismissEditor() {
    if (testId.current) {
      void value(window.relay.closeSession(testId.current)).catch(toast);
      testId.current = undefined;
    }
    setTestState(undefined);
    setEditor(undefined);
  }

  function test(target: Target, secret?: string, profileId?: string) {
    const id = crypto.randomUUID();
    testId.current = id;
    setTestState({ text: 'Testing SSH authentication…', waiting: true });
    const request: SessionStart['request'] = { kind: 'quick', target, secret };
    void value(window.relay.startSession({ id, request, cols: 80, rows: 24, test: true, credentialProfileId: profileId })).catch(error => {
      if (testId.current === id) {
        testId.current = undefined;
        setTestState({ text: message(error), waiting: false });
      }
    });
  }

  const statuses = new Map<string, State>();
  const ranking: Record<State, number> = { active: 5, reconnecting: 4, connecting: 3, failed: 2, closed: 1 };
  for (const tab of tabs) {
    if (tab.request.kind !== 'saved') continue;
    const previous = statuses.get(tab.request.profileId);
    if (!previous || ranking[tab.state] > ranking[previous]) statuses.set(tab.request.profileId, tab.state);
  }

  useEffect(() => {
    const hotkeys = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey || document.querySelector('dialog[open]')) return;
      const key = event.key.toLowerCase();
      if (key === 'k' && !event.shiftKey) { event.preventDefault(); setEditor({ kind: 'quick' }); }
      if (key === 't' && event.shiftKey) { event.preventDefault(); openShell(); }
      if (key === 'b' && event.shiftKey) { event.preventDefault(); void saveSettings({ ...settings, sidebarCollapsed: !settings.sidebarCollapsed }).catch(toast); }
      if (key === 'w' && !event.shiftKey && active) { event.preventDefault(); closeTab(active); }
      if (key === 'tab' && tabs.length) {
        event.preventDefault();
        const index = tabs.findIndex(tab => tab.id === active);
        const next = tabs[(index + (event.shiftKey ? -1 : 1) + tabs.length) % tabs.length];
        if (next) setActive(next.id);
      }
    };
    document.addEventListener('keydown', hotkeys, true);
    return () => document.removeEventListener('keydown', hotkeys, true);
  });

  function decide(request: TrustRequest, approved: boolean) {
    setApprovals(previous => previous.filter(item => item.id !== request.id));
    action(value(window.relay.trust(request.id, approved)));
  }

  const approval = approvals[0];
  const toggleSidebar = () => void saveSettings({ ...settings, sidebarCollapsed: !settings.sidebarCollapsed }).catch(toast);
  const terminalMessage = current?.message;
  const securityWarning = /SSH HOST KEY/i.test(terminalMessage ?? '');
  const kindLabel = current?.request.kind === 'local' ? 'Local' : 'SSH';
  const stateLabel = current ? {
    active: current.request.kind === 'local' ? 'Running' : 'Connected', connecting: 'Connecting',
    reconnecting: 'Reconnecting', closed: 'Disconnected', failed: 'Failed',
  }[current.state] : '';

  return <div className="app">
    <header className="titlebar">
      <span className="brand"><span className="brand-mark"><Terminal size={15} strokeWidth={2.2} /></span>Relay</span>
    </header>
    <div className="work-area">
      {!settings.sidebarCollapsed && <Sidebar profiles={profiles} folders={folders} statuses={statuses} width={settings.sidebarWidth}
        onResize={(width, done) => {
          const next = { ...settings, sidebarWidth: width };
          if (done) void saveSettings(next).catch(toast); else setSettings(next);
        }} collapse={toggleSidebar} settings={() => setShowSettings(true)} quick={() => setEditor({ kind: 'quick' })}
        newConnection={folderId => setEditor({ kind: 'profile', folderId })} editConnection={profile => setEditor({ kind: 'profile', profile })}
        openConnection={profile => open(displayName(profile), { kind: 'saved', profileId: profile.id })}
        duplicateConnection={profile => action(value(window.relay.duplicateProfile(profile.id)))}
        deleteConnection={profile => setConfirm({ title: 'Delete connection?', text: 'Remove ' + displayName(profile) + ' and its saved credential from Relay?',
          label: 'Delete connection', run: () => action(value(window.relay.deleteProfile(profile.id))) })}
        favorite={profile => action(value(window.relay.favorite(profile.id, !profile.favorite)))}
        newFolder={id => editFolder(undefined, id)} editFolder={editFolder}
        deleteFolder={folder => setConfirm({ title: 'Delete folder?', text: 'The contents of ' + folder.name + ' will move up one level.',
          label: 'Delete folder', run: () => action(value(window.relay.deleteFolder(folder.id))) })}
        move={(item, parent) => {
          if (item.kind === 'profile') action(value(window.relay.moveProfile(item.id, parent)));
          else {
            const folder = folders.find(itemFolder => itemFolder.id === item.id);
            if (folder) action(value(window.relay.saveFolder({ ...folder, parentId: parent })));
          }
        }} menu={setMenu} />}
      <main className="workspace">
        <div className="tab-strip">
          {settings.sidebarCollapsed && <div className="collapsed-tools">
            <IconButton label="Expand sidebar" onClick={toggleSidebar}><PanelLeftOpen size={17} /></IconButton>
            <IconButton label="Quick connect" onClick={() => setEditor({ kind: 'quick' })}><Zap size={15} /></IconButton>
            <IconButton label="Settings" onClick={() => setShowSettings(true)}><Settings2 size={15} /></IconButton>
          </div>}
          <TabBar tabs={tabs} active={active} select={id => { setActive(id); handles.current.get(id)?.focus(); }}
            close={closeTab} context={tabContext} reorder={reorder} local={() => openShell()} shells={chooseShells} />
        </div>
        <div className="terminal-area">
          {tabs.map(tab => <TerminalView key={tab.id} id={tab.id} visible={tab.id === active} state={tab.state}
            register={register} onSize={setSize} settings={settings} menu={setMenu} error={toast} />)}
          {!current && <div className="empty-workspace">
            <Terminal size={25} /><p>{snapshot ? 'No open terminal sessions' : 'Loading Relay…'}</p>
            {snapshot && <div><button className="button" type="button" onClick={() => openShell()}><Plus size={15} /> Local terminal</button>
              <button className="button" type="button" onClick={() => setEditor({ kind: 'quick' })}><Zap size={15} /> Quick connect</button></div>}
          </div>}
          {current && terminalMessage && <div className={'session-banner ' + (current.state === 'failed' ? 'session-error' : '') + (securityWarning ? ' security-warning' : '')}
            role={current.state === 'failed' ? 'alert' : 'status'}>
            {current.state === 'failed' ? <AlertTriangle size={17} /> : <CircleHelp size={16} />}
            <span>{terminalMessage}</span>
            {(current.state === 'failed' || current.state === 'closed') &&
              <button type="button" className="button" onClick={() => reconnect(current)}><RotateCw size={14} /> Reconnect</button>}
            {securityWarning && <button type="button" className="button" onClick={() => setShowSettings(true)}>Settings <ArrowUpRight size={14} /></button>}
          </div>}
          {problem && <div className="toast" role="alert"><AlertTriangle size={16} /><span>{problem}</span>
            <IconButton label="Dismiss message" onClick={() => setProblem('')}><X size={15} /></IconButton></div>}
        </div>
        <footer className="status-bar">
          {current ? <>
            <span className={'status-dot ' + current.state} /><span>{stateLabel}</span><span className="status-divider" />
            {current.request.kind === 'local' ? <Terminal size={13} /> : <Server size={13} />}<span>{kindLabel}</span>
            <span className="status-spacer" /><span>UTF-8</span><span className="status-divider" />
            <span className="terminal-size">{dimensions[current.id]}</span><span className="status-divider" />
            <IconButton label="Find in terminal" onClick={() => handles.current.get(current.id)?.search()}><Search size={14} /></IconButton>
            {live(current.state) ? <IconButton label="Disconnect session" onClick={() => void value(window.relay.disconnect(current.id)).catch(toast)}><Unplug size={14} /></IconButton>
              : <IconButton label="Reconnect session" onClick={() => reconnect(current)}><RotateCw size={14} /></IconButton>}
          </> : <span>Ready</span>}
        </footer>
      </main>
    </div>
    {menu && <Menu menu={menu} onClose={clearMenu} />}
    {editor && <ConnectionForm editor={editor} folders={folders} onClose={dismissEditor}
      save={async profile => { await value(window.relay.saveProfile(profile)); await refresh(); dismissEditor(); }}
      connect={(target, secret, id) => {
        const reconnectTarget = id ? { ...target, initialDirectory: '', initialCommand: '' } : target;
        open(target.name || target.host || 'SSH', { kind: 'quick', target: reconnectTarget, secret }, id);
        dismissEditor();
      }} test={test} testState={testState} />}
    {showSettings && <SettingsForm settings={settings} shells={shells} hostKeys={snapshot?.hostKeys ?? []}
      onClose={() => setShowSettings(false)} save={async next => { await saveSettings(next); setShowSettings(false); }}
      forget={async key => { await value(window.relay.forgetHost(key.host, key.port)); await refresh(); }} />}
    {textEdit && <TextEditor edit={textEdit} folders={folders} onClose={() => setTextEdit(undefined)} />}
    {confirm && <Confirm title={confirm.title} text={confirm.text} label={confirm.label} danger onConfirm={() => {
      setConfirm(undefined); confirm.run();
    }} onClose={() => setConfirm(undefined)} />}
    {approval && <Modal key={approval.id} title="Verify SSH host key" onClose={() => decide(approval, false)} alert>
      <div className="modal-body trust-body">
        <ShieldCheck size={24} /><div><p>Verify this fingerprint with a trusted source before connecting to <strong>{approval.host}</strong> on port {approval.port}.</p>
          <div className="fingerprint"><small>{approval.type}</small><code>{approval.fingerprint}</code></div></div>
      </div>
      <footer className="modal-footer">
        <button type="button" className="button" autoFocus onClick={() => decide(approval, false)}>Reject</button>
        <button type="button" className="button primary-button" onClick={() => decide(approval, true)}>Trust and connect</button>
      </footer>
    </Modal>}
  </div>;
}

function TextEditor({ edit, folders, onClose }: { edit: TextEdit; folders: Folder[]; onClose: () => void }) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const isDescendant = (folder: Folder, parent: string): boolean => {
    if (folder.id === parent) return true;
    const next = folders.find(item => item.id === folder.parentId);
    return next ? isDescendant(next, parent) : false;
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get('name') ?? '').trim();
    if (!name) { setError('Enter a name.'); return; }
    setError(''); setSaving(true);
    try { await edit.save(name, String(fields.get('parent') ?? '') || null); onClose(); }
    catch (problem) { setError(message(problem)); } finally { setSaving(false); }
  }
  return <Modal title={edit.title} onClose={onClose}>
    <form className="modal-form" onSubmit={submit}>
      <div className="modal-body form-body">
        <label>{edit.label}<input name="name" autoFocus defaultValue={edit.initial} required maxLength={100} /></label>
        {edit.folder && <label>Parent folder<select name="parent" defaultValue={edit.folder.parentId ?? ''}>
          <option value="">All hosts</option>
          {folders.filter(folder => !edit.folder?.id || !isDescendant(folder, edit.folder.id))
            .map(folder => <option key={folder.id} value={folder.id}>{folderPath(folder, folders)}</option>)}
        </select></label>}
        {error && <p className="form-feedback danger-text" role="alert">{error}</p>}
      </div>
      <footer className="modal-footer"><button className="button" type="button" onClick={onClose}>Cancel</button>
        <button className="button primary-button" type="submit" disabled={saving}>{edit.folder && !edit.folder.id ? <FolderPlus size={15} /> : null} Save</button>
      </footer>
    </form>
  </Modal>;
}
