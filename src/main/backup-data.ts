import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { backupSections, type BackupPreview, type BackupSections, type Folder, type ProfileInput,
  type Workspace, type WorkspaceNode } from '../shared/contracts';
import type { RelayDatabase } from './database';
import { RelayError } from './errors';
import { appearanceOf, defaults } from '../shared/defaults';
import * as schema from './schema';

const payload = z.strictObject({
  sections: schema.sections,
  folders: z.array(schema.folder).max(2048).optional(),
  connections: z.array(schema.profile).max(2048).optional(),
  snippets: z.array(schema.snippet).max(2048).optional(),
  settings: schema.settings.optional(),
  terminalProfiles: z.array(schema.terminalProfile).max(256).optional(),
  highlighting: schema.highlightConfig.optional(),
  activeAppearance: schema.appearance.optional(),
  workspace: schema.workspace.nullable().optional(),
  window: schema.bounds.optional(),
});
type Payload = z.output<typeof payload>;
type Collection = 'folders' | 'connections' | 'snippets' | 'terminalProfiles';

function folderOrder(folders: Folder[]) {
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const done = new Set<string>();
  const ordered: Folder[] = [];
  function visit(folder: Folder, seen: Set<string>) {
    if (done.has(folder.id)) return;
    if (seen.has(folder.id) || seen.size >= 64) throw new RelayError('backup_layout', 'The backup has a cyclic or excessively deep folder tree.');
    seen.add(folder.id);
    const parent = folder.parentId && byId.get(folder.parentId);
    if (parent) visit(parent, seen);
    seen.delete(folder.id);
    done.add(folder.id);
    ordered.push(folder);
  }
  for (const folder of folders) visit(folder, new Set());
  return ordered;
}

export function validateBackup(input: unknown): Payload {
  const parsed = payload.safeParse(input);
  if (!parsed.success) throw new RelayError('backup_data', 'The backup contains invalid configuration data.');
  const data = parsed.data;
  for (const key of ['folders', 'connections', 'snippets', 'terminalProfiles'] as const) {
    const items = data[key];
    if (data.sections[key] !== Boolean(items) || items && new Set(items.map(item => item.id)).size !== items.length) {
      throw new RelayError('backup_data', 'The backup contains inconsistent sections or duplicate record IDs.');
    }
  }
  if (data.sections.settings !== Boolean(data.settings) || data.sections.terminalProfiles !== Boolean(data.activeAppearance)
    || Boolean(data.sections.highlighting) !== Boolean(data.highlighting)
    || data.sections.workspace !== (data.workspace !== undefined) || (!data.sections.workspace && data.window)
    || (data.sections.credentials && !data.sections.connections)
    || data.connections?.some(profile => profile.secret !== undefined
      && (!data.sections.credentials || profile.auth === 'agent'))) {
    throw new RelayError('backup_data', 'The backup contains inconsistent settings or credentials.');
  }
  if (data.connections?.some(profile => profile.auth === 'key' && !/^[a-z]:[\\/](?![\\/])/i.test(profile.keyPath))) {
    throw new RelayError('backup_key_path', 'Portable backups require local drive paths for OpenSSH key files.');
  }
  folderOrder(data.folders ?? []);
  return data;
}

