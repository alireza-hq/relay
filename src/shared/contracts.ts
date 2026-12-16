export type Auth = 'agent' | 'password' | 'key';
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
  defaultShell: string;
  fontFamily: string;
  fontSize: number;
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
  id: string;
  folderId: string | null;
  favorite: boolean;
  notes: string;
  hasSecret: boolean;
}

export type ProfileInput = Omit<Profile, 'hasSecret'> & { secret?: string };
export interface Folder { id: string; name: string; parentId: string | null }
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
  | { id: string; type: 'data'; data: string }
  | { id: string; type: 'state'; state: State; message?: string };

export interface SessionStart {
  id: string;
  request: SessionRequest;
  cols: number;
  rows: number;
  test: boolean;
  credentialProfileId?: string;
}

export interface ImportCandidate {
  id: string;
  name: string;
  settings: Partial<Pick<Settings, 'fontFamily' | 'fontSize' | 'scheme' | 'cursor' | 'opacity'>>;
}

export interface Snapshot {
  profiles: Profile[];
  folders: Folder[];
  settings: Settings;
  shells: Shell[];
  hostKeys: HostKey[];
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };
type Call<T, A extends unknown[] = []> = (...args: A) => Promise<Result<T>>;

export interface RelayApi {
  snapshot: Call<Snapshot>;
  saveProfile: Call<Profile, [ProfileInput]>;
  deleteProfile: Call<void, [string]>;
  duplicateProfile: Call<Profile, [string]>;
  moveProfile: Call<void, [string, string | null]>;
  favorite: Call<void, [string, boolean]>;
  saveFolder: Call<Folder, [Folder]>;
  deleteFolder: Call<void, [string]>;
  saveSettings: Call<Settings, [Settings]>;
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
  copy: (data: string) => void;
  paste: Call<string>;
  approveWindowClose: Call<void>;
  onSession: (callback: (event: SessionEvent) => void) => () => void;
  onTrust: (callback: (event: TrustEvent) => void) => () => void;
  onWindowClose: (callback: () => void) => () => void;
}
