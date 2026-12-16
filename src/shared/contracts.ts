import type { HighlightConfig } from './highlighting';

export type Auth = 'agent' | 'password' | 'key' | 'keyboard';
export type SshCompatibility = { mode: 'config' | 'modern' | 'cisco' }
  | { mode: 'custom'; kex?: string; hostKey?: string; mac?: string };
export const deviceTypes = ['server', 'switch', 'router', 'firewall', 'other'] as const;
export const folderColors = ['default', 'blue', 'green', 'yellow', 'orange', 'red', 'purple', 'cyan', 'gray'] as const;
export type FolderColor = typeof folderColors[number];
export interface SerialSettings {
  path: string; baudRate: number; dataBits: 5 | 6 | 7 | 8; parity: 'none' | 'even' | 'odd' | 'mark' | 'space';
  stopBits: 1 | 1.5 | 2; flowControl: 'none' | 'hardware' | 'software';
}
export type TreeItem = { kind: 'profile' | 'folder'; id: string };
export interface TreeDrop { parentId: string | null; anchor?: TreeItem; side?: 'before' | 'after' }
export type Cursor = 'block' | 'bar' | 'underline';

export interface Scheme {
  name: string;
  background: string;
  foreground: string;
  cursor: string;
  selection: string;
  colors: string[];
}

export interface Settings {
  connectionSort?: 'manual' | 'alphabetical';
  confirmMultiline: boolean;
  shortcuts: Shortcuts;
  defaultShell: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  letterSpacing: number;
  scheme: Scheme;
  cursor: Cursor;
  cursorBlink: boolean;
  opacity: number;
  scrollback: number;
  copyOnSelect: boolean;
  rightClick: 'menu' | 'paste';
  confirmClose: boolean;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  timeout: number;
  keepalive: number;
  keepaliveCount: number;
  reconnect: number;
}

export interface Target {
  compatibility?: SshCompatibility;
  deviceType?: typeof deviceTypes[number];
  startupMode?: 'none' | 'posix';
  name: string;
  host: string;
  port: number;
  username: string;
  auth: Auth;
  keyPath: string;
  initialDirectory: string;
  initialCommand: string;
  timeout: number | null;
  keepalive: number | null;
  keepaliveCount: number | null;
}

export interface Profile extends Target {
  highlight?: string;
  serial?: SerialSettings;
  position?: number;
  id: string;
  folderId: string | null;
  favorite: boolean;
  notes: string;
  hasSecret: boolean;
}

export type ProfileInput = Omit<Profile, 'hasSecret'> & { secret?: string };
export interface Folder { id: string; name: string; parentId: string | null; color?: FolderColor; position?: number; highlight?: string }
export interface Shell { id: string; label: string; kind: 'pwsh' | 'powershell' | 'cmd' | 'wsl' }
export interface HostKey { host: string; port: number; type: string; fingerprint: string }
export interface TrustRequest extends HostKey { id: string }
export type TrustEvent = { type: 'request'; request: TrustRequest } | { type: 'dismiss'; id: string };

export type SessionRequest =
  | { kind: 'local'; shellId: string }
  | { kind: 'saved'; profileId: string }
  | { kind: 'quick'; target: Target; secret?: string };

export type State = 'connecting' | 'active' | 'reconnecting' | 'closed' | 'failed';
export type SessionEvent =
  | { id: string; type: 'data'; data: string; delivery: number }
  | { id: string; type: 'state'; state: State; message?: string };

export interface SessionStart {
  id: string;
  request: SessionRequest;
  cols: number;
  rows: number;
  test: boolean;
  credentialProfileId?: string;
  restoring?: boolean;
}

export const shortcutActions = ['palette', 'newTab', 'closeTab', 'nextTab', 'previousTab', 'sidebar', 'splitVertical',
  'splitHorizontal', 'nextPane', 'previousPane', 'maximizePane', 'closePane', 'reconnect', 'snippets', 'settings', 'clearTerminal'] as const;