export function collectBackup(db: RelayDatabase, sections: BackupSections): Payload {
  if (!Object.values(sections).some(Boolean) || sections.credentials && !sections.connections) {
    throw new RelayError('backup_selection', 'Select configuration sections. Credentials require saved connections.');
  }
  const settings = db.readSettings();
  const activeAppearance = appearanceOf(settings);
  const window = schema.bounds.safeParse(db.getState('window')).data;
  return validateBackup({
    sections,
    folders: sections.folders ? db.folders() : undefined,
    connections: sections.connections ? db.profiles().map(({ hasSecret, ...profile }) => ({
      ...profile, favorite: sections.favorites && profile.favorite,
      ...(sections.credentials && hasSecret ? { secret: db.secret(profile.id) } : {}),
    })) : undefined,
    snippets: sections.snippets ? db.snippets().map(item => ({ ...item, favorite: sections.favorites && item.favorite })) : undefined,
    settings: sections.settings ? { ...settings, ...(!sections.terminalProfiles && neutralAppearance) } : undefined,
    terminalProfiles: sections.terminalProfiles ? db.terminalProfiles() : undefined,
    highlighting: sections.highlighting ? db.highlighting() : undefined,
    activeAppearance: sections.terminalProfiles ? activeAppearance : undefined,
    workspace: sections.workspace ? db.workspace() : undefined,
    window: sections.workspace ? window : undefined,
  });
}

const neutralAppearance = appearanceOf(defaults);

function identity(profile: Pick<ProfileInput, 'host' | 'port' | 'username' | 'auth' | 'keyPath' | 'serial'>) {
  if (profile.serial) {
    const { path, baudRate, dataBits, parity, stopBits, flowControl } = profile.serial;
    return JSON.stringify(['serial', path.toUpperCase(), baudRate, dataBits, parity, stopBits, flowControl]);
  }
  return JSON.stringify([profile.host, profile.port, profile.username, profile.auth,
    profile.auth === 'key' ? profile.keyPath.toLowerCase() : '']);
}

