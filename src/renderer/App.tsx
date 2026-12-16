import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowUpRight, Cable, CircleHelp, Command, Copy, Eraser, FolderPlus, Maximize2, PanelLeftOpen, Pencil,
  Plus, RotateCw, Search, Server, Settings2, ShieldCheck, Split, Terminal, Unplug, X, Zap } from 'lucide-react';
import { folderColors, type Folder, type FolderColor, type Profile, type SessionStart, type Settings, type Shell, type Snapshot,
  type Snippet, type SplitAxis, type State, type Target, type TrustRequest, type WorkspacePane, type WorkspaceTab } from '../shared/contracts';
import { defaults } from '../shared/defaults';
import { changeNode, panes } from '../shared/layout';
import { shortcutFor } from '../shared/shortcuts';
import { cleanClipboard, multipleLines } from '../shared/terminal-input';
import { BackupDialog } from './BackupDialog';
import { ConnectionForm, folderPath, type Editor } from './ConnectionForm';
import { connectionDetail, connectionIcon, folderPalette, optionLabel } from './connection-display';
import { Palette, type PaletteItem } from './Palette';
import { PaneBoard } from './PaneBoard';
import { SettingsForm } from './SettingsForm';
import { HighlightAssignment } from './HighlightSettings';
import { defaultHighlightConfig, resolveHighlightProfile, type HighlightProfile } from '../shared/highlighting';
import { Sidebar } from './Sidebar';
import { SnippetManager, snippetScope } from './SnippetManager';
import { TabBar } from './TabBar';
import { live, useWorkspace, type SplitTarget } from './useWorkspace';
import { Confirm, IconButton, Menu, Modal, message, value, type MenuState } from './ui';

type TestState = { text: string; waiting: boolean; success?: boolean };
type Confirmation = { title: string; text: string; label: string; run: () => void };
type TextEdit = { title: string; label: string; initial: string; save: (text: string, parent: string | null, color: FolderColor, highlight?: string) => Promise<void>;
  folder?: { id?: string; parentId: string | null; color?: FolderColor; colorOnly?: boolean; highlight?: string } };

