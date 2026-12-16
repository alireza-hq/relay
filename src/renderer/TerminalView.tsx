import { useEffect, useRef, useState } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { ArrowDown, ArrowUp, Clipboard, Copy, Search, X } from 'lucide-react';
import type { Settings, State } from '../shared/contracts';
import { IconButton, type MenuState, value } from './ui';

export interface TerminalHandle {
  write: (data: string) => void;
  focus: () => void;
  search: () => void;
  dimensions: () => { cols: number; rows: number };
}

const colorNames = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'] as const;

export function TerminalView({ id, visible, settings, state, register, onSize, menu, error }: {
  id: string; visible: boolean; settings: Settings; state: State;
  register: (id: string, terminal: TerminalHandle | null) => void;
  onSize: (id: string, cols: number, rows: number) => void;
  menu: (state: MenuState) => void; error: (error: unknown) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const term = useRef<Terminal>(null);
  const fit = useRef<FitAddon>(null);
  const addon = useRef<SearchAddon>(null);
  const current = useRef(settings);
  current.current = settings;
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState('');

  function renderOptions(terminal: Terminal) {
    const options = current.current;
    const scheme = options.scheme;
    const background = scheme.background;
    const theme: ITheme = {
      foreground: scheme.foreground, background: background + Math.round(options.opacity * 2.55).toString(16).padStart(2, '0'),
      cursor: scheme.cursor, cursorAccent: background, selectionBackground: scheme.selection,
    };
    colorNames.forEach((name, index) => { theme[name] = scheme.colors[index]; });
    terminal.options = {
      theme, fontFamily: '"' + options.fontFamily.replace(/["\\]/g, '') + '", "Relay Nerd Symbols", "Cascadia Mono", Consolas, monospace',
      fontSize: options.fontSize, cursorStyle: options.cursor, cursorBlink: options.cursorBlink, scrollback: options.scrollback,
    };
  }

  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    const terminal = new Terminal({
      allowTransparency: true, allowProposedApi: true, convertEol: false, altClickMovesCursor: true,
      drawBoldTextInBrightColors: true, overviewRulerWidth: 0, scrollOnUserInput: true,
    });
    const fitting = new FitAddon();
    const search = new SearchAddon();
    term.current = terminal; fit.current = fitting; addon.current = search;
    renderOptions(terminal);
    terminal.loadAddon(fitting);
    terminal.loadAddon(search);
    terminal.open(element);
    const observer = new ResizeObserver(() => fitting.fit());
    observer.observe(element);
    terminal.onResize(({ cols, rows }) => {
      window.relay.resize(id, cols, rows);
      onSize(id, cols, rows);
    });
    terminal.onData(data => {
      let start = 0;
      while (start < data.length) {
        let end = Math.min(start + 32768, data.length);
        const last = data.charCodeAt(end - 1);
        if (last >= 0xd800 && last <= 0xdbff && end < data.length) end--;
        window.relay.input(id, data.slice(start, end));
        start = end;
      }
    });
    terminal.onSelectionChange(() => {
      if (current.current.copyOnSelect && terminal.hasSelection()) window.relay.copy(terminal.getSelection());
    });
    terminal.attachCustomKeyEventHandler(event => {
      if (event.type !== 'keydown' || !event.ctrlKey || !event.shiftKey || event.altKey) return true;
      const key = event.key.toLowerCase();
      if (!['c', 'v', 'f'].includes(key)) return true;
      event.preventDefault();
      if (key === 'c' && terminal.hasSelection()) window.relay.copy(terminal.getSelection());
      if (key === 'v') void value(window.relay.paste()).then(text => terminal.paste(text)).catch(error);
      if (key === 'f') setSearchOpen(true);
      return false;
    });
    search.onDidChangeResults(({ resultIndex, resultCount }) => {
      setFound(resultCount ? (resultIndex + 1) + ' / ' + resultCount : '0 matches');
    });
    fitting.fit();
    register(id, {
      write: data => terminal.write(data), focus: () => terminal.focus(),
      search: () => { setSearchOpen(true); searchField.current?.focus(); },
      dimensions: () => ({ cols: terminal.cols, rows: terminal.rows }),
    });
    return () => { observer.disconnect(); register(id, null); terminal.dispose(); };
  }, [id, register, onSize, error]);

  useEffect(() => {
    if (term.current) renderOptions(term.current);
    if (visible) fit.current?.fit();
  }, [settings, visible]);

  useEffect(() => { if (visible) term.current?.focus(); }, [visible]);

  useEffect(() => { if (searchOpen) searchField.current?.focus(); }, [searchOpen]);

  function find(text: string, previous = false, incremental = false) {
    if (!text) { addon.current?.clearDecorations(); setFound(''); return; }
    const search = addon.current;
    const options = { incremental, decorations: {
      matchBackground: '#353f5e', matchBorder: '#53628b', matchOverviewRuler: '#53628b',
      activeMatchBackground: '#725929', activeMatchBorder: '#e0af68', activeMatchColorOverviewRuler: '#e0af68',
    } };
    const foundMatch = previous ? search?.findPrevious(text, options) : search?.findNext(text, options);
    if (!foundMatch) setFound('0 matches');
  }

  function closeSearch() {
    setSearchOpen(false); addon.current?.clearDecorations(); term.current?.focus();
  }

  const paste = () => void value(window.relay.paste()).then(text => { term.current?.paste(text); term.current?.focus(); }).catch(error);
  return <section className={'terminal-view ' + (visible ? '' : 'terminal-hidden')} aria-hidden={!visible}
    style={{ backgroundColor: settings.scheme.background + Math.round(settings.opacity * 2.55).toString(16).padStart(2, '0') }}>
    <div className="terminal-canvas" ref={panel} data-session-state={state} onContextMenu={event => {
      event.preventDefault();
      const terminal = term.current;
      if (!terminal) return;
      if (terminal.modes.mouseTrackingMode !== 'none' && !event.shiftKey) return;
      if (settings.rightClick === 'paste') {
        if (terminal.hasSelection()) {
          window.relay.copy(terminal.getSelection()); terminal.clearSelection();
        } else if (state === 'active') paste();
        return;
      }
      menu({ x: event.clientX, y: event.clientY, items: [
        { label: 'Copy selection', icon: <Copy size={14} />, disabled: !terminal.hasSelection(),
          run: () => { window.relay.copy(terminal.getSelection()); terminal.focus(); } },
        { label: 'Paste', icon: <Clipboard size={14} />, run: paste, disabled: state !== 'active' },
        { label: 'Select all', run: () => { terminal.selectAll(); terminal.focus(); } },
        { label: 'Find in terminal', icon: <Search size={14} />, run: () => setSearchOpen(true) },
      ] });
    }} />
    {searchOpen && visible && <div className="terminal-search">
      <Search size={15} /><input ref={searchField} aria-label="Find in terminal" placeholder="Find in terminal" value={query}
        onChange={event => { setQuery(event.target.value); find(event.target.value, false, true); }}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); closeSearch(); }
          if (event.key === 'Enter') { event.preventDefault(); find(query, event.shiftKey); }
        }} />
      <span>{found}</span>
      <IconButton label="Previous match" onClick={() => find(query, true)}><ArrowUp size={14} /></IconButton>
      <IconButton label="Next match" onClick={() => find(query)}><ArrowDown size={14} /></IconButton>
      <IconButton label="Close terminal search" onClick={closeSearch}><X size={15} /></IconButton>
    </div>}
  </section>;
}
