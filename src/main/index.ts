import { app, BrowserWindow, clipboard, dialog, ipcMain, session, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { credentials } from './credentials';
import { RelayDatabase } from './database';
import { asError, RelayError } from './errors';
import { detectShells, inspectTerminal, type DetectedShell } from './platform';
import * as schema from './schema';
import { Sessions } from './sessions';
import { SshManager } from './ssh';

let window: BrowserWindow | null = null;
let db: RelayDatabase | undefined;
let sessions: Sessions | undefined;
const renderer = join(__dirname, '../renderer/index.html');
const rendererUrl = pathToFileURL(renderer).href;
let approvedClose = false;
let detected: DetectedShell[] = [];

app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-crash-reporter');
const dirArgument = process.argv.find(arg => arg.startsWith('--relay-data-dir='));
if (!app.isPackaged && dirArgument) app.setPath('userData', dirArgument.slice('--relay-data-dir='.length));

function senderAllowed(event: IpcMainEvent | IpcMainInvokeEvent) {
  return window && event.sender === window.webContents && event.senderFrame
    && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === rendererUrl;
}

function handle<S extends z.ZodType>(channel: string, args: S, action: (input: z.output<S>) => unknown) {
  ipcMain.handle(channel, async (event, ...input: unknown[]) => {
    try {
      if (!senderAllowed(event)) throw new RelayError('forbidden', 'This request did not originate from Relay.');
      const parsed = args.safeParse(input);
      if (!parsed.success) throw new RelayError('invalid_input', parsed.error.issues[0]?.message ?? 'Invalid input.');
      return { ok: true, value: await action(parsed.data) };
    } catch (error) { return { ok: false, error: asError(error) }; }
  });
}

function receive<S extends z.ZodType>(channel: string, args: S, action: (input: z.output<S>) => void) {
  ipcMain.on(channel, (event, ...input: unknown[]) => {
    if (!senderAllowed(event)) return;
    const parsed = args.safeParse(input);
    if (parsed.success) {
      try { action(parsed.data); } catch { /* A terminal can exit while input is in flight. */ }
    }
  });
}

function send(channel: string, value?: unknown) {
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(channel, value);
}

function bind(database: RelayDatabase, manager: Sessions, ssh: SshManager) {
  const none = z.tuple([]);
  const id = z.tuple([schema.id]);
  handle('snapshot', none, () => ({
    profiles: database.profiles(), folders: database.folders(), settings: database.readSettings(),
    shells: detected.map(({ id: shellId, label, kind }) => ({ id: shellId, label, kind })), hostKeys: database.hostKeys(),
  }));
  handle('profile.save', z.tuple([schema.profile]), ([profile]) => database.saveProfile(profile));
  handle('profile.delete', id, ([value]) => database.deleteProfile(value));
  handle('profile.duplicate', id, ([value]) => database.duplicateProfile(value));
  handle('profile.move', z.tuple([schema.id, schema.id.nullable()]), ([value, folder]) => database.moveProfile(value, folder));
  handle('profile.favorite', z.tuple([schema.id, z.boolean()]), ([value, favorite]) => database.favorite(value, favorite));
  handle('folder.save', z.tuple([schema.folder]), ([folder]) => database.saveFolder(folder));
  handle('folder.delete', id, ([value]) => database.deleteFolder(value));
  handle('settings.save', z.tuple([schema.settings]), ([value]) => database.saveSettings(value));
  handle('settings.inspectTerminal', none, inspectTerminal);
  handle('ssh.forget', z.tuple([schema.host, schema.port]), ([host, port]) => database.forgetHost(host, port));
  handle('ssh.trust', z.tuple([schema.id, z.boolean()]), ([value, approved]) => ssh.decide(value, approved));
  handle('ssh.pickKey', none, async () => {
    if (!window) return null;
    const picked = await dialog.showOpenDialog(window, { title: 'Select OpenSSH private key', properties: ['openFile', 'showHiddenFiles'] });
    return picked.canceled ? null : picked.filePaths[0] ?? null;
  });
  handle('session.start', z.tuple([schema.start]), ([value]) => manager.open(value));
  handle('session.reconnect', id, ([value]) => manager.reconnect(value));
  handle('session.disconnect', id, ([value]) => manager.disconnect(value));
  handle('session.close', id, ([value]) => manager.close(value));
  receive('session.input', z.tuple([schema.id, z.string().max(65536)]), ([value, data]) => manager.input(value, data));
  receive('session.resize', z.tuple([schema.id, schema.cols, schema.rows]), ([value, cols, rows]) => manager.resize(value, cols, rows));
  receive('clipboard.copy', z.tuple([z.string().max(4_000_000)]), ([text]) => {
    void clipboard.writeText(text).catch(() => {});
  });
  handle('clipboard.paste', none, async () => (await clipboard.readText()).slice(0, 4_000_000));
  handle('window.approveClose', none, () => { approvedClose = true; window?.close(); });
}

async function start() {
  const data = app.getPath('userData');
  mkdirSync(data, { recursive: true });
  db = new RelayDatabase(join(data, 'relay.sqlite'), credentials);
  const native = join(app.isPackaged ? process.resourcesPath : join(__dirname, '..'), 'native');
  const helper = join(native, 'relay-askpass.exe');
  const ssh = new SshManager(db, join(data, 'ssh-runtime'), helper, request => send('ssh.approval', request));
  sessions = new Sessions(db, ssh, id => detected.find(shell => shell.id === id), event => send('session.event', event));
  bind(db, sessions, ssh);
  detected = await detectShells();

  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.on('will-download', event => event.preventDefault());
  window = new BrowserWindow({
    title: 'Relay', width: 1240, height: 800, minWidth: 760, minHeight: 480,
    backgroundColor: '#171821', titleBarStyle: 'hidden',
    icon: join(native, 'relay.ico'),
    titleBarOverlay: { color: '#15161e', symbolColor: '#a9b1d6', height: 38 },
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true,
      nodeIntegration: false, spellcheck: false, devTools: !app.isPackaged,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.webContents.on('render-process-gone', () => { sessions?.dispose(); });
  window.on('close', event => {
    if (!approvedClose && sessions?.hasLive() && db?.readSettings().confirmClose) {
      event.preventDefault();
      send('window.closeRequested');
    }
  });
  window.on('closed', () => { window = null; });
  await window.loadFile(renderer);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(start).catch(() => {
    dialog.showErrorBox('Relay', 'Relay could not start. Check the installation and access to its application data directory.');
    app.quit();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { sessions?.dispose(); db?.close(); db = undefined; });
}
