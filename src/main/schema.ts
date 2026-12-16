import { isIP } from 'node:net';
import { z } from 'zod';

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
export const folder = z.strictObject({ id, name: z.string().trim().min(1).max(100), parentId: id.nullable() });
const target = z.strictObject({
  name: line(120).transform(value => value.trim()), host, port,
  username: z.string().trim().min(1).max(128).regex(/^[^\s\x00-\x1f\x7f@%]+$/, 'Enter a valid SSH username.'),
  auth: z.enum(['agent', 'password', 'key']), keyPath: line(2048),
  initialDirectory: line(4096), initialCommand: text(8192),
  timeout: integer(1, 120).nullable(), keepalive: integer(0, 3600).nullable(), keepaliveCount: integer(1, 20).nullable(),
});
function checkKeyPath(value: { auth: string; keyPath: string }, context: z.RefinementCtx) {
  if (value.auth === 'key' && !/^(?:[a-z]:[\\/]|\\\\[^\\.])/i.test(value.keyPath)) {
    context.addIssue({ code: 'custom', path: ['keyPath'], message: 'Choose an absolute Windows private-key path.' });
  }
}
export const profile = target.extend({
  id, folderId: id.nullable(), favorite: z.boolean(), notes: text(16000), secret: secret.optional(),
}).superRefine(checkKeyPath);
export const scheme = z.strictObject({
  name: line(160), background: color, foreground: color, cursor: color, selection: color, colors: z.array(color).length(16),
});
export const settings = z.strictObject({
  defaultShell: line(160), fontFamily: line(160).refine(value => value.trim().length > 0), fontSize: z.number().finite().min(8).max(40),
  scheme, cursor: z.enum(['block', 'bar', 'underline']), cursorBlink: z.boolean(), opacity: integer(35, 100),
  scrollback: integer(0, 100000), copyOnSelect: z.boolean(), rightClick: z.enum(['menu', 'paste']),
  confirmClose: z.boolean(), sidebarWidth: integer(204, 440), sidebarCollapsed: z.boolean(),
  timeout: integer(1, 120), keepalive: integer(0, 3600), keepaliveCount: integer(1, 20), reconnect: integer(0, 5),
});
export const start = z.strictObject({
  id, cols, rows, test: z.boolean(), credentialProfileId: id.optional(),
  request: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('local'), shellId: line(160) }),
    z.strictObject({ kind: z.literal('saved'), profileId: id }),
    z.strictObject({ kind: z.literal('quick'), target: target.superRefine(checkKeyPath), secret: secret.optional() }),
  ]),
});
