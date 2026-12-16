import { useState, type FormEvent } from 'react';
import { Copy, FileCode, Pencil, Play, Plus, Search, Star, Trash2 } from 'lucide-react';
import type { Folder, Profile, Snippet } from '../shared/contracts';
import { folderPath } from './ConnectionForm';
import { Confirm, IconButton, message, Modal, value } from './ui';

export function snippetScope(item: Snippet, profiles: Profile[], folders: Folder[]) {
  if (item.scope.kind === 'global') return 'Global';
  const id = item.scope.id;
  if (item.scope.kind === 'server') return profiles.find(profile => profile.id === id)?.name ?? 'Saved server';
  const folder = folders.find(entry => entry.id === id);
  return folder ? folderPath(folder, folders) : 'Folder';
}

export function SnippetManager({ snippets, profiles, folders, close, refresh, insert, execute, active }: {
  snippets: Snippet[]; profiles: Profile[]; folders: Folder[]; close: () => void; refresh: () => Promise<void>;
  insert: (snippet: Snippet) => void; execute: (snippet: Snippet) => void; active: boolean;
}) {
  const [query, setQuery] = useState('');
  const [favorite, setFavorite] = useState(false);
  const [editing, setEditing] = useState<Snippet | 'new'>();
  const [deleting, setDeleting] = useState<Snippet>();
  const [error, setError] = useState('');
  const match = snippets.filter(item => (!favorite || item.favorite) && [item.name, item.description, item.command, snippetScope(item, profiles, folders)]
    .some(field => field.toLowerCase().includes(query.toLowerCase().trim())));
  async function change(call: ReturnType<typeof window.relay.saveSnippet> | ReturnType<typeof window.relay.deleteSnippet>) {
    setError('');
    try {
      const result = await call;
      if (!result.ok) throw new Error(result.error.message);
      await refresh();
    } catch (reason) { setError(message(reason)); throw reason; }
  }

  return <>
    <Modal title="Command snippets" onClose={close} wide>
      <div className="snippet-controls">
        <label className="palette-search"><Search size={16} /><input autoFocus aria-label="Search snippets"
          placeholder="Search snippets" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <IconButton label="Show favorite snippets" aria-pressed={favorite} onClick={() => setFavorite(!favorite)}><Star size={16} fill={favorite ? 'currentColor' : 'none'} /></IconButton>
        <button type="button" className="button primary-button" onClick={() => setEditing('new')}><Plus size={15} /> New snippet</button>
      </div>
      <div className="snippet-list modal-body">
        {!match.length && <p className="muted">{snippets.length ? 'No matching snippets' : 'No snippets yet'}</p>}
        {match.map(item => <article key={item.id} className="snippet-row">
          <div className="snippet-meta"><strong>{item.name}</strong><small>{snippetScope(item, profiles, folders)}</small></div>
          {item.description && <p>{item.description}</p>}
          <pre>{item.command}</pre>
          <div className="snippet-actions">
            <button type="button" className="button" disabled={!active} onClick={() => { close(); insert(item); }}><FileCode size={14} /> Insert</button>
            <button type="button" className="button" disabled={!active} onClick={() => { close(); execute(item); }}><Play size={14} /> Execute</button>
            <span />
            <IconButton label={'Favorite ' + item.name} aria-pressed={item.favorite}
              onClick={() => void change(window.relay.saveSnippet({ ...item, favorite: !item.favorite })).catch(() => undefined)}>
              <Star size={15} fill={item.favorite ? 'currentColor' : 'none'} />
            </IconButton>
            <IconButton label={'Edit ' + item.name} onClick={() => setEditing(item)}><Pencil size={15} /></IconButton>
            <IconButton label={'Duplicate ' + item.name} onClick={() => void change(window.relay.saveSnippet({
              ...item, id: crypto.randomUUID(), name: item.name.slice(0, 113) + ' (copy)',
            })).catch(() => undefined)}><Copy size={15} /></IconButton>
            <IconButton label={'Delete ' + item.name} onClick={() => setDeleting(item)}><Trash2 size={15} /></IconButton>
          </div>
        </article>)}
        {error && <p className="form-feedback danger-text" role="alert">{error}</p>}
      </div>
    </Modal>
    {editing && <SnippetEditor item={editing === 'new' ? undefined : editing} profiles={profiles} folders={folders}
      close={() => setEditing(undefined)} save={async item => { await change(window.relay.saveSnippet(item)); setEditing(undefined); }} />}
    {deleting && <Confirm title="Delete snippet?" text={'Remove ' + deleting.name + ' from Relay?'} label="Delete snippet" danger
      onClose={() => setDeleting(undefined)}
      onConfirm={() => { void change(window.relay.deleteSnippet(deleting.id)).catch(() => undefined); setDeleting(undefined); }} />}
  </>;
}

function SnippetEditor({ item, profiles, folders, close, save }: {
  item?: Snippet; profiles: Profile[]; folders: Folder[]; close: () => void; save: (item: Snippet) => Promise<void>;
}) {
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const [kind, id] = String(data.get('scope')).split(':');
    const scope: Snippet['scope'] = (kind === 'folder' || kind === 'server') && id ? { kind, id } : { kind: 'global' };
    setWaiting(true);
    setError('');
    try {
      await save({ id: item?.id ?? crypto.randomUUID(), name: String(data.get('name')), scope,
        description: String(data.get('description')), command: String(data.get('command')), favorite: !!item?.favorite });
    } catch (reason) { setError(message(reason)); } finally { setWaiting(false); }
  }
  return <Modal title={item ? 'Edit snippet' : 'New snippet'} onClose={close}>
    <form className="modal-form" onSubmit={submit}>
      <div className="modal-body form-body">
        <label>Name<input name="name" autoFocus defaultValue={item?.name} maxLength={120} required /></label>
        <label>Scope<select name="scope" aria-label="Scope" defaultValue={item && item.scope.kind !== 'global' ? item.scope.kind + ':' + item.scope.id : 'global'}>
          <option value="global">Global</option>
          <optgroup label="Saved servers">{profiles.map(profile => <option key={profile.id} value={'server:' + profile.id}>{profile.name}</option>)}</optgroup>
          <optgroup label="Folders">{folders.map(folder => <option key={folder.id} value={'folder:' + folder.id}>{folderPath(folder, folders)}</option>)}</optgroup>
        </select></label>
        <label>Description<input name="description" defaultValue={item?.description} maxLength={4000} /></label>
        <label>Commands<textarea className="snippet-input" name="command" rows={6} defaultValue={item?.command}
          spellCheck={false} required maxLength={32768} /></label>
        {error && <p className="form-feedback danger-text" role="alert">{error}</p>}
      </div>
      <footer className="modal-footer"><button type="button" className="button" onClick={close}>Cancel</button>
        <button type="submit" className="button primary-button" disabled={waiting}>Save snippet</button></footer>
    </form>
  </Modal>;
}