export type ShortcutAction = typeof shortcutActions[number];
export type Shortcuts = Record<ShortcutAction, string>;
export type SplitAxis = 'horizontal' | 'vertical';
export type RestorableRequest = Extract<SessionRequest, { kind: 'local' | 'saved' }> | { kind: 'empty' };
export interface WorkspacePane { kind: 'pane'; id: string; title: string; request: RestorableRequest }
export interface WorkspaceSplit { kind: 'split'; id: string; axis: SplitAxis; ratio: number; first: WorkspaceNode; second: WorkspaceNode }
export type WorkspaceNode = WorkspacePane | WorkspaceSplit;
export interface WorkspaceTab { id: string; title: string; activePane: string; maximized?: string; root: WorkspaceNode }
export interface Workspace { tabs: WorkspaceTab[]; activeTab: string }
export interface Snippet {
  id: string; name: string; description: string; command: string; favorite: boolean;
  scope: { kind: 'global' } | { kind: 'server' | 'folder'; id: string };
}
export type Appearance = Pick<Settings, 'fontFamily' | 'fontSize' | 'fontWeight' | 'lineHeight' | 'letterSpacing'
  | 'scheme' | 'cursor' | 'cursorBlink' | 'opacity'>;
export interface TerminalProfile { id: string; name: string; appearance: Appearance }
export const backupSections = ['connections', 'folders', 'favorites', 'snippets', 'settings', 'terminalProfiles', 'highlighting', 'workspace', 'credentials'] as const;
export type BackupSections = Record<Exclude<typeof backupSections[number], 'highlighting'>, boolean> & { highlighting?: boolean };
export interface BackupPreview {
  token: string;
  sections: BackupSections;
  counts: { folders: number; connections: number; snippets: number; terminalProfiles: number; highlighting?: number; tabs: number; credentials: number };
  duplicates: { folders: number; connections: number; snippets: number; terminalProfiles: number };
}

export interface ImportCandidate {
  id: string;
  name: string;
  settings: Partial<Appearance>;
}

export interface Snapshot {
  profiles: Profile[];
  folders: Folder[];
  settings: Settings;
  shells: Shell[];
  hostKeys: HostKey[];
  workspace: Workspace | null;
  snippets: Snippet[];
  terminalProfiles: TerminalProfile[];
  highlighting: HighlightConfig;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };
type Call<T, A extends unknown[] = []> = (...args: A) => Promise<Result<T>>;

export interface RelayApi {
  snapshot: Call<Snapshot>;
  saveProfile: Call<Profile, [ProfileInput]>;
  deleteProfile: Call<void, [string]>;
  duplicateProfile: Call<Profile, [string]>;
  moveProfile: Call<void, [string, string | null]>;
  moveTreeItem: Call<void, [TreeItem, TreeDrop]>;
  listSerialPorts: Call<string[]>;
  favorite: Call<void, [string, boolean]>;
  saveFolder: Call<Folder, [Folder]>;
  deleteFolder: Call<void, [string]>;
  saveSettings: Call<Settings, [Settings]>;
  saveWorkspace: (workspace: Workspace) => void;
  saveSnippet: Call<Snippet, [Snippet]>;
  deleteSnippet: Call<void, [string]>;
  saveTerminalProfile: Call<TerminalProfile, [TerminalProfile]>;
  deleteTerminalProfile: Call<void, [string]>;
  saveHighlighting: Call<void, [HighlightConfig]>;
  exportBackup: Call<boolean, [BackupSections, string]>;
  previewBackup: Call<BackupPreview | null, [string]>;
  applyBackup: Call<Snapshot, [string, 'merge' | 'replace']>;
  cancelBackup: Call<void>;
  inspectTerminal: Call<{ profiles: ImportCandidate[]; fonts: string[] }>;
  forgetHost: Call<void, [string, number]>;
  pickKey: Call<string | null>;
  trust: Call<void, [string, boolean]>;
  startSession: Call<void, [SessionStart]>;
  reconnect: Call<void, [string]>;
  disconnect: Call<void, [string]>;
  closeSession: Call<void, [string]>;
  input: (id: string, data: string) => void;
  resize: (id: string, cols: number, rows: number) => void;
  acknowledge: (id: string, delivery: number) => void;
  copy: (data: string) => void;
  paste: Call<string>;
  approveWindowClose: Call<void>;
  onSession: (callback: (event: SessionEvent) => void) => () => void;
  onTrust: (callback: (event: TrustEvent) => void) => () => void;
  onWindowClose: (callback: () => void) => () => void;
}
