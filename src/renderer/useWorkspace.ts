import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { SessionEvent, SessionRequest, State, Workspace, WorkspacePane, WorkspaceTab, SplitAxis } from '../shared/contracts';
import { changeNode, panes, removePane } from '../shared/layout';
import type { TerminalHandle } from './TerminalView';
import { message, value } from './ui';

export interface PaneRuntime {
  state: State;
  message?: string;
  quick?: Extract<SessionRequest, { kind: 'quick' }>['target'];
}
export interface SplitTarget { tabId: string; paneId: string; axis: SplitAxis }
const empty: Workspace = { activeTab: '', tabs: [] };
const defaultSize = { cols: 80, rows: 24 };
export const live = (state?: State) => state === 'active' || state === 'connecting' || state === 'reconnecting';

export function useWorkspace(error: (reason: unknown) => void) {
  const record = useRef<Workspace>(empty);
  const [layout, setLayout] = useState<Workspace>(empty);
  const [runtime, setRuntime] = useState<Record<string, PaneRuntime>>({});
  const [sizes, setSizes] = useState<Record<string, string>>({});
  const [ready, setReady] = useState(false);
  const handles = useRef(new Map<string, TerminalHandle>());
  const pending = useRef(new Map<string, { request: SessionRequest; restoring: boolean }>());
  const registered = useRef(new Set<string>());

  const update = useCallback((callback: (workspace: Workspace) => Workspace) => {
    const next = callback(record.current);
    if (record.current !== next) { record.current = next; setLayout(next); }
  }, []);

  useLayoutEffect(() => {
    if (ready) window.relay.saveWorkspace(layout);
  }, [ready, layout]);

  const restore = useCallback((workspace: Workspace | null) => {
    // The main process disposes live sessions before replacing connection or workspace data.
    pending.current.clear();
    registered.current.clear();
    setRuntime({});
    setSizes({});
    update(() => workspace ?? empty);
    setReady(true);
  }, [update]);

  const setSize = useCallback((id: string, cols: number, rows: number) => {
    const text = cols + ' × ' + rows;
    setSizes(previous => previous[id] === text ? previous : { ...previous, [id]: text });
  }, []);

  const setState = useCallback((id: string, state: State, text?: string) => {
    setRuntime(previous => previous[id] ? { ...previous, [id]: { ...previous[id], state, message: text } } : previous);
  }, []);

  const register = useCallback((id: string, terminal: TerminalHandle | null) => {
    if (!terminal) { handles.current.delete(id); return; }
    handles.current.set(id, terminal);
    const start = pending.current.get(id);
    if (!start) return;
    pending.current.delete(id);
    const size = terminal.dimensions();
    setSize(id, size.cols, size.rows);
    registered.current.add(id);
    void value(window.relay.startSession({ id, ...start, ...size, test: false })).catch(reason => {
      registered.current.delete(id);
      setState(id, 'failed', message(reason));
    });
  }, [setSize, setState]);

  const event = useCallback((event: SessionEvent) => {
    if (event.type === 'state') { setState(event.id, event.state, event.message); return; }
    const done = () => window.relay.acknowledge(event.id, event.delivery);
    const handle = handles.current.get(event.id);
    if (handle) handle.write(event.data, done);
    else done();
  }, [setState]);

  const begin = useCallback((paneId: string, request: SessionRequest, restoring: boolean, replace = false) => {
    setRuntime(previous => ({ ...previous, [paneId]: {
      state: 'connecting', quick: request.kind === 'quick' ? request.target : undefined,
    } }));
    const current = handles.current.get(paneId);
    if (!current) { pending.current.set(paneId, { request, restoring }); return; }
    const size = current.dimensions() ?? defaultSize;
    const stop = replace ? value(window.relay.closeSession(paneId)) : Promise.resolve();
    registered.current.add(paneId);
    void stop.then(() => value(window.relay.startSession({ id: paneId, request, restoring, ...size, test: false })))
      .catch(reason => { registered.current.delete(paneId); setState(paneId, 'failed', message(reason)); });
  }, [setState]);

  const open = useCallback((title: string, request: SessionRequest, target?: SplitTarget, existingId?: string) => {
    const now = record.current;
    const paneId = existingId ?? crypto.randomUUID();
    const count = now.tabs.reduce((total, tab) => total + panes(tab.root).length, 0);
    if (!existingId && count >= 32) { error('Close a pane before opening another session.'); return; }
    const pane: WorkspacePane = { kind: 'pane', id: paneId, title: title.slice(0, 120),
      request: request.kind === 'quick' ? { kind: 'empty' } : request };
    if (existingId) {
      const owner = now.tabs.find(tab => panes(tab.root).some(item => item.id === existingId));
      if (!owner) return;
      update(workspace => ({ ...workspace, activeTab: owner.id, tabs: workspace.tabs.map(tab =>
        tab.id === owner.id ? { ...tab, root: changeNode(tab.root, paneId, () => pane), activePane: paneId } : tab) }));
    } else if (target) {
      if (!now.tabs.some(tab => tab.id === target.tabId && panes(tab.root).some(item => item.id === target.paneId))) return;
      const splitId = crypto.randomUUID();
      update(workspace => ({ ...workspace, activeTab: target.tabId, tabs: workspace.tabs.map(tab =>
        tab.id === target.tabId ? { ...tab, activePane: paneId, maximized: undefined,
          root: changeNode(tab.root, target.paneId, first => ({ kind: 'split', id: splitId, axis: target.axis, ratio: 0.5, first, second: pane })) }
          : tab) }));
    } else {
      const id = crypto.randomUUID();
      update(workspace => ({ activeTab: id, tabs: [...workspace.tabs, { id, title: pane.title, root: pane, activePane: paneId }] }));
    }
    begin(paneId, request, !!existingId, !!existingId && registered.current.has(existingId));
  }, [begin, error, update]);

  function reconnect(pane: WorkspacePane) {
    if (registered.current.has(pane.id)) void value(window.relay.reconnect(pane.id)).catch(error);
    else if (pane.request.kind !== 'empty') begin(pane.id, pane.request, true);
  }

  function discard(ids: string[]) {
    for (const id of ids) {
      pending.current.delete(id);
      if (registered.current.delete(id)) void value(window.relay.closeSession(id)).catch(error);
    }
    setRuntime(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => !ids.includes(id))));
    setSizes(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => !ids.includes(id))));
  }

  function closeTab(id: string) {
    const now = record.current;
    const index = now.tabs.findIndex(tab => tab.id === id);
    const tab = now.tabs[index];
    if (!tab) return;
    discard(panes(tab.root).map(pane => pane.id));
    update(workspace => ({ tabs: workspace.tabs.filter(tab => tab.id !== id),
      activeTab: workspace.activeTab === id ? workspace.tabs[index + 1]?.id ?? workspace.tabs[index - 1]?.id ?? '' : workspace.activeTab }));
  }

  function closePane(tab: WorkspaceTab, paneId: string) {
    const root = removePane(tab.root, paneId);
    if (!root) { closeTab(tab.id); return; }
    discard([paneId]);
    update(workspace => ({ ...workspace, tabs: workspace.tabs.map(item => item.id === tab.id ? {
      ...item, root, activePane: item.activePane === paneId ? panes(root)[0]!.id : item.activePane,
      maximized: item.maximized === paneId ? undefined : item.maximized,
    } : item) }));
  }

  function select(tabId: string, paneId?: string) {
    update(workspace => {
      if (workspace.activeTab === tabId && (!paneId || workspace.tabs.find(tab => tab.id === tabId)?.activePane === paneId)) return workspace;
      return { activeTab: tabId, tabs: paneId ? workspace.tabs.map(tab => tab.id === tabId
        ? { ...tab, activePane: paneId, maximized: tab.maximized ? paneId : undefined } : tab) : workspace.tabs };
    });
  }

  return { layout, runtime, sizes, handles, ready, restore, update, event, open, reconnect, closeTab, closePane, select, register, setSize };
}
