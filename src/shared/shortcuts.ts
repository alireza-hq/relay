import type { ShortcutAction, Shortcuts } from './contracts';

export const shortcutLabels: Record<ShortcutAction, string> = {
  palette: 'Command palette', newTab: 'New local tab', closeTab: 'Close tab', nextTab: 'Next tab',
  previousTab: 'Previous tab', sidebar: 'Toggle sidebar', splitVertical: 'Split vertically',
  splitHorizontal: 'Split horizontally', nextPane: 'Next pane', previousPane: 'Previous pane',
  maximizePane: 'Maximize or restore pane', closePane: 'Close pane', reconnect: 'Reconnect pane',
  snippets: 'Manage snippets', settings: 'Settings', clearTerminal: 'Clear terminal',
};
const reserved = new Set(['Ctrl+Shift+C', 'Ctrl+Shift+V', 'Ctrl+Shift+F']);
const aliases: Record<string, string> = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down' };

export function shortcutFor(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>) {
  if (!event.ctrlKey || event.metaKey || event.altKey) return '';
  const key = aliases[event.key] ?? (event.key.length === 1 ? event.key.toUpperCase() : event.key);
  return 'Ctrl+' + (event.shiftKey ? 'Shift+' : '') + key;
}

export function validShortcut(binding: string) {
  return binding === '' || !reserved.has(binding)
    && (/^Ctrl\+Shift\+(?:[A-Z0-9]|Left|Right|Up|Down|Tab|F(?:[1-9]|1[0-2]))$/.test(binding)
      || /^Ctrl\+(?:K|Tab|,|F(?:[1-9]|1[0-2]))$/.test(binding));
}

export function shortcutConflicts(bindings: Shortcuts) {
  const values = Object.values(bindings).filter(Boolean);
  return [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
}