function plan(db: RelayDatabase, data: Payload, mode: 'merge' | 'replace') {
  const duplicates = { folders: 0, connections: 0, snippets: 0, terminalProfiles: 0 };
  const indexes = new Map<Collection, Map<string, string>>();
  const incoming = new Map<Collection, Map<string, string>>();
  const currentHighlights = db.highlighting();
  const highlighting = mode === 'replace' && data.highlighting ? data.highlighting : {
    ...currentHighlights, profiles: [...currentHighlights.profiles],
  };
  const highlightIds = new Map<string, string>();
  const validHighlights = new Set(highlighting.profiles.map(profile => profile.id));
  if (mode === 'merge' && data.highlighting) for (const profile of data.highlighting.profiles) {
    if (validHighlights.has(profile.id)) {
      const local = highlighting.profiles.find(item => item.id === profile.id);
      if (schema.id.safeParse(profile.id).success && JSON.stringify(local) !== JSON.stringify(profile)) {
        const id = randomUUID();
        highlightIds.set(profile.id, id);
        validHighlights.add(id);
        highlighting.profiles.push({ ...profile, id });
      }
    } else {
      validHighlights.add(profile.id);
      highlighting.profiles.push(profile);
    }
  }
  const remapHighlight = (id?: string) => id ? highlightIds.get(id) ?? (id === 'off' || validHighlights.has(id) ? id : undefined) : undefined;
  function prepare<T extends { id: string }>(key: Collection, records: T[], describe: (item: T) => string) {
    const local = mode === 'replace' && data.sections[key] ? [] : records;
    const ids = new Map(local.map(item => [item.id, describe(item)]));
    const natural = new Map(local.map(item => [describe(item), item.id]));
    indexes.set(key, ids);
    const mapping = new Map<string, string>();
    incoming.set(key, mapping);
    return (id: string, signature: string) => {
      const existing = mode === 'merge' ? (ids.get(id) === signature ? id : natural.get(signature)) : undefined;
      const selected = existing ?? (ids.has(id) ? randomUUID() : id);
      mapping.set(id, selected);
      if (existing) { duplicates[key]++; return { id: selected, duplicate: true }; }
      ids.set(selected, signature);
      natural.set(signature, selected);
      return { id: selected, duplicate: false };
    };
  }
  const remap = (key: Collection, id: string | null) => id
    ? incoming.get(key)?.get(id) ?? (indexes.get(key)?.has(id) ? id : null) : null;
  const folderKey = (folder: Folder) => JSON.stringify([folder.parentId, folder.name.toLowerCase()]);
  const folderId = prepare('folders', db.folders(), folderKey);
  const folders = folderOrder(data.folders ?? []).flatMap(folder => {
    const item = { ...folder, parentId: remap('folders', folder.parentId), highlight: remapHighlight(folder.highlight) };
    const resolution = folderId(folder.id, folderKey(item));
    return resolution.duplicate ? [] : [{ ...item, id: resolution.id }];
  });
  const connectionKey = (item: ProfileInput) => JSON.stringify([item.name.toLowerCase(), item.folderId, identity(item)]);
  const existingProfiles = db.profiles();
  const connectionId = prepare('connections', existingProfiles, connectionKey);
  const credentialAdditions: ProfileInput[] = [];
  const connections = (data.connections ?? []).flatMap(profile => {
    const item = { ...profile, folderId: remap('folders', profile.folderId), highlight: remapHighlight(profile.highlight) };
    const resolution = connectionId(profile.id, connectionKey(item));
    if (resolution.duplicate && item.secret) {
      const existing = existingProfiles.find(profile => profile.id === resolution.id);
      if (existing && !existing.hasSecret && identity(existing) === identity(item)) {
        const { hasSecret: _ignored, ...fields } = existing;
        if (!credentialAdditions.some(entry => entry.id === existing.id)) credentialAdditions.push({ ...fields, secret: item.secret });
      }
    }
    return resolution.duplicate ? [] : [{ ...item, id: resolution.id }];
  });
  const snippetKey = (item: NonNullable<Payload['snippets']>[number]) => JSON.stringify([item.name.toLowerCase(), item.scope, item.command]);
  const snippetId = prepare('snippets', db.snippets(), snippetKey);
  const snippets = (data.snippets ?? []).flatMap(snippet => {
    const destination = snippet.scope.kind === 'global' ? null
      : remap(snippet.scope.kind === 'folder' ? 'folders' : 'connections', snippet.scope.id);
    const scope = snippet.scope.kind !== 'global' && destination
      ? { kind: snippet.scope.kind, id: destination } : { kind: 'global' as const };
    const item = { ...snippet, scope };
    const resolution = snippetId(snippet.id, snippetKey(item));
    return resolution.duplicate ? [] : [{ ...item, id: resolution.id }];
  });
  const presetKey = (item: NonNullable<Payload['terminalProfiles']>[number]) => JSON.stringify([item.name.toLowerCase(), item.appearance]);
  const presetId = prepare('terminalProfiles', db.terminalProfiles(), presetKey);
  const terminalProfiles = (data.terminalProfiles ?? []).flatMap(item => {
    const resolution = presetId(item.id, presetKey(item));
    return resolution.duplicate ? [] : [{ ...item, id: resolution.id }];
  });

  function mapWorkspace(workspace: Workspace, freshIds: boolean): Workspace {
    const mapping = new Map<string, string>();
    function mapped(id: string) {
      if (!freshIds) return id;
      if (!mapping.has(id)) mapping.set(id, randomUUID());
      return mapping.get(id)!;
    }
    function mapNode(node: WorkspaceNode): WorkspaceNode {
      const id = mapped(node.id);
      if (node.kind === 'split') return { ...node, id, first: mapNode(node.first), second: mapNode(node.second) };
      if (node.request.kind !== 'saved') return { ...node, id };
      const profileId = remap('connections', node.request.profileId);
      return { ...node, id, request: profileId ? { kind: 'saved', profileId } : { kind: 'empty' } };
    }
    return {
      tabs: workspace.tabs.map(tab => ({
        ...tab, id: mapped(tab.id), root: mapNode(tab.root), activePane: mapped(tab.activePane),
        maximized: tab.maximized ? mapped(tab.maximized) : undefined,
      })),
      activeTab: workspace.activeTab ? mapped(workspace.activeTab) : '',
    };
  }

  return { folders, connections, snippets, terminalProfiles, highlighting, duplicates, credentialAdditions, mapWorkspace,
    mapFolder: (id: string | null) => remap('folders', id) };
}

