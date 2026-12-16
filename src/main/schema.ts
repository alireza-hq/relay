import { isIP } from 'node:net';
import { z } from 'zod';
import { deviceTypes, folderColors, shortcutActions, type WorkspaceNode } from '../shared/contracts';
import { compileHighlightRule, highlightBuiltIns, highlightContexts, maxHighlightProfiles, maxHighlightRules } from '../shared/highlighting';
import { shortcutConflicts, validShortcut } from '../shared/shortcuts';
import { defaultShortcuts } from '../shared/defaults';

const text = (length: number) => z.string().max(length).refine(value => !value.includes('\0'));
const line = (length: number) => text(length).refine(value => !/[\r\n]/.test(value));
const integer = (min: number, max: number) => z.number().int().min(min).max(max);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
export const id = z.uuid();
export const port = integer(1, 65535);
export const cols = integer(2, 1000);
export const rows = integer(1, 500);
export const secret = line(1023).refine(value => Buffer.byteLength(value, 'utf8') <= 1023,
  'OpenSSH credentials must fit within 1023 UTF-8 bytes.');
export const host = z.string().trim().toLowerCase().max(253).refine(value =>
  isIP(value) > 0 || /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/i.test(value),
  'Enter a hostname or an IP address (without brackets).');
const position = integer(0, 1_000_000_000).optional();
const highlightId = z.union([z.enum(highlightBuiltIns), id]);
const highlightSelection = z.union([highlightId, z.literal('off')]);
const highlightRule = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{1,48}$/i), pattern: z.string().min(1).max(192).refine(value => !/[\x00-\x1f\x7f]/.test(value)),
  mode: z.enum(['literal', 'regex']), enabled: z.boolean(), wholeWord: z.boolean(), caseSensitive: z.boolean(),
  foreground: color, background: color.optional(), bold: z.boolean(), context: z.enum(highlightContexts).optional(),
}).superRefine((rule, context) => {
  try { compileHighlightRule(rule); } catch (error) {
    context.addIssue({ code: 'custom', path: ['pattern'], message: error instanceof Error ? error.message : 'Invalid pattern.' });
  }
});
const highlightProfile = z.strictObject({
  id: highlightId, name: z.string().trim().min(1).max(100), enabled: z.boolean(), preserveAnsi: z.boolean(),
  rules: z.array(highlightRule).max(maxHighlightRules).refine(rules => new Set(rules.map(rule => rule.id)).size === rules.length),
});
export const highlightConfig = z.strictObject({
  global: highlightSelection,
  devices: z.partialRecord(z.enum(deviceTypes), z.union([highlightSelection, z.literal('global')])),
  profiles: z.array(highlightProfile).max(maxHighlightProfiles),
}).refine(value => {
  const ids = new Set(value.profiles.map(profile => profile.id));
  return value.profiles.length === ids.size && highlightBuiltIns.every(id => ids.has(id))
    && (value.global === 'off' || ids.has(value.global))
    && Object.values(value.devices).every(id => id === 'off' || id === 'global' || ids.has(id));
}, { message: 'Highlighting profile references or IDs are invalid.' });
export const folder = z.strictObject({
  id, name: z.string().trim().min(1).max(100), parentId: id.nullable(), color: z.enum(folderColors).optional(),
  position, highlight: highlightSelection.optional(),
});
export const treeItem = z.strictObject({ id, kind: z.enum(['profile', 'folder']) });
export const treeDrop = z.strictObject({ parentId: id.nullable(), anchor: treeItem.optional(), side: z.enum(['before', 'after']).optional() })
  .refine(value => Boolean(value.anchor) === Boolean(value.side));
export const serial = z.strictObject({
  path: z.string().trim().toUpperCase().regex(/^COM[1-9]\d{0,3}$/), baudRate: integer(50, 4000000),
  dataBits: z.literal([5, 6, 7, 8]), parity: z.enum(['none', 'even', 'odd', 'mark', 'space']),
  stopBits: z.literal([1, 1.5, 2]), flowControl: z.enum(['none', 'hardware', 'software']),
}).refine(value => value.stopBits === 1 || (value.dataBits === 5 ? value.stopBits === 1.5 : value.stopBits === 2),
  { path: ['stopBits'], message: 'Windows supports 1.5 stop bits with 5 data bits, or 2 stop bits with 6–8 data bits.' });
