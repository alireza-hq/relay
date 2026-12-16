import { useMemo, useState, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import { ChevronRight, Copy, Ellipsis, FileCode, FolderClosed, FolderOpen, FolderPlus, PanelLeftClose, Pencil,
  Plus, Search, Server, Settings2, Star, Trash2, X, Zap } from 'lucide-react';
import type { Folder, Profile, State } from '../shared/contracts';
import type { MenuItem, MenuState } from './ui';
import { IconButton } from './ui';

type Dragged = { kind: 'profile' | 'folder'; id: string };
const dragType = 'application/x-relay-host-tree';

export function Sidebar({ profiles, folders, statuses, width, onResize, collapse, settings, quick, snippets, newConnection, editConnection,
  openConnection, duplicateConnection, deleteConnection, favorite, newFolder, editFolder, deleteFolder, move, menu }: {
  profiles: Profile[]; folders: Folder[]; statuses: Map<string, State>; width: number;
  onResize: (width: number, done: boolean) => void; collapse: () => void; settings: () => void; quick: () => void;
  snippets: () => void;
  newConnection: (folderId?: string | null) => void; editConnection: (profile: Profile) => void;
  openConnection: (profile: Profile) => void; duplicateConnection: (profile: Profile) => void; deleteConnection: (profile: Profile) => void;
  favorite: (profile: Profile) => void; newFolder: (parentId?: string | null) => void; editFolder: (folder: Folder) => void;
  deleteFolder: (folder: Folder) => void; move: (dragged: Dragged, folderId: string | null) => void;
  menu: (state: MenuState) => void;
}) {
  const [query, setQuery] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [selection, setSelection] = useState('');
  const [drag, setDrag] = useState<Dragged | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const needle = query.trim().toLowerCase();
  const matches = useMemo(() => profiles.filter(profile => (!onlyFavorites || profile.favorite)
    && (!needle || [profile.name, profile.host, profile.username, profile.notes].some(text => text.toLowerCase().includes(needle)))),
  [profiles, onlyFavorites, needle]);

  function context(event: MouseEvent, items: MenuItem[]) {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    menu({ x: event.clientX || rect.left + 10, y: event.clientY || rect.bottom, items });
  }

  function beginDrag(event: DragEvent, item: Dragged) {
    event.stopPropagation();
    event.dataTransfer.setData(dragType, item.id);
    event.dataTransfer.effectAllowed = 'move';
    setDrag(item);
  }

  function canDrop(id: string | null) {
    if (!drag || drag.id === id) return false;
    if (drag.kind === 'profile') return profiles.find(profile => profile.id === drag.id)?.folderId !== id;
    if (folders.find(folder => folder.id === drag.id)?.parentId === id) return false;
    let parent = id;
    while (parent) {
      if (parent === drag.id) return false;
      parent = folders.find(folder => folder.id === parent)?.parentId ?? null;
    }
    return true;
  }

  function droppable(id: string | null) {
    const key = id ?? 'root';
    return {
      onDragOver: (event: DragEvent) => {
        if (!event.dataTransfer.types.includes(dragType) || !canDrop(id)) return;
        event.preventDefault(); event.stopPropagation();
        event.dataTransfer.dropEffect = 'move';
        setOver(key);
      },
      onDragLeave: (event: DragEvent) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setOver(active => active === key ? null : active);
      },
      onDrop: (event: DragEvent) => {
        if (!drag || event.dataTransfer.getData(dragType) !== drag.id || !canDrop(id)) return;
        event.preventDefault(); event.stopPropagation();
        move(drag, id); setDrag(null); setOver(null);
        if (id) setClosed(old => { const next = new Set(old); next.delete(id); return next; });
      },
    };
  }

  function resize(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const initial = event.clientX;
    let next = width;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const apply = (move: globalThis.PointerEvent) => {
      next = Math.max(204, Math.min(440, width + move.clientX - initial));
      onResize(next, false);
    };
    const finish = () => {
      target.removeEventListener('pointermove', apply);
      target.removeEventListener('lostpointercapture', finish);
      onResize(next, true);
    };
    target.addEventListener('pointermove', apply);
    target.addEventListener('lostpointercapture', finish);
  }

  function profileRow(profile: Profile, depth: number) {
    const state = statuses.get(profile.id);
    const items: MenuItem[] = [
      { label: 'Connect', icon: <Zap size={14} />, run: () => openConnection(profile) },
      { label: 'Edit connection', icon: <Pencil size={14} />, run: () => editConnection(profile) },
      { label: 'Duplicate connection', icon: <Copy size={14} />, run: () => duplicateConnection(profile) },
      { label: profile.favorite ? 'Remove from favorites' : 'Add to favorites', icon: <Star size={14} />, run: () => favorite(profile) },
      { label: 'Delete connection', icon: <Trash2 size={14} />, run: () => deleteConnection(profile), danger: true, divider: true },
    ];
    return <div key={profile.id} className={'host-row ' + (selection === profile.id ? 'selected' : '')}
      style={{ paddingLeft: 12 + depth * 15 }} draggable onDragStart={event => beginDrag(event, { kind: 'profile', id: profile.id })}
      onDragEnd={() => { setDrag(null); setOver(null); }} onContextMenu={event => context(event, items)}>
      <button type="button" className="host-main" title={profile.username + '@' + profile.host + ':' + profile.port}
        onClick={() => setSelection(profile.id)} onDoubleClick={() => openConnection(profile)}
        onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openConnection(profile); } }}>
        <Server size={15} className="row-icon" />
        <span className="host-name">{profile.name}<small>{profile.username}@{profile.host}</small></span>
        <span className={'status-dot ' + (state ?? '')} title={state ?? 'Offline'} />
      </button>
      {profile.favorite && <Star size={12} className="row-star" fill="currentColor" />}
      <IconButton className="row-actions" label={'Options for ' + profile.name} onClick={event => context(event, items)}><Ellipsis size={15} /></IconButton>
    </div>;
  }

  function tree(parent: string | null, depth: number) {
    return <>
      {folders.filter(folder => folder.parentId === parent).map(folder => {
        const expanded = !closed.has(folder.id);
        const items: MenuItem[] = [
          { label: 'New connection here', icon: <Plus size={14} />, run: () => newConnection(folder.id) },
          { label: 'New subfolder', icon: <FolderPlus size={14} />, run: () => newFolder(folder.id) },
          { label: 'Edit folder', icon: <Pencil size={14} />, run: () => editFolder(folder) },
          { label: 'Delete folder', icon: <Trash2 size={14} />, run: () => deleteFolder(folder), danger: true, divider: true },
        ];
        return <div key={folder.id}>
          <div className={'folder-row ' + (over === folder.id ? 'drop-target' : '')} style={{ paddingLeft: 6 + depth * 15 }}
            draggable onDragStart={event => beginDrag(event, { kind: 'folder', id: folder.id })}
            onDragEnd={() => { setDrag(null); setOver(null); }} {...droppable(folder.id)}
            onContextMenu={event => context(event, items)}>
            <button type="button" className="folder-main" aria-expanded={expanded} onClick={() => setClosed(old => {
              const next = new Set(old);
              if (expanded) next.add(folder.id); else next.delete(folder.id);
              return next;
            })}>
              <ChevronRight className={expanded ? 'chevron expanded' : 'chevron'} size={13} />
              {expanded ? <FolderOpen size={15} /> : <FolderClosed size={15} />}<span>{folder.name}</span>
            </button>
            <IconButton className="row-actions" label={'Options for folder ' + folder.name} onClick={event => context(event, items)}><Ellipsis size={15} /></IconButton>
          </div>
          {expanded && tree(folder.id, depth + 1)}
        </div>;
      })}
      {matches.filter(profile => profile.folderId === parent).map(profile => profileRow(profile, depth))}
    </>;
  }

  const rootItems: MenuItem[] = [
    { label: 'New connection', icon: <Plus size={14} />, run: () => newConnection() },
    { label: 'New folder', icon: <FolderPlus size={14} />, run: () => newFolder() },
  ];
  return <aside className="sidebar" style={{ width }} aria-label="Connections">
    <header className="sidebar-header">
      <h2>Connections</h2>
      <div className="sidebar-tools">
        <IconButton label="New folder" onClick={() => newFolder()}><FolderPlus size={16} /></IconButton>
        <IconButton label="Collapse sidebar" onClick={collapse}><PanelLeftClose size={16} /></IconButton>
      </div>
    </header>
    <div className="sidebar-controls">
      <button className="new-host" type="button" onClick={() => newConnection()}><Plus size={16} /> New connection</button>
      <div className="sidebar-search"><Search size={15} />
        <input aria-label="Search connections" placeholder="Search connections" value={query} onChange={event => setQuery(event.target.value)} />
        {query && <IconButton label="Clear search" onClick={() => setQuery('')}><X size={13} /></IconButton>}
      </div>
      <div className="sidebar-filters" aria-label="Connection filter">
        <button type="button" aria-pressed={!onlyFavorites} onClick={() => setOnlyFavorites(false)}><Server size={13} /> Hosts</button>
        <button type="button" aria-pressed={onlyFavorites} onClick={() => setOnlyFavorites(true)}><Star size={13} /> Favorites</button>
      </div>
    </div>
    <div className={'host-tree ' + (over === 'root' ? 'drop-target' : '')} {...droppable(null)} onContextMenu={event => context(event, rootItems)}>
      {!onlyFavorites && !needle && <div className="tree-root" {...droppable(null)}>SAVED HOSTS <span>{profiles.length}</span></div>}
      {onlyFavorites || needle ? matches.map(profile => profileRow(profile, 0)) : tree(null, 0)}
      {!matches.length && (needle || onlyFavorites || !folders.length) && <p className="tree-empty">
        {needle ? 'No matching connections.' : onlyFavorites ? 'No favorite connections.' : 'No saved connections yet.'}</p>}
    </div>
    <footer className="sidebar-footer">
      <button type="button" onClick={quick}><Zap size={15} /> Quick connect</button>
      <button type="button" onClick={snippets}><FileCode size={15} /> Snippets</button>
      <button type="button" onClick={settings}><Settings2 size={15} /> Settings</button>
    </footer>
    <div role="separator" aria-label="Resize sidebar" aria-orientation="vertical" aria-valuenow={width} aria-valuemin={204} aria-valuemax={440}
      tabIndex={0} className="sidebar-resizer" onPointerDown={resize}
      onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        onResize(Math.max(204, Math.min(440, width + (event.key === 'ArrowLeft' ? -12 : 12))), true);
      }} />
  </aside>;
}
