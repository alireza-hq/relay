import { RE2JS } from 're2js';
import type { Folder, Profile, deviceTypes } from './contracts';

export const highlightBuiltIns = ['cisco', 'linux', 'docker'] as const;
export const highlightContexts = ['cisco-status', 'cisco-vlan', 'ipv4', 'ipv6'] as const;
export const maxHighlightRules = 32;
export const maxHighlightProfiles = 48;
export const maxHighlightText = 4096;
type Device = typeof deviceTypes[number];

export interface HighlightRule {
  id: string;
  pattern: string;
  mode: 'literal' | 'regex';
  enabled: boolean;
  wholeWord: boolean;
  caseSensitive: boolean;
  foreground: string;
  background?: string;
  bold: boolean;
  context?: typeof highlightContexts[number];
}

export interface HighlightProfile {
  id: string;
  name: string;
  enabled: boolean;
  preserveAnsi: boolean;
  rules: HighlightRule[];
}

export interface HighlightConfig {
  global: string;
  devices: Partial<Record<Device, string>>;
  profiles: HighlightProfile[];
}

const colors = { green: '#9ECE6A', red: '#F7768E', amber: '#E0AF68', blue: '#7AA2F7', purple: '#BB9AF7', cyan: '#7DCFFF' };
const rule = (id: string, pattern: string, foreground: string, context?: HighlightRule['context']): HighlightRule =>
  ({ id, pattern, foreground, context, mode: 'regex', enabled: true, wholeWord: true, caseSensitive: false, bold: false });
const octet = '(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])';
const ipv4Pattern = '(?:' + octet + '\\.){3}' + octet;
const strictIpv4 = new RegExp('^' + ipv4Pattern + '$');
const ipv4 = rule('ipv4', ipv4Pattern, colors.cyan, 'ipv4');
const ipv6 = rule('ipv6', '[a-f0-9:]*:[a-f0-9:.]*', colors.cyan, 'ipv6');
const interfaces = '(?:TwentyFiveGigE|FortyGigabitEthernet|HundredGigE|TenGigabitEthernet|GigabitEthernet|FastEthernet|Ethernet|Port-channel|Twe|Fo|Hu|Te|Gi|Fa|Eth|Et|Po)[0-9]+(?:/[0-9]+)*(?:[.:][0-9]+)?';
const statusInterfaces = '(?:' + interfaces + '|Vlan[0-9]{1,4}|(?:Loopback|Tunnel)[0-9]+)';
const vlan = 'vlan[ \\t]*[0-9]{1,4}';
const ciscoStates = 'administratively down|err-disabled|notconnect|disconnected|connected|forwarding|blocking|disabled|enabled|shutdown|warning|success|failed|error|down|up';
const interfacePrefix = new RegExp('^\\s*' + interfaces + '\\s+', 'i');
const statusTable = RE2JS.compile('\\b(' + ciscoStates +
  ')\\s+(?:[0-9]{1,4}|trunk|access|routed|unassigned|--)(?:\\s|$)', RE2JS.CASE_INSENSITIVE);
const duplex = /^(?:a-)?(?:full|half|auto|unknown|--)(?:\s|$)/i;
const ipTable = new RegExp('^\\s*' + statusInterfaces + '\\s+\\S+\\s+(?:YES|NO)\\s+\\S+\\s+', 'i');
const interfaceDetail = new RegExp('^\\s*' + statusInterfaces + '\\s+is\\s+', 'i');
const statusVlan = /^\s+([0-9]{1,4})(?=\s|$)/;
const severity = /^\s*\[?(warning|error|failed|success)\]?[: ]/i;

export function builtInHighlightProfile(id: typeof highlightBuiltIns[number]): HighlightProfile {
  const chrome = { id, enabled: true, preserveAnsi: true };
  if (id === 'linux') return { ...chrome, name: 'Linux', rules: [
    rule('success', 'success(?:ful)?|active|running|started|ok', colors.green),
    rule('failure', 'errors?|failed|failure|inactive|dead', colors.red),
    rule('warning', 'warnings?|warn', colors.amber), ipv4, ipv6,
  ] };
  if (id === 'docker') return { ...chrome, name: 'Docker', rules: [
    rule('running', 'running|healthy|up', colors.green), rule('exited', 'exited|dead|unhealthy', colors.red),
    rule('starting', 'restarting|starting', colors.amber),
  ] };
  return { ...chrome, name: 'Cisco', rules: [
    rule('administrative', 'administratively down', colors.amber, 'cisco-status'),
    rule('fail', 'err-disabled|disconnected|notconnect|down|failed|error', colors.red, 'cisco-status'),
    rule('warning', 'disabled|warning|shutdown|blocking', colors.amber, 'cisco-status'),
    rule('success', 'connected|up|enabled|success|forwarding', colors.green, 'cisco-status'),
    rule('interface', interfaces, colors.blue),
    rule('vlan', vlan + '|trunk|access', colors.purple),
    rule('vlan-column', '[0-9]{1,4}', colors.purple, 'cisco-vlan'),
    rule('mac', '(?:[0-9a-f]{4}\\.){2}[0-9a-f]{4}|(?:[0-9a-f]{2}:){5}[0-9a-f]{2}|(?:[0-9a-f]{2}-){5}[0-9a-f]{2}', colors.cyan),
    ipv4, ipv6,
  ] };
}

export const defaultHighlightConfig: HighlightConfig = {
  global: 'off', devices: {}, profiles: highlightBuiltIns.map(builtInHighlightProfile),
};