const target = z.strictObject({
  compatibility: z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('config') }), z.strictObject({ mode: z.literal('modern') }), z.strictObject({ mode: z.literal('cisco') }),
    z.strictObject({ mode: z.literal('custom'), kex: algorithmList().optional(), hostKey: algorithmList().optional(), mac: algorithmList().optional() }),
  ]).optional(),
  deviceType: z.enum(deviceTypes).optional(), startupMode: z.enum(['none', 'posix']).optional(),
  name: line(120).transform(value => value.trim()), host, port,
  username: z.string().trim().max(128).regex(/^[^\s\x00-\x1f\x7f@%]*$/, 'Enter a valid SSH username.'),
  auth: z.enum(['agent', 'password', 'key', 'keyboard']), keyPath: line(2048),
  initialDirectory: line(4096), initialCommand: text(8192),
  timeout: integer(1, 120).nullable(), keepalive: integer(0, 3600).nullable(), keepaliveCount: integer(1, 20).nullable(),
});
function algorithmList() {
  return z.string().trim().max(1024).regex(/^[+^-]?[a-z\d][a-z\d@._*?+-]*(?:,[a-z\d][a-z\d@._*?+-]*)*$/i,
    'Enter an OpenSSH algorithm list with commas and an optional +, - or ^ prefix.');
}
function checkKeyPath(value: { auth: string; keyPath: string }, context: z.RefinementCtx) {
  if (value.auth === 'key' && (!/^(?:[a-z]:[\\/]|\\\\[a-z0-9][a-z0-9._-]*\\[^\\/]+)/i.test(value.keyPath)
    || /[\x00-\x1f"<>|*?]/.test(value.keyPath) || value.keyPath.slice(2).includes(':'))) {
    context.addIssue({ code: 'custom', path: ['keyPath'], message: 'Choose an absolute Windows private-key path.' });
  }
}
export const profile = target.extend({
  id, folderId: id.nullable(), favorite: z.boolean(), notes: text(16000), secret: secret.optional(), position, serial: serial.optional(),
  highlight: highlightSelection.optional(),
}).superRefine((value, context) => {
  checkKeyPath(value, context);
  if (value.serial && (value.auth !== 'agent' || value.secret)) context.addIssue({ code: 'custom', message: 'Serial profiles do not use SSH credentials.' });
});
export const scheme = z.strictObject({
  name: line(160), background: color, foreground: color, cursor: color, selection: color, colors: z.array(color).length(16),
});
export const appearance = z.strictObject({
  fontFamily: line(160).refine(value => value.trim().length > 0), fontSize: z.number().finite().min(8).max(40),
  fontWeight: integer(100, 900), lineHeight: z.number().min(1).max(1.6), letterSpacing: z.number().min(-1).max(4),
  scheme, cursor: z.enum(['block', 'bar', 'underline']), cursorBlink: z.boolean(), opacity: integer(35, 100),
});
export const settings = appearance.extend({
  connectionSort: z.enum(['manual', 'alphabetical']).optional(),
  confirmMultiline: z.boolean(),
  shortcuts: z.preprocess(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || 'clearTerminal' in value) return value;
    const binding = defaultShortcuts.clearTerminal;
    return { ...value, clearTerminal: Object.values(value).includes(binding) ? '' : binding };
  }, z.record(z.enum(shortcutActions), z.string().max(30).refine(validShortcut)))
    .refine(bindings => !shortcutConflicts(bindings).length, 'Shortcut bindings must be unique.'),
  defaultShell: line(160),
  scrollback: integer(0, 100000), copyOnSelect: z.boolean(), rightClick: z.enum(['menu', 'paste']),
  confirmClose: z.boolean(), sidebarWidth: integer(204, 440), sidebarCollapsed: z.boolean(),
  timeout: integer(1, 120), keepalive: integer(0, 3600), keepaliveCount: integer(1, 20), reconnect: integer(0, 5),
});
export const start = z.strictObject({
  id, cols, rows, test: z.boolean(), credentialProfileId: id.optional(), restoring: z.boolean().optional(),
  request: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('local'), shellId: line(160) }),
    z.strictObject({ kind: z.literal('saved'), profileId: id }),
    z.strictObject({ kind: z.literal('quick'), target: target.superRefine(checkKeyPath), secret: secret.optional() }),
  ]),
});

export const snippet = z.strictObject({
  id, name: z.string().trim().min(1).max(120), description: text(4000), favorite: z.boolean(),
  command: z.string().min(1).max(32768).refine(value => !!value.trim() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(value),
    'Snippet commands must contain text and may use tabs and line breaks.'),
  scope: z.union([z.strictObject({ kind: z.literal('global') }), z.strictObject({ kind: z.enum(['server', 'folder']), id })]),
});
export const terminalProfile = z.strictObject({ id, name: z.string().trim().min(1).max(100), appearance });
export const bounds = z.strictObject({ x: integer(-100000, 100000), y: integer(-100000, 100000),
  width: integer(760, 16000), height: integer(480, 16000), maximized: z.boolean() });
export const sections = z.strictObject({
  connections: z.boolean(), folders: z.boolean(), favorites: z.boolean(), snippets: z.boolean(), settings: z.boolean(),
  terminalProfiles: z.boolean(), workspace: z.boolean(), credentials: z.boolean(), highlighting: z.boolean().optional(),
});
export const backupPassword = z.string().min(12).max(1024);

const request = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('local'), shellId: line(160) }),
  z.strictObject({ kind: z.literal('saved'), profileId: id }),
  z.strictObject({ kind: z.literal('empty') }),
]);
function workspaceNode(depth: number): z.ZodType<WorkspaceNode> {
  const pane = z.strictObject({ kind: z.literal('pane'), id, title: line(120), request });
  if (!depth) return pane;
  const child = z.lazy(() => workspaceNode(depth - 1));
  return z.discriminatedUnion('kind', [pane, z.strictObject({
    kind: z.literal('split'), id, axis: z.enum(['horizontal', 'vertical']), ratio: z.number().min(0.1).max(0.9),
    first: child, second: child,
  })]);
}
export const workspace = z.strictObject({
  activeTab: z.union([id, z.literal('')]),
  tabs: z.array(z.strictObject({ id, title: line(120), activePane: id, maximized: id.optional(), root: workspaceNode(31) })).max(32),
}).refine(record => {
  const ids = new Set<string>();
  const tabIds = new Set(record.tabs.map(tab => tab.id));
  let paneCount = 0;
  for (const tab of record.tabs) {
    if (ids.has(tab.id)) return false;
    ids.add(tab.id);
    const stack = [tab.root];
    const panes = new Set<string>();
    while (stack.length) {
      const node = stack.pop()!;
      if (ids.has(node.id)) return false;
      ids.add(node.id);
      if (node.kind === 'split') stack.push(node.first, node.second);
      else { panes.add(node.id); paneCount++; }
    }
    if (!panes.has(tab.activePane) || tab.maximized && !panes.has(tab.maximized)) return false;
  }
  return paneCount <= 32 && (record.tabs.length ? tabIds.has(record.activeTab) : record.activeTab === '');
}, 'The workspace contains duplicate IDs or an invalid pane layout.');
