import { useEffect, useRef, useState } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { ArrowDown, ArrowUp, Clipboard, Copy, Eraser, Search, X } from 'lucide-react';
import type { Settings, State } from '../shared/contracts';
import type { HighlightProfile } from '../shared/highlighting';
import { TerminalHighlighter } from './TerminalHighlighter';
import { clearTerminalDisplay } from './clear-terminal';
import { cleanClipboard, multipleLines } from '../shared/terminal-input';
import { terminalFontStack, terminalSymbolFont } from '../shared/terminal-font';
import { Confirm, IconButton, type MenuState, value } from './ui';

export interface TerminalHandle {
  write: (data: string, done: () => void) => void;
  snippet: (text: string, execute: boolean) => boolean;
  focus: () => void;
  search: () => void;
  clear: () => void;
  dimensions: () => { cols: number; rows: number };
}

const colorNames = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'] as const;

export function TerminalView({ id, visible, focused, onFocus, settings, state, highlight, register, onSize, menu, error }: {
  id: string; visible: boolean; focused: boolean; onFocus: () => void; settings: Settings; state: State;
  highlight?: HighlightProfile;
  register: (id: string, terminal: TerminalHandle | null) => void;
  onSize: (id: string, cols: number, rows: number) => void;
  menu: (state: MenuState) => void; error: (error: unknown) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const term = useRef<Terminal>(null);
  const highlighter = useRef<TerminalHighlighter>(null);
  const clearAction = useRef<() => void>(null);
  const scheduleFit = useRef<() => void>(null);
  const addon = useRef<SearchAddon>(null);
  const current = useRef(settings);
  const shown = useRef(visible);
  shown.current = visible;
  current.current = settings;
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState('');
  const [confirmPaste, setConfirmPaste] = useState<string>();

  function pasteText(text: string) {
    const safe = cleanClipboard(text);
    if (multipleLines(safe) && !term.current?.modes.bracketedPasteMode) setConfirmPaste(safe);
    else term.current?.paste(safe);
  }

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
      theme, fontFamily: terminalFontStack(options.fontFamily),
      fontSize: options.fontSize, cursorStyle: options.cursor, cursorBlink: options.cursorBlink, scrollback: options.scrollback,
      fontWeight: options.fontWeight, fontWeightBold: Math.max(700, options.fontWeight),
      lineHeight: options.lineHeight, letterSpacing: options.letterSpacing,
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
    term.current = terminal; addon.current = search;
    renderOptions(terminal);
    terminal.loadAddon(fitting);
    terminal.loadAddon(search);
    terminal.open(element);
    const highlighting = new TerminalHighlighter(terminal);
    highlighter.current = highlighting;
    let frame = 0;
    let active = true;
    const refit = () => {
      if (!shown.current || frame) return;
      frame = requestAnimationFrame(() => { frame = 0; fitting.fit(); });
    };
    scheduleFit.current = refit;
    const observer = new ResizeObserver(refit);
    observer.observe(element);
    let scale = matchMedia('(resolution: ' + devicePixelRatio + 'dppx)');
    const scaleChanged = () => {
      scale.removeEventListener('change', scaleChanged);
      scale = matchMedia('(resolution: ' + devicePixelRatio + 'dppx)');
      scale.addEventListener('change', scaleChanged);
      refit();
    };
    scale.addEventListener('change', scaleChanged);
    void document.fonts.load('14px "' + terminalSymbolFont + '"', '\ue0b0').then(() => {
      if (!active) return;
      terminal.refresh(0, terminal.rows - 1);
      refit();
    }).catch(() => undefined);
    terminal.parser.registerOscHandler(8, () => true);
    terminal.parser.registerOscHandler(52, () => true);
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
      if (event.type !== 'keydown' || !event.ctrlKey || event.altKey || event.metaKey) return true;
      const key = event.key.toLowerCase();
      if (key === 'c' && terminal.hasSelection()) {
        event.preventDefault();
        window.relay.copy(terminal.getSelection());
        return false;
      }
      if (!event.shiftKey) return true;
      if (!['c', 'v', 'f'].includes(key)) return true;
      event.preventDefault();
      if (key === 'v') void value(window.relay.paste()).then(pasteText).catch(error);
      if (key === 'f') setSearchOpen(true);
      return false;
    });
    search.onDidChangeResults(({ resultIndex, resultCount }) => {
      setFound(resultCount ? (resultIndex + 1) + ' / ' + resultCount : '0 matches');
    });
    if (shown.current) fitting.fit();
    const clear = () => terminal.write('', () => {
      if (!active) return;
      search.clearDecorations();
      setFound('');
      highlighting.reset();
      clearTerminalDisplay(terminal);
    });
    clearAction.current = clear;
    register(id, {
      write: (data, done) => terminal.write(data, done), focus: () => terminal.focus(),
      snippet: (text, execute) => {
        const safe = cleanClipboard(text);
        const bracketed = terminal.modes.bracketedPasteMode;
        if (!execute && /[\r\n\t]/.test(safe) && !bracketed) return false;
        terminal.paste(safe);
        if (execute) terminal.input('\r', true);
        terminal.focus();
        return true;
      },
      search: () => { setSearchOpen(true); searchField.current?.focus(); },
      clear,
      dimensions: () => ({ cols: terminal.cols, rows: terminal.rows }),
    });
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
      scale.removeEventListener('change', scaleChanged);
      scheduleFit.current = null;
      register(id, null);
      highlighter.current = null;
      clearAction.current = null;
      highlighting.dispose();
      term.current = null;
      terminal.dispose();
    };
  }, [id, register, onSize, error]);

  useEffect(() => { highlighter.current?.configure(highlight, visible); }, [highlight, visible, id, register, onSize, error]);
  useEffect(() => {
    if (term.current) renderOptions(term.current);
    if (visible) scheduleFit.current?.();
  }, [settings.scheme, settings.fontFamily, settings.fontSize, settings.fontWeight, settings.lineHeight, settings.letterSpacing,
    settings.cursor, settings.cursorBlink, settings.scrollback, settings.opacity, visible]);

  useEffect(() => { if (visible && focused) term.current?.focus(); }, [visible, focused]);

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

  const paste = () => void value(window.relay.paste()).then(text => { pasteText(text); term.current?.focus(); }).catch(error);
  return <section className={'terminal-view ' + (visible ? '' : 'terminal-hidden')} aria-hidden={!visible}
    onFocusCapture={onFocus} onPointerDown={onFocus}
    onPasteCapture={event => {
      if (event.target === searchField.current) return;
      event.preventDefault();
      event.stopPropagation();
      pasteText(event.clipboardData.getData('text/plain').slice(0, 4_000_000));
    }}
    onDrop={event => event.preventDefault()}
    style={{ backgroundColor: settings.scheme.background + Math.round(settings.opacity * 2.55).toString(16).padStart(2, '0') }}>
    <div className="terminal-canvas" ref={panel} data-session-state={state} onContextMenu={event => {
      event.preventDefault();
      const terminal = term.current;
      if (!terminal) return;
      if (terminal.modes.mouseTrackingMode !== 'none' && !event.shiftKey) return;
      if (settings.rightClick === 'paste' && !event.shiftKey) {
        if (state === 'active') paste();
        return;
      }
      menu({ x: event.clientX, y: event.clientY, items: [
        { label: 'Copy selection', icon: <Copy size={14} />, disabled: !terminal.hasSelection(),
          run: () => { window.relay.copy(terminal.getSelection()); terminal.focus(); } },
        { label: 'Paste', icon: <Clipboard size={14} />, run: paste, disabled: state !== 'active' },
        { label: 'Select all', run: () => { terminal.selectAll(); terminal.focus(); } },
        { label: 'Find in terminal', icon: <Search size={14} />, run: () => setSearchOpen(true) },
        { label: 'Clear terminal', icon: <Eraser size={14} />, divider: true, run: () => { clearAction.current?.(); terminal.focus(); } },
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
    {confirmPaste !== undefined && <Confirm title="Paste multiple lines?" label="Paste lines"
      text="This terminal has bracketed paste disabled. Pasting these lines can submit commands."
      onClose={() => setConfirmPaste(undefined)} onConfirm={() => {
        const text = confirmPaste;
        setConfirmPaste(undefined);
        term.current?.paste(text);
        term.current?.focus();
      }} />}
  </section>;
}
