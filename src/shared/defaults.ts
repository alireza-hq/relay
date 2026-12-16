import type { Scheme, Settings, Target } from './contracts';

export const tokyoNight: Scheme = {
  name: 'Tokyo Night', background: '#1a1b26', foreground: '#c0caf5', cursor: '#c0caf5', selection: '#33467c',
  colors: ['#15161e', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#a9b1d6',
    '#414868', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#c0caf5'],
};

export const schemes: Scheme[] = [
  tokyoNight,
  { name: 'Tokyo Night Storm', background: '#24283b', foreground: '#c0caf5', cursor: '#c0caf5', selection: '#3d59a1', colors: [...tokyoNight.colors] },
  { name: 'Campbell', background: '#0c0c0c', foreground: '#cccccc', cursor: '#ffffff', selection: '#4d4d4d',
    colors: ['#0c0c0c', '#c50f1f', '#13a10e', '#c19c00', '#0037da', '#881798', '#3a96dd', '#cccccc',
      '#767676', '#e74856', '#16c60c', '#f9f1a5', '#3b78ff', '#b4009e', '#61d6d6', '#f2f2f2'] },
];

export const defaults: Settings = {
  defaultShell: '', fontFamily: 'CaskaydiaCove Nerd Font Mono', fontSize: 14, scheme: tokyoNight, cursor: 'bar',
  cursorBlink: true, opacity: 100, scrollback: 10000, copyOnSelect: false, rightClick: 'menu',
  confirmClose: true, sidebarWidth: 268, sidebarCollapsed: false, timeout: 15,
  keepalive: 30, keepaliveCount: 3, reconnect: 0,
};

export const blankTarget: Target = {
  name: '', host: '', port: 22, username: '', auth: 'agent', keyPath: '',
  initialDirectory: '', initialCommand: '', timeout: null, keepalive: null, keepaliveCount: null,
};
