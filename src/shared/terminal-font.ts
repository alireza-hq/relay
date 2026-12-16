export const terminalSymbolFont = 'Relay Nerd Symbols';

export function terminalFontStack(setting: string) {
  const faces = setting.split(',').map(face => face.trim()).filter(Boolean);
  const fallback = ['Cascadia Mono NF', 'Cascadia Code NF', terminalSymbolFont, 'Cascadia Mono', 'Consolas'];
  return [...new Set([...faces, ...fallback])].map(face => JSON.stringify(face)).join(', ') + ', monospace';
}
