import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Maximize2, Minimize2, RotateCw, X } from 'lucide-react';
import type { Settings, WorkspacePane, WorkspaceTab } from '../shared/contracts';
import type { HighlightProfile } from '../shared/highlighting';
import { changeNode, layOut, whole, type Rect } from '../shared/layout';
import type { PaneRuntime } from './useWorkspace';
import { IconButton, type MenuState } from './ui';
import { TerminalView, type TerminalHandle } from './TerminalView';

interface Drag { id: string; ratio: number }
const clamp = (ratio: number) => Math.max(0.1, Math.min(0.9, ratio));
const position = (rect: Rect) => ({
  left: rect.left + '%', top: rect.top + '%', width: rect.width + '%', height: rect.height + '%',
});

export function PaneBoard({ tabs, active, runtime, settings, highlight, select, resize, close, maximize, reconnect, context,
  register, onSize, menu, error, overlay }: {
  tabs: WorkspaceTab[]; active: string; runtime: Record<string, PaneRuntime>; settings: Settings;
  highlight: (pane: WorkspacePane) => HighlightProfile | undefined;
  select: (tab: string, pane: string) => void; resize: (tab: string, split: string, ratio: number) => void;
  close: (tab: WorkspaceTab, pane: WorkspacePane) => void; maximize: (tab: WorkspaceTab, pane: WorkspacePane) => void;
  reconnect: (pane: WorkspacePane) => void; context: (tab: WorkspaceTab, pane: WorkspacePane, x: number, y: number) => void;
  register: (id: string, terminal: TerminalHandle | null) => void; onSize: (id: string, cols: number, rows: number) => void;
  menu: (state: MenuState) => void; error: (reason: unknown) => void; overlay: (pane: WorkspacePane) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<Drag | null>(null);

  function slide(event: PointerEvent<HTMLDivElement>, tab: WorkspaceTab, id: string, rect: Rect, vertical: boolean, ratio: number) {
    if (event.button !== 0 || !box.current) return;
    const element = event.currentTarget;
    const geometry = box.current.getBoundingClientRect();
    drag.current = { id, ratio };
    element.setPointerCapture(event.pointerId);
    let frame = 0;
    const move = (event: globalThis.PointerEvent) => {
      const percent = vertical ? (event.clientX - geometry.left) * 100 / geometry.width
        : (event.clientY - geometry.top) * 100 / geometry.height;
      const next = clamp(vertical ? (percent - rect.left) / rect.width : (percent - rect.top) / rect.height);
      drag.current = { id, ratio: next };
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; setPreview(drag.current); });
    };
    const finish = () => {
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', finish);
      element.removeEventListener('pointercancel', finish);
      element.removeEventListener('lostpointercapture', finish);
      cancelAnimationFrame(frame);
      if (drag.current) resize(tab.id, id, drag.current.ratio);
      drag.current = null;
      setPreview(null);
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', finish);
    element.addEventListener('pointercancel', finish);
    element.addEventListener('lostpointercapture', finish);
  }

  return <div className="pane-board" ref={box}>
    {tabs.map(tab => {
      const root = preview ? changeNode(tab.root, preview.id, node => node.kind === 'split' ? { ...node, ratio: preview.ratio } : node) : tab.root;
      const { tiles, dividers } = layOut(root);
      const split = root.kind === 'split';
      return <div className={'pane-tab' + (tab.id === active ? '' : ' pane-inactive')}
        aria-hidden={tab.id !== active} inert={tab.id !== active} key={tab.id}>
        {tiles.map(({ pane, rect }) => {
          const selected = tab.activePane === pane.id;
          const zoomed = tab.maximized === pane.id;
          const visible = tab.id === active && (!tab.maximized || zoomed);
          const session = runtime[pane.id];
          return <section key={pane.id} data-pane-id={pane.id} data-pane-active={tab.id === active && selected}
            aria-label={pane.title + ' pane'} inert={!visible} className={'terminal-pane' + (visible ? '' : ' pane-inactive')
              + (split ? ' terminal-pane-split' : '') + (selected ? ' terminal-pane-active' : '')}
            style={position(zoomed ? whole : rect)}
            onPointerDownCapture={() => select(tab.id, pane.id)}>
            {split && <header className="pane-toolbar" onContextMenu={event => {
              event.preventDefault(); context(tab, pane, event.clientX, event.clientY);
            }}>
              <span className={'status-dot ' + (session?.state ?? 'closed')} /><span className="pane-title">{pane.title}</span>
              <IconButton label={zoomed ? 'Restore pane' : 'Maximize pane'} onClick={() => maximize(tab, pane)}>
                {zoomed ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              </IconButton>
              <IconButton label="Close pane" onClick={() => close(tab, pane)}><X size={14} /></IconButton>
            </header>}
            <div className="pane-content">
              {session ? <TerminalView id={pane.id} visible={visible} focused={visible && selected} onFocus={() => select(tab.id, pane.id)}
                state={session.state} highlight={highlight(pane)} register={register} onSize={onSize} settings={settings} menu={menu} error={error} />
                : <div className="pane-placeholder">
                  <span>{pane.request.kind === 'empty' ? 'No saved connection' : 'Disconnected'}</span>
                  <button type="button" className="button" onClick={() => reconnect(pane)}>
                    <RotateCw size={14} /> {pane.request.kind === 'empty' ? 'Quick connect' : 'Reconnect'}
                  </button>
                </div>}
              {visible && overlay(pane)}
            </div>
          </section>;
        })}
        {!tab.maximized && dividers.map(({ split: item, rect, position: edge }) => {
          const vertical = item.axis === 'vertical';
          return <div key={item.id} className={'pane-divider ' + item.axis} role="separator" aria-label="Resize split"
            aria-orientation={item.axis} aria-valuenow={Math.round(item.ratio * 100)} aria-valuemin={10} aria-valuemax={90}
            tabIndex={0} style={vertical ? { left: edge + '%', top: rect.top + '%', height: rect.height + '%' }
              : { top: edge + '%', left: rect.left + '%', width: rect.width + '%' }}
            onPointerDown={event => slide(event, tab, item.id, rect, vertical, item.ratio)}
            onKeyDown={event => {
              const keys: Record<string, number> = vertical ? { ArrowLeft: -0.05, ArrowRight: 0.05 } : { ArrowUp: -0.05, ArrowDown: 0.05 };
              const step = keys[event.key];
              if (step === undefined) return;
              event.preventDefault();
              resize(tab.id, item.id, clamp(item.ratio + step));
            }} />;
        })}
      </div>;
    })}
  </div>;
}
