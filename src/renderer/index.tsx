import { createRoot } from 'react-dom/client';
import type { RelayApi } from '../shared/contracts';
import { App } from './App';
import '@xterm/xterm/css/xterm.css';
import './style.css';

declare global {
  interface Window { relay: RelayApi }
}
const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');
const application = createRoot(root);
// Load the symbol fallback before xterm measures its glyph widths.
void document.fonts.load('14px "Relay Nerd Symbols"', '\ue0b0').catch(() => undefined)
  .then(() => application.render(<App />));