export function previewBackup(db: RelayDatabase, data: Payload, token: string): BackupPreview {
  return {
    token, sections: data.sections, duplicates: plan(db, data, 'merge').duplicates,
    counts: {
      folders: data.folders?.length ?? 0, connections: data.connections?.length ?? 0,
      snippets: data.snippets?.length ?? 0, terminalProfiles: data.terminalProfiles?.length ?? 0,
      highlighting: data.highlighting?.profiles.length ?? 0,
      tabs: data.workspace?.tabs.length ?? 0, credentials: data.connections?.filter(item => item.secret).length ?? 0,
    },
  };
}

export function importBackup(db: RelayDatabase, data: Payload, mode: 'merge' | 'replace') {
  db.transaction(() => {
    const previousSettings = db.readSettings();
    const previousWorkspace = db.workspace();
    const previousProfiles = db.profiles();
    const previousSnippets = db.snippets();
    const changes = plan(db, data, mode);
    if (data.highlighting) {
      const validated = schema.highlightConfig.safeParse(changes.highlighting);
      if (!validated.success) throw new RelayError('highlight_limit', 'This backup would exceed the highlighting profile limit.');
      db.saveHighlighting(validated.data);
    }
    if (mode === 'replace') {
      if (data.sections.connections) {
        const retained = new Set(changes.connections.map(profile => profile.id));
        for (const profile of previousProfiles) if (!retained.has(profile.id)) db.deleteProfile(profile.id);
      }
      if (data.sections.folders) db.clearForImport('folders');
      if (data.sections.snippets) db.clearForImport('snippets');
      if (data.sections.terminalProfiles) db.clearForImport('terminal_profiles');
    }
    for (const folder of changes.folders) db.saveFolder(folder);
    if (mode === 'replace' && data.sections.folders && !data.sections.connections) {
      for (const profile of previousProfiles) db.moveProfile(profile.id, changes.mapFolder(profile.folderId));
    }
    for (const profile of changes.connections) {
      db.saveProfile(mode === 'replace' && data.sections.credentials ? { ...profile, secret: profile.secret ?? '' } : profile);
    }
    for (const profile of changes.credentialAdditions) db.saveProfile(profile);
    if (mode === 'replace' && data.sections.folders && !data.sections.snippets) {
      for (const snippet of previousSnippets) {
        const folderId = snippet.scope.kind === 'folder' ? changes.mapFolder(snippet.scope.id) : null;
        if (folderId) db.saveSnippet({ ...snippet, scope: { kind: 'folder', id: folderId } });
      }
    }
    for (const item of changes.snippets) db.saveSnippet(item);
    for (const item of changes.terminalProfiles) db.saveTerminalProfile(item);
    if (data.settings || data.activeAppearance) {
      const currentAppearance = appearanceOf(previousSettings);
      db.saveSettings({ ...previousSettings, ...data.settings, ...(data.activeAppearance ?? currentAppearance) });
    }
    if (data.sections.workspace) {
      const imported = data.workspace && changes.mapWorkspace(data.workspace, mode === 'merge');
      const merged = mode === 'merge' && previousWorkspace && imported
        ? { tabs: [...previousWorkspace.tabs, ...imported.tabs], activeTab: imported.activeTab || previousWorkspace.activeTab }
        : imported ?? (mode === 'merge' ? previousWorkspace : null);
      const validated = schema.workspace.nullable().safeParse(merged);
      if (!validated.success) throw new RelayError('workspace_limit', 'This backup would exceed the 32-pane workspace limit.');
      db.setState('workspace', validated.data);
      if (data.window) db.setState('window', data.window);
    } else if (data.sections.connections && mode === 'replace' && previousWorkspace) {
      db.setState('workspace', changes.mapWorkspace(previousWorkspace, false));
    }
  });
}