export function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [settings, setSettings] = useState<Settings>(defaults);
  const [menu, setMenu] = useState<MenuState>();
  const [editor, setEditor] = useState<Editor>();
  const [showSettings, setShowSettings] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation>();
  const [textEdit, setTextEdit] = useState<TextEdit>();
  const [approvals, setApprovals] = useState<TrustRequest[]>([]);
  const [problem, setProblem] = useState('');
  const [testState, setTestState] = useState<TestState>();
  const [palette, setPalette] = useState<'commands' | SplitTarget>();
  const [showSnippets, setShowSnippets] = useState(false);
  const [backup, setBackup] = useState<'import' | 'export'>();
  const [drafts, setDrafts] = useState<Record<string, Snippet>>({});
  const testId = useRef<string | undefined>(undefined);
  const hotkey = useRef<(event: KeyboardEvent) => void>(() => undefined);
  const toast = useCallback((error: unknown) => setProblem(message(error)), []);
  const clearMenu = useCallback(() => setMenu(undefined), []);
  const workspace = useWorkspace(toast);
  const { open, restore, event: sessionEvent } = workspace;
  const { tabs, activeTab } = workspace.layout;
  const tab = tabs.find(item => item.id === activeTab);
  const current = tab && panes(tab.root).find(pane => pane.id === tab.activePane);
  const activeState = current && workspace.runtime[current.id];

  useEffect(() => {
    const unsubscribe = window.relay.onSession(event => {
      if (event.type === 'state' && event.id === testId.current) {
        const finished = event.state === 'closed' || event.state === 'failed';
        setTestState({ text: event.message || 'Testing SSH authentication…', waiting: !finished, success: event.state === 'closed' });
        if (finished) testId.current = undefined;
      } else sessionEvent(event);
    });
    const onTrust = window.relay.onTrust(event => setApprovals(previous =>
      event.type === 'request' ? [...previous, event.request] : previous.filter(item => item.id !== event.id)));
    const onClose = window.relay.onWindowClose(() => {
      setConfirm({ title: 'Close Relay?', text: 'Closing Relay will end all live terminal sessions.', label: 'Close Relay',
        run: () => { void value(window.relay.approveWindowClose()).catch(toast); } });
    });
    const onKey = (event: KeyboardEvent) => hotkey.current(event);
    document.addEventListener('keydown', onKey, true);
    void value(window.relay.snapshot()).then(data => {
      setSnapshot(data);
      setSettings(data.settings);
      restore(data.workspace);
      if (!data.workspace) {
        const shell = data.shells.find(candidate => candidate.id === data.settings.defaultShell) ?? data.shells[0];
        if (shell) open(shell.label, { kind: 'local', shellId: shell.id });
      }
    }).catch(toast);
    return () => { unsubscribe(); onTrust(); onClose(); document.removeEventListener('keydown', onKey, true); };
  }, [open, restore, sessionEvent, toast]);

  async function refresh() { setSnapshot(await value(window.relay.snapshot())); }
  const action = (call: Promise<unknown>) => void call.then(refresh).catch(toast);

  function saveSettings(next: Settings) {
    setSettings(next);
    return value(window.relay.saveSettings(next)).catch(error => {
      void value(window.relay.snapshot()).then(record => setSettings(record.settings)).catch(toast);
      throw error;
    });
  }

  const shells = snapshot?.shells ?? [];
  const profiles = snapshot?.profiles ?? [];
  const folders = snapshot?.folders ?? [];
  const highlighting = snapshot?.highlighting ?? defaultHighlightConfig;
  const highlightProfiles = useMemo(() => new Map(snapshot?.profiles.map(profile => [profile.id, profile])), [snapshot?.profiles]);
  const highlightFolders = useMemo(() => new Map(snapshot?.folders.map(folder => [folder.id, folder])), [snapshot?.folders]);
  const paneHighlight = (pane: WorkspacePane) => resolveHighlightProfile(highlighting,
    pane.request.kind === 'saved' ? highlightProfiles.get(pane.request.profileId) : undefined, highlightFolders);
  const displayName = (profile: Profile) => profile.name || profile.host;

  function openShell(shell?: Shell, target?: SplitTarget) {
    const selected = shell ?? shells.find(item => item.id === settings.defaultShell) ?? shells[0];
    if (selected) open(selected.label, { kind: 'local', shellId: selected.id }, target);
    else if (snapshot) toast('No supported Windows shell is available.');
  }
  function chooseShells(x: number, y: number) {
    setMenu({ x, y, items: [
      ...shells.map(shell => ({ label: shell.label, icon: <Terminal size={14} />, run: () => openShell(shell) })),
      { label: 'Quick connect…', icon: <Zap size={14} />, run: () => setEditor({ kind: 'quick' }), divider: Boolean(shells.length) },
    ] });
  }

  function removeDrafts(ids: string[]) {
    setDrafts(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => !ids.includes(id))));
  }

  function closeTab(id: string) {
    const selected = tabs.find(item => item.id === id);
    if (!selected) return;
    const entries = panes(selected.root);
    const run = () => { removeDrafts(entries.map(pane => pane.id)); workspace.closeTab(id); };
    if (entries.some(pane => live(workspace.runtime[pane.id]?.state)) && settings.confirmClose) {
      setConfirm({ title: 'Close this session?', text: 'Closing ' + selected.title + ' will end its terminal sessions.', label: 'Close session', run });
    } else run();
  }
  function closePane(owner: WorkspaceTab, pane: WorkspacePane) {
    if (owner.root.kind === 'pane') { closeTab(owner.id); return; }
    const run = () => { removeDrafts([pane.id]); workspace.closePane(owner, pane.id); };
    if (settings.confirmClose && live(workspace.runtime[pane.id]?.state)) {
      setConfirm({ title: 'Close this pane?', text: 'Closing ' + pane.title + ' will end its terminal process.', label: 'Close pane', run });
    } else run();
  }
  function reconnect(pane: WorkspacePane) {
    if (pane.request.kind === 'empty') {
      setEditor({ kind: 'quick', target: workspace.runtime[pane.id]?.quick, reconnectId: pane.id });
    } else workspace.reconnect(pane);
  }
  const reconnectable = tabs.flatMap(item => panes(item.root)).filter(pane =>
    pane.request.kind === 'saved' && profiles.some(profile => pane.request.kind === 'saved' && profile.id === pane.request.profileId)
    && !live(workspace.runtime[pane.id]?.state));

  function split(axis: SplitAxis, owner = tab, pane = current) {
    if (owner && pane) setPalette({ tabId: owner.id, paneId: pane.id, axis });
  }
  function maximize(owner: WorkspaceTab, pane: WorkspacePane) {
    workspace.update(previous => ({ ...previous, tabs: previous.tabs.map(item => item.id === owner.id ? {
      ...item, activePane: pane.id, maximized: item.maximized ? undefined : pane.id,
    } : item) }));
  }
  function paneContext(owner: WorkspaceTab, pane: WorkspacePane, x: number, y: number) {
    const active = live(workspace.runtime[pane.id]?.state);
    setMenu({ x, y, items: [
      { label: 'Split vertically', run: () => split('vertical', owner, pane), icon: <Split size={14} /> },
      { label: 'Split horizontally', run: () => split('horizontal', owner, pane), icon: <Split size={14} /> },
      { label: owner.maximized ? 'Restore pane' : 'Maximize pane', run: () => maximize(owner, pane), disabled: owner.root.kind === 'pane', icon: <Maximize2 size={14} /> },
      { label: 'Disconnect pane', disabled: !active, run: () => void value(window.relay.disconnect(pane.id)).catch(toast), icon: <Unplug size={14} /> },
      { label: 'Reconnect pane', disabled: active, run: () => reconnect(pane), icon: <RotateCw size={14} /> },
      { label: 'Close pane', divider: true, run: () => closePane(owner, pane), icon: <X size={14} /> },
    ] });
  }
  function tabContext(owner: WorkspaceTab, x: number, y: number) {
    const pane = panes(owner.root).find(item => item.id === owner.activePane);
    if (!pane) return;
    setMenu({ x, y, items: [
      { label: 'Rename tab', icon: <Pencil size={14} />, run: () => setTextEdit({
        title: 'Rename tab', label: 'Tab name', initial: owner.title, save: async title => {
          workspace.update(previous => ({ ...previous, tabs: previous.tabs.map(item => item.id === owner.id ? { ...item, title } : item) }));
        },
      }) },
      { label: 'Duplicate tab', icon: <Copy size={14} />, run: () => {
        if (pane.request.kind === 'empty') setEditor({ kind: 'quick', target: workspace.runtime[pane.id]?.quick });
        else open(owner.title, pane.request);
      } },
      { label: 'Split vertically', icon: <Split size={14} />, run: () => split('vertical', owner, pane) },
      { label: 'Split horizontally', icon: <Split size={14} />, run: () => split('horizontal', owner, pane) },
      { label: 'Disconnect', icon: <Unplug size={14} />, disabled: !live(workspace.runtime[pane.id]?.state), run: () => void value(window.relay.disconnect(pane.id)).catch(toast) },
      { label: 'Reconnect', icon: <RotateCw size={14} />, disabled: live(workspace.runtime[pane.id]?.state), run: () => reconnect(pane) },
      { label: 'Close tab', icon: <X size={14} />, divider: true, run: () => closeTab(owner.id) },
    ] });
  }

  function reorder(source: string, destination: string) {
    workspace.update(previous => {
      const moved = previous.tabs.find(item => item.id === source);
      const to = previous.tabs.findIndex(item => item.id === destination);
      if (!moved || to < 0 || source === destination) return previous;
      const next = previous.tabs.filter(item => item.id !== source);
      next.splice(to, 0, moved);
      return { ...previous, tabs: next };
    });
  }
  function resizePane(owner: string, id: string, ratio: number) {
    workspace.update(previous => ({ ...previous, tabs: previous.tabs.map(item => item.id === owner ? {
      ...item, root: changeNode(item.root, id, node => node.kind === 'split' ? { ...node, ratio } : node),
    } : item) }));
  }

  function editFolder(folder?: Folder, parentId: string | null = null, colorOnly = false) {
    setTextEdit({ title: colorOnly ? 'Folder color' : folder ? 'Edit folder' : 'New folder', label: 'Folder name', initial: folder?.name ?? '',
      folder: { id: folder?.id, parentId: folder?.parentId ?? parentId, color: folder?.color, colorOnly, highlight: folder?.highlight },
      save: async (name, parentId, color, highlight) => {
        await value(window.relay.saveFolder({ id: folder?.id ?? crypto.randomUUID(), name, parentId, color, highlight }));
        await refresh();
      },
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

  function useSnippet(item: Snippet, execute: boolean, paneId = current?.id) {
    if (!cleanClipboard(item.command).trim()) { toast('Enter a snippet command first.'); return; }
    const terminal = paneId && workspace.handles.current.get(paneId);
    if (!paneId || !terminal || workspace.runtime[paneId]?.state !== 'active') { toast('Select a connected terminal pane first.'); return; }
    const run = () => requestAnimationFrame(() => {
      if (workspace.handles.current.get(paneId) !== terminal) return;
      if (terminal.snippet(item.command, execute)) removeDrafts([paneId]);
      else setDrafts(previous => ({ ...previous, [paneId]: item }));
    });
    if (execute && settings.confirmMultiline && multipleLines(item.command)) {
      setConfirm({ title: 'Execute multiline snippet?', text: 'Send all lines of ' + item.name + ' to this terminal?',
        label: 'Execute snippet', run });
    } else run();
  }
  const scopeProfile = current?.request.kind === 'saved' ? profiles.find(profile =>
    current.request.kind === 'saved' && profile.id === current.request.profileId) : undefined;
  const scopeFolders = new Set<string>();
  let parent = scopeProfile?.folderId;
  while (parent && !scopeFolders.has(parent)) {
    scopeFolders.add(parent);
    parent = folders.find(folder => folder.id === parent)?.parentId;
  }
  const snippets = snapshot?.snippets ?? [];
  const eligible = snippets.filter(item => item.scope.kind === 'global'
    || item.scope.kind === 'server' && item.scope.id === scopeProfile?.id
    || item.scope.kind === 'folder' && scopeFolders.has(item.scope.id))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite));

  const statuses = new Map<string, State>();
  const ranking: Record<State, number> = { active: 5, reconnecting: 4, connecting: 3, failed: 2, closed: 1 };
  for (const owner of tabs) for (const pane of panes(owner.root)) {
    if (pane.request.kind !== 'saved') continue;
    const state = workspace.runtime[pane.id]?.state;
    const previous = statuses.get(pane.request.profileId);
    if (state && (!previous || ranking[state] > ranking[previous])) statuses.set(pane.request.profileId, state);
  }
  function cycleTab(direction: number) {
    if (!tabs.length) return;
    const index = tabs.findIndex(item => item.id === activeTab);
    const next = tabs[(index + direction + tabs.length) % tabs.length];
    if (next) workspace.select(next.id);
  }
  function cyclePane(direction: number) {
    if (!tab) return;
    const entries = panes(tab.root);
    const index = entries.findIndex(item => item.id === tab.activePane);
    const next = entries[(index + direction + entries.length) % entries.length];
    if (next) workspace.select(tab.id, next.id);
  }
  const shortcuts: Record<keyof Settings['shortcuts'], () => void> = {
    palette: () => setPalette('commands'), newTab: () => openShell(), closeTab: () => closeTab(activeTab),
    nextTab: () => cycleTab(1), previousTab: () => cycleTab(-1),
    sidebar: () => void saveSettings({ ...settings, sidebarCollapsed: !settings.sidebarCollapsed }).catch(toast),
    splitVertical: () => split('vertical'), splitHorizontal: () => split('horizontal'),
    nextPane: () => cyclePane(1), previousPane: () => cyclePane(-1),
    maximizePane: () => { if (tab && current && tab.root.kind === 'split') maximize(tab, current); },
    closePane: () => { if (tab && current) closePane(tab, current); },
    reconnect: () => { if (current && !live(activeState?.state)) reconnect(current); },
    snippets: () => setShowSnippets(true), settings: () => setShowSettings(true),
    clearTerminal: () => { if (current) workspace.handles.current.get(current.id)?.clear(); },
  };
  hotkey.current = event => {
    if (event.defaultPrevented || event.isComposing || event.repeat || document.querySelector('dialog[open]')) return;
    const binding = shortcutFor(event);
    const name = binding && (Object.keys(settings.shortcuts) as (keyof Settings['shortcuts'])[])
      .find(key => settings.shortcuts[key] === binding);
    if (!name) return;
    event.preventDefault();
    event.stopPropagation();
    shortcuts[name]();
  };

  function paletteItems(): PaletteItem[] {
    const target = palette === 'commands' ? undefined : palette;
    const sources: PaletteItem[] = [
      ...profiles.map(profile => {
        const DeviceIcon = connectionIcon(profile);
        return { id: 'connect:' + profile.id, label: profile.name, detail: connectionDetail(profile), icon: <DeviceIcon size={15} />,
          run: () => open(profile.name, { kind: 'saved', profileId: profile.id }, target) };
      }),
      ...shells.map(shell => ({ id: 'shell:' + shell.id, label: shell.label, detail: 'Local terminal',
        icon: <Terminal size={15} />, run: () => openShell(shell, target) })),
    ];
    if (target) return sources;
    const commands: PaletteItem[] = [
      { id: 'quick', label: 'Quick connect', icon: <Zap size={15} />, run: () => setEditor({ kind: 'quick' }) },
      { id: 'newTab', label: 'New local tab', shortcut: settings.shortcuts.newTab, run: shortcuts.newTab },
      { id: 'newProfile', label: 'New connection', run: () => setEditor({ kind: 'profile' }) },
      { id: 'manage', label: 'Manage connections', run: () => {
        if (settings.sidebarCollapsed) shortcuts.sidebar();
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.sidebar-search input')?.focus());
      } },
      { id: 'settings', label: 'Settings', shortcut: settings.shortcuts.settings, icon: <Settings2 size={15} />, run: shortcuts.settings },
      { id: 'snippets', label: 'Manage snippets', shortcut: settings.shortcuts.snippets, run: shortcuts.snippets },
    ];
    if (tab) commands.push(
      { id: 'splitV', label: 'Split vertically', shortcut: settings.shortcuts.splitVertical, run: shortcuts.splitVertical },
      { id: 'splitH', label: 'Split horizontally', shortcut: settings.shortcuts.splitHorizontal, run: shortcuts.splitHorizontal },
      { id: 'nextPane', label: 'Next pane', shortcut: settings.shortcuts.nextPane, run: shortcuts.nextPane },
      { id: 'previousPane', label: 'Previous pane', shortcut: settings.shortcuts.previousPane, run: shortcuts.previousPane },
      { id: 'closePane', label: 'Close pane', shortcut: settings.shortcuts.closePane, run: shortcuts.closePane },
      { id: 'maximizePane', label: 'Maximize or restore pane', shortcut: settings.shortcuts.maximizePane, run: shortcuts.maximizePane },
    );
    if (current && workspace.handles.current.has(current.id)) commands.push({
      id: 'clearTerminal', label: 'Clear terminal', detail: 'Clear the active pane and its scrollback',
      shortcut: settings.shortcuts.clearTerminal, icon: <Eraser size={15} />, run: shortcuts.clearTerminal,
    });
    if (current && !live(activeState?.state)) commands.push({ id: 'reconnect', label: 'Reconnect pane', shortcut: settings.shortcuts.reconnect, run: shortcuts.reconnect });
    if (reconnectable.length) commands.push({ id: 'reconnectAll', label: 'Reconnect all saved sessions',
      icon: <RotateCw size={15} />, run: () => reconnectable.forEach(workspace.reconnect) });
    return [...commands, ...sources, ...tabs.map(item => ({ id: 'tab:' + item.id, label: 'Switch to ' + item.title,
      detail: 'Terminal tab', run: () => workspace.select(item.id) })),
    ...eligible.flatMap(item => {
      const detail = snippetScope(item, profiles, folders) + (item.description ? ' · ' + item.description : '');
      return activeState?.state === 'active' ? [
        { id: 'insert:' + item.id, label: 'Insert ' + item.name, detail, run: () => useSnippet(item, false) },
        { id: 'execute:' + item.id, label: 'Execute ' + item.name, detail, run: () => useSnippet(item, true) },
      ] : [];
    })];
  }

  function decide(request: TrustRequest, approved: boolean) {
    setApprovals(previous => previous.filter(item => item.id !== request.id));
    action(value(window.relay.trust(request.id, approved)));
  }

  const approval = approvals[0];
  const toggleSidebar = shortcuts.sidebar;
  const terminalMessage = activeState?.message;
  const securityWarning = /SSH HOST KEY/i.test(terminalMessage ?? '');
  const activeRequest = current?.request;
  const kindLabel = activeRequest?.kind === 'local' ? 'Local' : activeRequest?.kind === 'saved'
    ? profiles.find(profile => profile.id === activeRequest.profileId)?.serial ? 'Serial' : 'SSH' : activeState?.quick ? 'SSH' : '';
  const stateLabel = activeState ? {
    active: current?.request.kind === 'local' ? 'Running' : 'Connected', connecting: 'Connecting',
    reconnecting: 'Reconnecting', closed: 'Disconnected', failed: 'Failed',
  }[activeState.state] : 'Disconnected';

  return <div className="app">
    <header className="titlebar">
      <span className="brand"><img className="brand-mark" src="./assets/relay-small.svg" alt="" draggable={false} />Relay</span>
      <IconButton className="title-action" label="Command palette" onClick={() => setPalette('commands')}><Command size={15} /></IconButton>
    </header>
    <div className="work-area">
      {!settings.sidebarCollapsed && <Sidebar profiles={profiles} folders={folders} statuses={statuses} width={settings.sidebarWidth}
        onResize={(width, done) => {
          const next = { ...settings, sidebarWidth: width };
          if (done) void saveSettings(next).catch(toast); else setSettings(next);
        }} collapse={toggleSidebar} settings={() => setShowSettings(true)} quick={() => setEditor({ kind: 'quick' })} snippets={() => setShowSnippets(true)}
        newConnection={folderId => setEditor({ kind: 'profile', folderId })} editConnection={profile => setEditor({ kind: 'profile', profile })}
        openConnection={profile => open(displayName(profile), { kind: 'saved', profileId: profile.id })}
        duplicateConnection={profile => action(value(window.relay.duplicateProfile(profile.id)))}
        deleteConnection={profile => setConfirm({ title: 'Delete connection?', text: 'Remove ' + displayName(profile) + ' and its saved credential from Relay?',
          label: 'Delete connection', run: () => action(value(window.relay.deleteProfile(profile.id))) })}
        favorite={profile => action(value(window.relay.favorite(profile.id, !profile.favorite)))}
        newFolder={id => editFolder(undefined, id)} editFolder={(folder, colorOnly) => editFolder(folder, null, colorOnly)}
        deleteFolder={folder => setConfirm({ title: 'Delete folder?', text: 'The contents of ' + folder.name + ' will move up one level.',
          label: 'Delete folder', run: () => action(value(window.relay.deleteFolder(folder.id))) })}
        sort={settings.connectionSort ?? 'manual'} onSort={connectionSort => void saveSettings({ ...settings, connectionSort }).catch(toast)}
        move={(item, drop) => action(value(window.relay.moveTreeItem(item, drop)))} menu={setMenu} />}
      <main className="workspace">
        <div className="tab-strip">
          {settings.sidebarCollapsed && <div className="collapsed-tools">
            <IconButton label="Expand sidebar" onClick={toggleSidebar}><PanelLeftOpen size={17} /></IconButton>
            <IconButton label="Quick connect" onClick={() => setEditor({ kind: 'quick' })}><Zap size={15} /></IconButton>
            <IconButton label="Settings" onClick={() => setShowSettings(true)}><Settings2 size={15} /></IconButton>
          </div>}
          <TabBar tabs={tabs} states={workspace.runtime} active={activeTab} select={id => {
            workspace.select(id);
            if (id === activeTab && current) workspace.handles.current.get(current.id)?.focus();
          }} close={closeTab} context={tabContext} reorder={reorder} local={() => openShell()} shells={chooseShells} />
        </div>
        <div className="terminal-area">
          <PaneBoard tabs={tabs} active={activeTab} runtime={workspace.runtime} settings={settings} highlight={paneHighlight} select={workspace.select}
            resize={resizePane} close={closePane} maximize={maximize} reconnect={reconnect} context={paneContext}
            register={workspace.register} onSize={workspace.setSize} menu={setMenu} error={toast} overlay={pane => {
              const draft = drafts[pane.id];
              if (!draft) return null;
              return <div className="snippet-draft">
                <div><strong>{draft.name}</strong><IconButton label="Dismiss snippet draft" onClick={() => removeDrafts([pane.id])}><X size={15} /></IconButton></div>
                <textarea aria-label="Snippet draft" spellCheck={false} rows={4} value={draft.command}
                  onChange={event => setDrafts(previous => ({ ...previous, [pane.id]: { ...draft, command: event.target.value } }))} />
                <small>Safe multiline insertion requires shell bracketed paste. The draft stays in this pane until dismissed.</small>
                <div><button className="button" type="button" onClick={() => useSnippet(draft, false, pane.id)}>Insert</button>
                  <button className="button primary-button" type="button" onClick={() => useSnippet(draft, true, pane.id)}>Execute</button></div>
              </div>;
            }} />
          {!current && <div className="empty-workspace">
            <Terminal size={25} /><p>{snapshot ? 'No open terminal sessions' : 'Loading Relay…'}</p>
            {snapshot && <div><button className="button" type="button" onClick={() => openShell()}><Plus size={15} /> Local terminal</button>
              <button className="button" type="button" onClick={() => setEditor({ kind: 'quick' })}><Zap size={15} /> Quick connect</button></div>}
          </div>}
          {current && terminalMessage && <div className={'session-banner ' + (activeState?.state === 'failed' ? 'session-error' : '') + (securityWarning ? ' security-warning' : '')}
            role={activeState?.state === 'failed' ? 'alert' : 'status'}>
            {activeState?.state === 'failed' ? <AlertTriangle size={17} /> : <CircleHelp size={16} />}
            <span>{terminalMessage}</span>
            {(activeState?.state === 'failed' || activeState?.state === 'closed') &&
              <button type="button" className="button" onClick={() => reconnect(current)}><RotateCw size={14} /> Reconnect</button>}
            {securityWarning && <button type="button" className="button" onClick={() => setShowSettings(true)}>Settings <ArrowUpRight size={14} /></button>}
          </div>}
          {problem && <div className="toast" role="alert"><AlertTriangle size={16} /><span>{problem}</span>
            <IconButton label="Dismiss message" onClick={() => setProblem('')}><X size={15} /></IconButton></div>}
        </div>
        <footer className="status-bar">
          {current ? <>
            <span className={'status-dot ' + (activeState?.state ?? 'closed')} /><span>{stateLabel}</span><span className="status-divider" />
            {kindLabel && <>{kindLabel === 'Local' ? <Terminal size={13} /> : kindLabel === 'Serial' ? <Cable size={13} /> : <Server size={13} />}<span>{kindLabel}</span></>}
            {tab?.root.kind === 'split' && <><span className="status-divider" /><span className="status-pane-name">{current.title}</span></>}
            <span className="status-spacer" /><span>UTF-8</span><span className="status-divider" />
            <span className="terminal-size">{workspace.sizes[current.id]}</span><span className="status-divider" />
            <IconButton label="Split vertically" onClick={() => split('vertical')}><Split size={14} /></IconButton>
            <IconButton label="Find in terminal" disabled={!activeState} onClick={() => workspace.handles.current.get(current.id)?.search()}><Search size={14} /></IconButton>
            {live(activeState?.state) ? <IconButton label="Disconnect session" onClick={() => void value(window.relay.disconnect(current.id)).catch(toast)}><Unplug size={14} /></IconButton>
              : <IconButton label="Reconnect session" onClick={() => reconnect(current)}><RotateCw size={14} /></IconButton>}
          </> : <span>Ready</span>}
        </footer>
      </main>
    </div>
    {menu && <Menu menu={menu} onClose={clearMenu} />}
    {palette && <Palette title={palette === 'commands' ? 'Command palette' : palette.axis === 'vertical' ? 'Split vertically' : 'Split horizontally'}
      close={() => setPalette(undefined)} items={paletteItems()} />}
    {editor && <ConnectionForm editor={editor} folders={folders} highlighting={highlighting.profiles} onClose={dismissEditor}
      save={async profile => { await value(window.relay.saveProfile(profile)); await refresh(); dismissEditor(); }}
      connect={(target, secret, id) => {
        open(target.name || target.host || 'SSH', { kind: 'quick', target, secret }, undefined, id);
        dismissEditor();
      }} test={test} testState={testState} />}
    {showSnippets && <SnippetManager snippets={snippets} profiles={profiles} folders={folders} refresh={refresh}
      close={() => setShowSnippets(false)} active={activeState?.state === 'active'}
      insert={item => useSnippet(item, false)} execute={item => useSnippet(item, true)} />}
    {showSettings && <SettingsForm settings={settings} shells={shells} hostKeys={snapshot?.hostKeys ?? []} highlighting={highlighting}
      terminalProfiles={snapshot?.terminalProfiles ?? []} refresh={refresh} backup={setBackup}
      onClose={() => setShowSettings(false)} save={async (next, highlights) => {
        if (highlights) { await value(window.relay.saveHighlighting(highlights)); await refresh(); }
        await saveSettings(next); setShowSettings(false);
      }}
      forget={async key => { await value(window.relay.forgetHost(key.host, key.port)); await refresh(); }} />}
    {backup && <BackupDialog mode={backup} close={() => setBackup(undefined)} applied={(data, preview) => {
      setSnapshot(data);
      setSettings(data.settings);
      if (preview.sections.connections || preview.sections.workspace) { restore(data.workspace); setDrafts({}); }
      setBackup(undefined);
      setShowSettings(false);
    }} />}
    {textEdit && <TextEditor edit={textEdit} folders={folders} highlighting={highlighting.profiles} onClose={() => setTextEdit(undefined)} />}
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

function TextEditor({ edit, folders, highlighting, onClose }: { edit: TextEdit; folders: Folder[]; highlighting: HighlightProfile[]; onClose: () => void }) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [color, setColor] = useState<FolderColor>(edit.folder?.color ?? 'default');
  const isDescendant = (folder: Folder, parent: string): boolean => {
    if (folder.id === parent) return true;
    const next = folders.find(item => item.id === folder.parentId);
    return next ? isDescendant(next, parent) : false;
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = edit.folder?.colorOnly ? edit.initial : String(fields.get('name') ?? '').trim();
    if (!name) { setError('Enter a name.'); return; }
    setError(''); setSaving(true);
    const parent = edit.folder?.colorOnly ? edit.folder.parentId : String(fields.get('parent') ?? '') || null;
    const highlight = edit.folder?.colorOnly ? edit.folder.highlight : String(fields.get('highlight') ?? '') || undefined;
    try { await edit.save(name, parent, color, highlight); onClose(); }
    catch (problem) { setError(message(problem)); } finally { setSaving(false); }
  }
  return <Modal title={edit.title} onClose={onClose}>
    <form className="modal-form" onSubmit={submit}>
      <div className="modal-body form-body">
        {!edit.folder?.colorOnly && <label>{edit.label}<input name="name" autoFocus defaultValue={edit.initial} required maxLength={100} /></label>}
        {edit.folder && !edit.folder.colorOnly && <label>Parent folder<select name="parent" defaultValue={edit.folder.parentId ?? ''}>
          <option value="">All hosts</option>
          {folders.filter(folder => !edit.folder?.id || !isDescendant(folder, edit.folder.id))
            .map(folder => <option key={folder.id} value={folder.id}>{folderPath(folder, folders)}</option>)}
        </select></label>}
        {edit.folder && !edit.folder.colorOnly && <HighlightAssignment profiles={highlighting} name="highlight" initial={edit.folder.highlight} />}
        {edit.folder && <label>Color<select autoFocus={edit.folder.colorOnly} value={color}
          style={{ color: folderPalette[color] }} onChange={event => setColor(event.target.value as FolderColor)}>
          {folderColors.map(preset => <option key={preset} value={preset}>{optionLabel(preset)}</option>)}
        </select></label>}
        {error && <p className="form-feedback danger-text" role="alert">{error}</p>}
      </div>
      <footer className="modal-footer"><button className="button" type="button" onClick={onClose}>Cancel</button>
        <button className="button primary-button" type="submit" disabled={saving}>{edit.folder && !edit.folder.id ? <FolderPlus size={15} /> : null} Save</button>
      </footer>
    </form>
  </Modal>;
}
