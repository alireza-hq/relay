import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import { ArrowDownUp, ChevronRight, Copy, Ellipsis, FileCode, FolderClosed, FolderOpen, FolderPlus, Palette, PanelLeftClose, Pencil,
  Plus, Search, Server, Settings2, Star, Trash2, X, Zap } from 'lucide-react';
import type { Folder, Profile, State, TreeDrop, TreeItem } from '../shared/contracts';
import type { MenuItem, MenuState } from './ui';
import { IconButton } from './ui';
import { connectionDetail, connectionIcon, folderPalette } from './connection-display';

const dragType = 'application/x-relay-host-tree';
type DropZone = 'before' | 'after' | 'inside';

export function Sidebar({ profiles, folders, statuses, width, onResize, collapse, settings, quick, snippets, newConnection, editConnection,
  openConnection, duplicateConnection, deleteConnection, favorite, newFolder, editFolder, deleteFolder, move, menu, sort, onSort }: {
  profiles: Profile[]; folders: Folder[]; statuses: Map<string, State>; width: number;
  onResize: (width: number, done: boolean) => void; collapse: () => void; settings: () => void; quick: () => void;
  snippets: () => void;
  newConnection: (folderId?: string | null) => void; editConnection: (profile: Profile) => void;
  openConnection: (profile: Profile) => void; duplicateConnection: (profile: Profile) => void; deleteConnection: (profile: Profile) => void;
  favorite: (profile: Profile) => void; newFolder: (parentId?: string | null) => void; editFolder: (folder: Folder, colorOnly?: boolean) => void;
  deleteFolder: (folder: Folder) => void; move: (dragged: TreeItem, drop: TreeDrop) => void;
  sort: 'manual' | 'alphabetical'; onSort: (sort: 'manual' | 'alphabetical') => void;
  menu: (state: MenuState) => void;
}) {
  const [query, setQuery] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [selection, setSelection] = useState('');
  const drag = useRef<TreeItem | null>(null);
  const [over, setOver] = useState<{ key: string; zone: DropZone }>();
  const hover = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | undefined>(undefined);
  useEffect(() => () => clearTimeout(hover.current?.timer), []);
  const needle = query.trim().toLowerCase();
  const filtered = Boolean(onlyFavorites || needle);
  const matches = useMemo(() => profiles.filter(profile => (!onlyFavorites || profile.favorite)
    && (!needle || [profile.name, connectionDetail(profile), profile.deviceType ?? '', profile.notes].some(text => text.toLowerCase().includes(needle)))),
  [profiles, onlyFavorites, needle]);

  function context(event: MouseEvent, items: MenuItem[]) {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    menu({ x: event.clientX || rect.left + 10, y: event.clientY || rect.bottom, items });
  }

  function beginDrag(event: DragEvent, item: TreeItem) {
    event.stopPropagation();
    event.dataTransfer.setData(dragType, item.id);
    event.dataTransfer.effectAllowed = 'move';
    drag.current = item;
  }

  function stopHover() {
    clearTimeout(hover.current?.timer);
    hover.current = undefined;
  }

  function endDrag() {
    drag.current = null;
    setOver(undefined);
    stopHover();
  }

  function expand(id: string) {
    setClosed(old => { const next = new Set(old); next.delete(id); return next; });
  }

  function destination(event: DragEvent, item: TreeItem | undefined, parentId: string | null) {
    const source = drag.current;
    if (!source || (item?.kind === source.kind && item.id === source.id)) return;
    const box = event.currentTarget.getBoundingClientRect();
    const fraction = (event.clientY - box.top) / box.height;
    const zones = sort === 'manual' && !filtered;
    const zone: DropZone = !item || (item.kind === 'folder' && (!zones || (fraction >= 0.25 && fraction <= 0.75)))
      ? 'inside' : fraction < (item.kind === 'folder' ? 0.25 : 0.5) ? 'before' : 'after';
    if (zone !== 'inside' && !zones) return;
    const id = zone === 'inside' ? item?.id ?? null : parentId;
    let parent = id;
    while (parent) {
      if (source.kind === 'folder' && parent === source.id) return;
      parent = folders.find(folder => folder.id === parent)?.parentId ?? null;
    }
    return { zone, drop: zone === 'inside' ? { parentId: id } : { parentId: id, anchor: item, side: zone } };
  }

  function droppable(item?: TreeItem, parentId: string | null = null) {
    const key = item ? item.kind + item.id : 'root';
    return {
      'data-drop': over?.key === key ? over.zone : undefined,
      onDragOver: (event: DragEvent) => {
        if (!event.dataTransfer.types.includes(dragType)) return;
        event.stopPropagation();
        const target = destination(event, item, parentId);
        if (!target) { setOver(undefined); stopHover(); return; }
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setOver(previous => previous?.key === key && previous.zone === target.zone ? previous : { key, zone: target.zone });
        const id = target.zone === 'inside' ? item?.id : undefined;
        if (id && closed.has(id)) {
          if (hover.current?.id !== id) {
            stopHover();
            hover.current = { id, timer: setTimeout(() => expand(id), 550) };
          }
        } else stopHover();
      },
      onDragLeave: (event: DragEvent) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setOver(active => active?.key === key ? undefined : active);
        if (hover.current?.id === item?.id) stopHover();
      },
      onDrop: (event: DragEvent) => {
        const source = drag.current;
        if (!source || event.dataTransfer.getData(dragType) !== source.id) return;
        event.stopPropagation();
        const target = destination(event, item, parentId);
        if (!target) return;
        event.preventDefault();
        move(source, target.drop);
        endDrag();
        if (target.zone === 'inside' && item) expand(item.id);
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
    const DeviceIcon = connectionIcon(profile);
    const item = { kind: 'profile', id: profile.id } as const;
    const items: MenuItem[] = [
      { label: 'Connect', icon: <Zap size={14} />, run: () => openConnection(profile) },
      { label: 'Edit connection', icon: <Pencil size={14} />, run: () => editConnection(profile) },
      { label: 'Duplicate connection', icon: <Copy size={14} />, run: () => duplicateConnection(profile) },
      { label: profile.favorite ? 'Remove from favorites' : 'Add to favorites', icon: <Star size={14} />, run: () => favorite(profile) },
      { label: 'Delete connection', icon: <Trash2 size={14} />, run: () => deleteConnection(profile), danger: true, divider: true },
    ];
    return <div key={profile.id} className={'host-row ' + (selection === profile.id ? 'selected' : '')}
      style={{ paddingLeft: 12 + depth * 15 }} draggable onDragStart={event => beginDrag(event, item)}
      onDragEnd={endDrag} {...droppable(item, profile.folderId)} onContextMenu={event => context(event, items)}>
      <button type="button" className="host-main" title={connectionDetail(profile) + (profile.serial ? '' : ':' + profile.port)}
        onClick={() => setSelection(profile.id)} onDoubleClick={() => openConnection(profile)}
        onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openConnection(profile); } }}>
        <DeviceIcon size={15} className="row-icon" aria-hidden="true" data-device={profile.serial ? 'serial' : profile.deviceType ?? 'server'} />
        <span className="host-name">{profile.name}<small>{connectionDetail(profile)}</small></span>
        <span className={'status-dot ' + (state ?? '')} title={state ?? 'Offline'} />
      </button>
      {profile.favorite && <Star size={12} className="row-star" fill="currentColor" />}
      <IconButton className="row-actions" label={'Options for ' + profile.name} onClick={event => context(event, items)}><Ellipsis size={15} /></IconButton>
    </div>;
  }

  function tree(parent: string | null, depth: number) {
    const children = [
      ...folders.filter(folder => folder.parentId === parent).map(folder => ({ kind: 'folder' as const, item: folder })),
      ...matches.filter(profile => profile.folderId === parent).map(profile => ({ kind: 'profile' as const, item: profile })),
    ].sort((a, b) => sort === 'manual'
      ? (a.item.position ?? 0) - (b.item.position ?? 0) || a.item.id.localeCompare(b.item.id)
      : a.item.name.localeCompare(b.item.name, undefined, { sensitivity: 'base', numeric: true }) || a.item.id.localeCompare(b.item.id));
    return children.map(child => {
        if (child.kind === 'profile') return profileRow(child.item, depth);
        const folder = child.item;
        const item = { kind: 'folder', id: folder.id } as const;
        const color = folderPalette[folder.color ?? 'default'];
        const expanded = !closed.has(folder.id);
        const items: MenuItem[] = [
          { label: 'New connection here', icon: <Plus size={14} />, run: () => newConnection(folder.id) },
          { label: 'New subfolder', icon: <FolderPlus size={14} />, run: () => newFolder(folder.id) },
          { label: 'Edit folder', icon: <Pencil size={14} />, run: () => editFolder(folder) },
          { label: 'Folder color…', icon: <Palette size={14} />, run: () => editFolder(folder, true) },
          { label: 'Delete folder', icon: <Trash2 size={14} />, run: () => deleteFolder(folder), danger: true, divider: true },
        ];
        return <div key={folder.id}>
          <div className="folder-row" style={{ paddingLeft: 6 + depth * 15 }}
            draggable onDragStart={event => beginDrag(event, item)}
            onDragEnd={endDrag} {...droppable(item, parent)}
            onContextMenu={event => context(event, items)}>
            <button type="button" className="folder-main" aria-expanded={expanded} onClick={() => setClosed(old => {
              const next = new Set(old);
              if (expanded) next.add(folder.id); else next.delete(folder.id);
              return next;
            })}>
              <ChevronRight className={expanded ? 'chevron expanded' : 'chevron'} size={13} />
              {expanded ? <FolderOpen size={15} style={{ color }} /> : <FolderClosed size={15} style={{ color }} />}<span>{folder.name}</span>
            </button>
            <IconButton className="row-actions" label={'Options for folder ' + folder.name} onClick={event => context(event, items)}><Ellipsis size={15} /></IconButton>
          </div>
          {expanded && tree(folder.id, depth + 1)}
        </div>;
      });
  }

  const rootItems: MenuItem[] = [
    { label: 'New connection', icon: <Plus size={14} />, run: () => newConnection() },
    { label: 'New folder', icon: <FolderPlus size={14} />, run: () => newFolder() },
  ];
  return <aside className="sidebar" style={{ width }} aria-label="Connections">
    <header className="sidebar-header">
      <h2>Connections</h2>
      <div className="sidebar-tools">
        <IconButton label={'Connection order: ' + sort} onClick={event => context(event, [
          { label: (sort === 'manual' ? '✓ ' : '') + 'Manual order', run: () => onSort('manual') },
          { label: (sort === 'alphabetical' ? '✓ ' : '') + 'Alphabetical order', run: () => onSort('alphabetical') },
        ])}><ArrowDownUp size={15} /></IconButton>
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
    <div className="host-tree" {...droppable()} onContextMenu={event => context(event, rootItems)}>
      {!filtered && <div className="tree-root">SAVED HOSTS <span>{profiles.length}</span></div>}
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
