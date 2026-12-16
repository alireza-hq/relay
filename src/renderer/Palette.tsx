import { useId, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Search } from 'lucide-react';
import { Modal } from './ui';

export interface PaletteItem {
  id: string;
  label: string;
  detail?: string;
  icon?: ReactNode;
  shortcut?: string;
  run: () => void;
}

export function Palette({ title, items, close }: { title: string; items: PaletteItem[]; close: () => void }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = items.filter(item => words.every(word => (item.label + ' ' + (item.detail ?? '')).toLowerCase().includes(word)));
  const active = matches[selected];
  function run(item: PaletteItem) { close(); item.run(); }

  return <Modal title={title} onClose={close}>
    <div className="palette">
      <label className="palette-search"><Search size={16} /><input autoFocus aria-label={'Search ' + title.toLowerCase()}
        role="combobox" aria-controls={id} aria-expanded="true" aria-autocomplete="list"
        aria-activedescendant={active ? id + '-' + selected : undefined} value={query} placeholder="Search…"
        onChange={event => { setQuery(event.target.value); setSelected(0); }}
        onKeyDown={event => {
          if (event.key === 'Enter' && active) { event.preventDefault(); run(active); return; }
          if (!['ArrowDown', 'ArrowUp'].includes(event.key) || !matches.length) return;
          event.preventDefault();
          const next = (selected + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
          setSelected(next);
          list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
        }} /></label>
      <div className="palette-results" id={id} ref={list} role="listbox" aria-label={title}>
        {matches.map((item, index) => <button key={item.id} id={id + '-' + index} type="button" role="option"
          aria-selected={index === selected} tabIndex={-1} onPointerMove={() => setSelected(index)} onClick={() => run(item)}>
          {item.icon ?? <ArrowRight size={15} />}<span>{item.label}{item.detail && <small>{item.detail}</small>}</span>
          {item.shortcut && <kbd>{item.shortcut}</kbd>}
        </button>)}
      </div>
      {!matches.length && <div className="palette-empty">No matches</div>}
    </div>
  </Modal>;
}