export function resolveHighlightProfile(config: HighlightConfig, profile: Profile | undefined, folders: ReadonlyMap<string, Folder>) {
  const profiles = config.profiles;
  const exists = (id: string | undefined) => id === 'off' || profiles.some(profile => profile.id === id);
  let selection = profile?.highlight;
  const seen = new Set<string>();
  let folder = profile?.folderId;
  while (!exists(selection) && folder && !seen.has(folder)) {
    seen.add(folder);
    const current = folders.get(folder);
    selection = current?.highlight;
    folder = current?.parentId;
  }
  if (!exists(selection) && profile?.deviceType) {
    const device = profile.deviceType;
    selection = config.devices[device] ?? (device === 'switch' || device === 'router' ? 'cisco' : undefined);
  }
  if (!exists(selection)) selection = config.global;
  return profiles.find(profile => profile.id === selection && profile.enabled);
}

export function compileHighlightRule(rule: HighlightRule) {
  const source = rule.mode === 'literal' ? RE2JS.quote(rule.pattern) : rule.pattern;
  const expression = RE2JS.compile(source, rule.caseSensitive ? 0 : RE2JS.CASE_INSENSITIVE);
  if (expression.programSize() > 320) throw new Error('The pattern is too complex. Use a smaller expression.');
  if (expression.matches('')) throw new Error('The pattern must match visible text.');
  return expression;
}

export function compileHighlightProfile(profile: HighlightProfile) {
  return profile.enabled ? profile.rules.flatMap(rule => {
    if (!rule.enabled || !rule.pattern) return [];
    try { return [{ rule, expression: compileHighlightRule(rule) }]; } catch { return []; }
  }) : [];
}

export interface HighlightMatch { start: number; end: number; rule: HighlightRule }
type Compiled = ReturnType<typeof compileHighlightProfile>;
const word = /[\p{L}\p{N}\p{M}_]/u;

function isIpv6(text: string) {
  if (!text.includes(':')) return false;
  if (text.includes('.')) {
    const tail = text.slice(text.lastIndexOf(':') + 1);
    if (!strictIpv4.test(tail)) return false;
    text = text.slice(0, -tail.length) + '0:0';
  }
  const halves = text.split('::');
  if (halves.length > 2) return false;
  const groups = halves.flatMap(part => part ? part.split(':') : []);
  return groups.every(group => /^[a-f0-9]{1,4}$/i.test(group))
    && (halves.length === 2 ? groups.length < 8 : groups.length === 8);
}

export function matchHighlightLine(input: string, rules: Compiled): HighlightMatch[] {
  const text = input.slice(0, maxHighlightText);
  if (!text.trim()) return [];
  const occupied = new Uint8Array(text.length);
  const matches: HighlightMatch[] = [];
  const contextual = rules.some(({ rule }) => rule.context === 'cisco-status' || rule.context === 'cisco-vlan');
  let stateStart = contextual ? ipTable.exec(text)?.[0].length ?? interfaceDetail.exec(text)?.[0].length
    ?? (severity.test(text) ? 0 : undefined) : undefined;
  let stateEnd: number | undefined;
  const prefix = contextual && stateStart === undefined ? interfacePrefix.exec(text)?.[0].length : undefined;
  if (prefix !== undefined) {
    const body = text.slice(prefix);
    const table = statusTable.matcher(body);
    while (table.find()) {
      const start = table.start(1);
      if (start > 0 && !/\s/.test(body[start - 1]!)) continue;
      const afterVlan = body.slice(table.end()).trimStart();
      // The duplex column distinguishes a real status from text such as "disabled 20" in a port name.
      // Until that column arrives, accept a terminal VLAN field or a normally aligned status.
      if (afterVlan && !duplex.test(afterVlan) && (start === 0 || !/\s{2}$/.test(body.slice(start - 2, start)))) continue;
      stateStart = prefix + start;
      stateEnd = prefix + table.end(1);
      if (duplex.test(afterVlan)) break;
    }
  }
  const vlanField = stateEnd === undefined ? undefined : statusVlan.exec(text.slice(stateEnd))?.[0];
  for (const { rule, expression } of rules) {
    if (matches.length >= 180) break;
    const context = rule.context;
    if (context === 'cisco-status' && stateStart === undefined || context === 'cisco-vlan' && !vlanField) continue;
    const matcher = expression.matcher(text);
    while (matches.length < 180 && matcher.find()) {
      const start = matcher.start();
      const end = matcher.end();
      if (start === end || occupied.subarray(start, end).some(Boolean)) continue;
      if (rule.wholeWord && (word.test(Array.from(text.slice(Math.max(0, start - 2), start)).at(-1) ?? '')
        || word.test(String.fromCodePoint(input.codePointAt(end) ?? 0)))) continue;
      if (context === 'cisco-status' && (start < stateStart! || end > (stateEnd ?? text.length))) continue;
      if (context === 'cisco-vlan' && (end !== stateEnd! + vlanField!.length || start !== end - vlanField!.trim().length)) continue;
      if (context === 'ipv4' && (/\d\.$/.test(text.slice(Math.max(0, start - 2), start)) || /^\.\d/.test(text.slice(end, end + 2)))) continue;
      if (context === 'ipv6' && (!isIpv6(text.slice(start, end)) || text[start - 1] === '.' || text[end] === '.')) continue;
      occupied.fill(1, start, end);
      matches.push({ start, end, rule });
    }
  }
  return matches.sort((a, b) => a.start - b.start);
}
