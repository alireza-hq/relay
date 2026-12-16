import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { Result } from '../shared/contracts';

export async function value<T>(call: Promise<Result<T>>): Promise<T> {
  const result = await call;
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : 'Relay could not complete the operation.';
}

export function IconButton({ label, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" className={'icon-button ' + className} title={label} aria-label={label} {...props} />;
}

export function Modal({ title, children, onClose, wide = false, alert = false }: {
  title: string; children: ReactNode; onClose: () => void; wide?: boolean; alert?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className={'modal' + (wide ? ' modal-wide' : '')} aria-label={title} aria-modal="true"
    role={alert ? 'alertdialog' : undefined}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="modal-header"><h2>{title}</h2><IconButton label="Close dialog" onClick={onClose}><X size={17} /></IconButton></header>
    {children}
  </dialog>;
}

export interface MenuItem { label: string; run: () => void; icon?: ReactNode; danger?: boolean; disabled?: boolean; divider?: boolean }
export interface MenuState { x: number; y: number; items: MenuItem[] }

export function Menu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = element.current;
    if (!box) return;
    box.style.left = Math.max(4, Math.min(menu.x, innerWidth - box.offsetWidth - 5)) + 'px';
    box.style.top = Math.max(4, Math.min(menu.y, innerHeight - box.offsetHeight - 5)) + 'px';
    box.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const dismiss = (event: PointerEvent) => { if (!box.contains(event.target as Node)) onClose(); };
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('resize', onClose);
    return () => { window.removeEventListener('pointerdown', dismiss, true); window.removeEventListener('resize', onClose); };
  }, [menu, onClose]);
  return <div ref={element} className="context-menu" role="menu" onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  }}>
    {menu.items.map(item => <button type="button" key={item.label} role="menuitem" disabled={item.disabled}
      className={(item.danger ? 'danger-text ' : '') + (item.divider ? 'menu-divider' : '')}
      onClick={() => { onClose(); item.run(); }}><span className="menu-icon">{item.icon}</span>{item.label}</button>)}
  </div>;
}

export function Confirm({ title, text, label, onConfirm, onClose, danger }: {
  title: string; text: string; label: string; onConfirm: () => void; onClose: () => void; danger?: boolean;
}) {
  return <Modal title={title} onClose={onClose} alert>
    <div className="modal-body"><p>{text}</p></div>
    <footer className="modal-footer">
      <button className="button" type="button" autoFocus onClick={onClose}>Cancel</button>
      <button className={'button ' + (danger ? 'danger-button' : 'primary-button')} type="button" onClick={onConfirm}>{label}</button>
    </footer>
  </Modal>;
}
