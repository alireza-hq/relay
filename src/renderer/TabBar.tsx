import { useState } from 'react';
import { ChevronDown, Plus, Server, Terminal, X } from 'lucide-react';
import type { SessionRequest, State } from '../shared/contracts';
import { IconButton } from './ui';

export interface Tab {
  id: string;
  title: string;
  request: SessionRequest;
  state: State;
  message?: string;
}

export function TabBar({ tabs, active, select, close, context, reorder, local, shells }: {
  tabs: Tab[]; active: string; select: (id: string) => void; close: (id: string) => void;
  context: (tab: Tab, x: number, y: number) => void; reorder: (source: string, destination: string) => void;
  local: () => void; shells: (x: number, y: number) => void;
}) {
  const [dragged, setDragged] = useState('');
  return <div className="tab-bar">
    <div className="tabs" role="tablist" aria-label="Terminal sessions">
      {tabs.map((tab, index) => {
        const selected = tab.id === active;
        const Icon = tab.request.kind === 'local' ? Terminal : Server;
        return <div key={tab.id} className={'tab-item ' + (selected ? 'tab-active' : '')}
          draggable onDragStart={event => {
            event.dataTransfer.setData('application/x-relay-tab', tab.id);
            event.dataTransfer.effectAllowed = 'move'; setDragged(tab.id);
          }} onDragOver={event => {
            if (dragged && dragged !== tab.id && event.dataTransfer.types.includes('application/x-relay-tab')) {
              event.preventDefault(); event.dataTransfer.dropEffect = 'move';
            }
          }} onDrop={event => {
            const source = event.dataTransfer.getData('application/x-relay-tab');
            if (dragged && source === dragged && source !== tab.id) { event.preventDefault(); reorder(source, tab.id); }
            setDragged('');
          }} onDragEnd={() => setDragged('')}
          onAuxClick={event => { if (event.button === 1) close(tab.id); }}
          onContextMenu={event => { event.preventDefault(); context(tab, event.clientX, event.clientY); }}>
          <button type="button" className="tab-select" role="tab" aria-selected={selected}
            tabIndex={selected ? 0 : -1} onClick={() => select(tab.id)}
            onKeyDown={event => {
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();
                const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
                if (next) select(next.id);
              }
              if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                event.preventDefault();
                const rect = event.currentTarget.getBoundingClientRect();
                context(tab, rect.left, rect.bottom);
              }
            }}>
            <Icon size={15} /><span title={tab.title}>{tab.title}</span><span className={'status-dot ' + tab.state} />
          </button>
          <IconButton label={'Close ' + tab.title} onClick={() => close(tab.id)}><X size={14} /></IconButton>
        </div>;
      })}
    </div>
    <div className="tab-tools">
      <IconButton label="New local terminal" onClick={local}><Plus size={17} /></IconButton>
      <IconButton label="Choose shell" onClick={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        shells(rect.left, rect.bottom);
      }}><ChevronDown size={15} /></IconButton>
    </div>
  </div>;
}
