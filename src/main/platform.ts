import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { parse, type ParseError } from 'jsonc-parser';
import { z } from 'zod';
import type { ImportCandidate, Shell } from '../shared/contracts';
import { schemes, tokyoNight } from '../shared/defaults';
import { RelayError } from './errors';
import { scheme } from './schema';

export const runFile = promisify(execFile);
const windows = process.env.SystemRoot ?? 'C:\\Windows';
const system = join(windows, 'System32');
export const openssh = join(system, 'OpenSSH');
export const home = process.env.USERPROFILE ?? windows;

export type DetectedShell = Shell & { file: string; args: string[] };

export async function detectShells(): Promise<DetectedShell[]> {
  const wslShells = detectWsl();
  const shells: DetectedShell[] = [];
  const pwshCandidates = [
    join(process.env.ProgramW6432 ?? process.env.ProgramFiles ?? 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe'),
    ...(process.env.PATH ?? '').split(delimiter).filter(Boolean).map(part => join(part.replace(/^"|"$/g, ''), 'pwsh.exe')),
  ];
  let pwsh = pwshCandidates.find(file => existsSync(file) && !file.toLowerCase().includes('\\windowsapps\\'));
  if (!pwsh) {
    // Node's filesystem checks can fail on the Store's app-execution alias reparse points.
    try {
      const { stdout } = await runFile(join(system, 'where.exe'), ['pwsh.exe'], { timeout: 3000, windowsHide: true });
      const localApps = join(process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Microsoft', 'WindowsApps').toLowerCase();
      pwsh = stdout.split(/\r?\n/).map(line => line.trim()).find(file =>
        file.toLowerCase().startsWith(localApps + '\\') && file.toLowerCase().endsWith('\\pwsh.exe'));
    } catch { /* PowerShell 7 is optional. */ }
  }
  if (pwsh) shells.push({ id: 'pwsh', label: 'PowerShell 7', kind: 'pwsh', file: pwsh, args: ['-NoLogo'] });
  const powershell = join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (existsSync(powershell)) shells.push({ id: 'powershell', label: 'Windows PowerShell', kind: 'powershell', file: powershell, args: ['-NoLogo'] });
  const cmd = join(system, 'cmd.exe');
  if (existsSync(cmd)) shells.push({ id: 'cmd', label: 'Command Prompt', kind: 'cmd', file: cmd, args: [] });
  return [...shells, ...await wslShells];
}

async function detectWsl(): Promise<DetectedShell[]> {
  const shells: DetectedShell[] = [];
  const wsl = join(system, 'wsl.exe');
  if (existsSync(wsl)) {
    try {
      const { stdout } = await runFile(wsl, ['--list', '--quiet'], { encoding: 'buffer', timeout: 5000, windowsHide: true });
      const decoded = stdout.includes(0) ? stdout.toString('utf16le') : stdout.toString('utf8');
      for (const distro of decoded.replace(/^\uFEFF/, '').split(/\r?\n/).map(line => line.trim())) {
        if (!distro || distro.length > 120 || /[\x00-\x1f]/.test(distro)) continue;
        shells.push({ id: 'wsl:' + distro, label: distro, kind: 'wsl', file: wsl, args: ['--distribution', distro, '--cd', '~'] });
      }
    } catch { /* WSL may be disabled or have no distributions. */ }
  }
  return shells;
}

const record = z.record(z.string(), z.unknown());
const palette = ['black', 'red', 'green', 'yellow', 'blue', 'purple', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightPurple', 'brightCyan', 'brightWhite'];
const getObject = (value: unknown) => record.safeParse(value).data ?? {};
const getArray = (value: unknown) => Array.isArray(value) ? value.map(getObject) : [];
const hex = (value: unknown, fallback: string) => typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value) ? value : fallback;

export function parseTerminalProfiles(source: string, label: string): ImportCandidate[] {
  const errors: ParseError[] = [];
  const document = getObject(parse(source.replace(/^\uFEFF/, ''), errors, { allowTrailingComma: true }));
  if (errors.length) throw new RelayError('import_invalid', 'Windows Terminal settings could not be parsed.');
  const profiles = getObject(document.profiles);
  const base = getObject(profiles.defaults);
  const entries = getArray(profiles.list ?? document.profiles).filter(entry => entry.hidden !== true);
  const selected = entries.find(entry => entry.guid === document.defaultProfile);
  const ordered = selected ? [selected, ...entries.filter(entry => entry !== selected)] : entries;
  const candidates = ordered.length ? ordered : [base];
  return candidates.map((entry, index) => {
    const merged = { ...base, ...entry };
    const font = { ...getObject(base.font), ...getObject(entry.font) };
    const settings: ImportCandidate['settings'] = {};
    const family = font.face ?? merged.fontFace;
    const size = font.size ?? merged.fontSize;
    const weights: Record<string, number> = {
      thin: 100, extralight: 200, light: 300, semilight: 350, normal: 400, medium: 500,
      semibold: 600, bold: 700, extrabold: 800, black: 900,
    };
    const weight = typeof font.weight === 'string' ? weights[font.weight.replace(/[- ]/g, '').toLowerCase()] : font.weight;
    if (typeof family === 'string' && family.trim().length && family.length <= 160 && !/[\r\n\0]/.test(family)) settings.fontFamily = family;
    if (typeof size === 'number') settings.fontSize = Math.round(Math.max(8, Math.min(40, size * 4 / 3)) * 10) / 10;
    if (typeof weight === 'number' && Number.isFinite(weight)) settings.fontWeight = Math.round(Math.max(100, Math.min(900, weight)));
    const cursor = { bar: 'bar', vintage: 'block', underscore: 'underline', filledBox: 'block', emptyBox: 'block', doubleUnderscore: 'underline' } as const;
    if (typeof merged.cursorShape === 'string') settings.cursor = cursor[merged.cursorShape as keyof typeof cursor];
    const opacity = merged.opacity ?? (typeof merged.acrylicOpacity === 'number' ? merged.acrylicOpacity * 100 : undefined);
    if (typeof opacity === 'number') settings.opacity = Math.round(Math.max(35, Math.min(100, opacity)));
    const configured = merged.colorScheme;
    const name = typeof configured === 'string' ? configured : getObject(configured).dark;
    const custom = getArray(document.schemes).find(candidate => candidate.name === name);
    const builtIn = schemes.find(candidate => candidate.name === (name ?? 'Campbell'));
    const fallback = builtIn ?? schemes[2] ?? tokyoNight;
    const candidate = scheme.safeParse({
      name: typeof name === 'string' && name.length <= 160 ? name : fallback.name,
      background: hex(merged.background, hex(custom?.background, fallback.background)),
      foreground: hex(merged.foreground, hex(custom?.foreground, fallback.foreground)),
      cursor: hex(merged.cursorColor, hex(custom?.cursorColor, fallback.cursor)),
      selection: hex(merged.selectionBackground, hex(custom?.selectionBackground, fallback.selection)),
      colors: palette.map((field, colorIndex) => hex(custom?.[field], fallback.colors[colorIndex] ?? '#000000')),
    });
    if (candidate.success && (custom || builtIn || merged.background || merged.foreground)) settings.scheme = candidate.data;
    const display = typeof entry.name === 'string' ? entry.name : 'Default profile';
    return { id: label + ':' + index, name: display + ' · ' + label, settings };
  });
}

export async function inspectTerminal() {
  const local = process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local');
  const locations = [
    ['Windows Terminal', join(local, 'Packages', 'Microsoft.WindowsTerminal_8wekyb3d8bbwe', 'LocalState', 'settings.json')],
    ['Windows Terminal Preview', join(local, 'Packages', 'Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe', 'LocalState', 'settings.json')],
    ['Windows Terminal unpackaged', join(local, 'Microsoft', 'Windows Terminal', 'settings.json')],
  ];
  const files = await Promise.all(locations.map(async ([name, path]) => {
    if (!name || !path || !existsSync(path) || statSync(path).size > 4_000_000) return [];
    return parseTerminalProfiles(await readFile(path, 'utf8'), name);
  }));
  const fontKeys = ['HKLM', 'HKCU'].map(root => root + '\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts');
  const registered = await Promise.all(fontKeys.map(async key => {
    try {
      const { stdout } = await runFile(join(system, 'reg.exe'), ['query', key], { encoding: 'buffer', timeout: 5000, windowsHide: true });
      const buffer = stdout.includes(0) ? stdout.toString('utf16le') : new TextDecoder('windows-1252').decode(stdout);
      return buffer.split(/\r?\n/).flatMap(line => {
        const match = /^\s+(.+?)\s{2,}REG_\w+\s{2,}/.exec(line);
        return match?.[1] ? match[1].replace(/\s+\((?:TrueType|OpenType|All res)\)$/i, '') : [];
      });
    } catch { return []; }
  }));
  const fonts = [...new Set(registered.flat())].sort((a, b) => a.localeCompare(b));
  if (!fonts.length) {
    const filenames = await readdir(join(windows, 'Fonts')).catch(() => []);
    fonts.push(...filenames.filter(file => /\.(ttf|otf)$/i.test(file)).map(file => file.replace(/\.[^.]+$/, '')));
  }
  return { profiles: files.flat(), fonts };
}
