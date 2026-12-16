import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { RelayApi } from '../shared/contracts';

function listen<T>(channel: string, callback: (data: T) => void) {
  const listener = (_event: IpcRendererEvent, data: T) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => { ipcRenderer.removeListener(channel, listener); };
}

const api: RelayApi = {
  snapshot: () => ipcRenderer.invoke('snapshot'),
  saveProfile: profile => ipcRenderer.invoke('profile.save', profile),
  deleteProfile: id => ipcRenderer.invoke('profile.delete', id),
  duplicateProfile: id => ipcRenderer.invoke('profile.duplicate', id),
  moveProfile: (id, folderId) => ipcRenderer.invoke('profile.move', id, folderId),
  moveTreeItem: (item, drop) => ipcRenderer.invoke('tree.move', item, drop),
  listSerialPorts: () => ipcRenderer.invoke('serial.list'),
  favorite: (id, favorite) => ipcRenderer.invoke('profile.favorite', id, favorite),
  saveFolder: folder => ipcRenderer.invoke('folder.save', folder),
  deleteFolder: id => ipcRenderer.invoke('folder.delete', id),
  saveSettings: settings => ipcRenderer.invoke('settings.save', settings),
  saveWorkspace: workspace => ipcRenderer.send('workspace.save', workspace),
  saveSnippet: snippet => ipcRenderer.invoke('snippet.save', snippet),
  deleteSnippet: id => ipcRenderer.invoke('snippet.delete', id),
  saveTerminalProfile: profile => ipcRenderer.invoke('terminalProfile.save', profile),
  deleteTerminalProfile: id => ipcRenderer.invoke('terminalProfile.delete', id),
  saveHighlighting: config => ipcRenderer.invoke('highlighting.save', config),
  exportBackup: (sections, password) => ipcRenderer.invoke('backup.export', sections, password),
  previewBackup: password => ipcRenderer.invoke('backup.preview', password),
  applyBackup: (token, mode) => ipcRenderer.invoke('backup.apply', token, mode),
  cancelBackup: () => ipcRenderer.invoke('backup.cancel'),
  inspectTerminal: () => ipcRenderer.invoke('settings.inspectTerminal'),
  forgetHost: (host, port) => ipcRenderer.invoke('ssh.forget', host, port),
  pickKey: () => ipcRenderer.invoke('ssh.pickKey'),
  trust: (id, approved) => ipcRenderer.invoke('ssh.trust', id, approved),
  startSession: request => ipcRenderer.invoke('session.start', request),
  reconnect: id => ipcRenderer.invoke('session.reconnect', id),
  disconnect: id => ipcRenderer.invoke('session.disconnect', id),
  closeSession: id => ipcRenderer.invoke('session.close', id),
  input: (id, data) => ipcRenderer.send('session.input', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('session.resize', id, cols, rows),
  acknowledge: (id, delivery) => ipcRenderer.send('session.acknowledge', id, delivery),
  copy: text => ipcRenderer.send('clipboard.copy', text),
  paste: () => ipcRenderer.invoke('clipboard.paste'),
  approveWindowClose: () => ipcRenderer.invoke('window.approveClose'),
  onSession: callback => listen('session.event', callback),
  onTrust: callback => listen('ssh.approval', callback),
  onWindowClose: callback => listen('window.closeRequested', callback),
};
contextBridge.exposeInMainWorld('relay', api);
