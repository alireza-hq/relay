import type { Target } from '../shared/contracts';
import { RelayError } from './errors';
import { runFile } from './platform';
import { host } from './schema';

const algorithmNames = ['KexAlgorithms', 'HostKeyAlgorithms', 'MACs', 'Ciphers'] as const;
const cisco = ['+diffie-hellman-group14-sha1', '+ssh-rsa', '+hmac-sha1'];

export function algorithmOverrides(compatibility: Target['compatibility']) {
  const values = compatibility?.mode === 'cisco' ? cisco : compatibility?.mode === 'custom'
    ? [compatibility.kex, compatibility.hostKey, compatibility.mac] : [];
  return values.flatMap((value, index) => value ? ['-o', algorithmNames[index] + '=' + value] : []);
}

export function readEffectiveConfig(text: string) {
  const values = new Map<string, string>();
  for (const match of text.matchAll(/^([a-z]+) (.+)\r?$/gm)) {
    if (match[1] && match[2]) values.set(match[1], match[2].trim());
  }
  return values;
}

export class SshConfig {
  private defaults?: Promise<Map<string, string>>;
  constructor(private readonly file: string, private readonly fixtureConfig?: string) {}

  private async evaluate(args: string[], signal: AbortSignal) {
    const result = await runFile(this.file, ['-G', ...args], { windowsHide: true, signal, timeout: 5000, maxBuffer: 128 * 1024 });
    return readEffectiveConfig(result.stdout);
  }

  async resolve(target: Target, signal: AbortSignal) {
    try {
      // ssh -G can evaluate trusted local Match exec rules. Only substitute a shell-safe explicit username there.
      const usernameArgs = /^[\p{L}\p{N}_.-]+$/u.test(target.username) ? ['-l', target.username] : [];
      const endpoint = ['-p', String(target.port), ...usernameArgs, '--', target.host];
      this.defaults ??= this.evaluate(['-F', 'none', '--', 'localhost'], AbortSignal.timeout(6000)).catch(error => {
        this.defaults = undefined;
        throw error;
      });
      const forUser = this.fixtureConfig ? ['-F', this.fixtureConfig] : [];
      const overrides = algorithmOverrides(target.compatibility);
      const [configured, defaults] = await Promise.all([this.evaluate([...forUser, ...overrides, ...endpoint], signal), this.defaults]);
      if (['proxycommand', 'proxyjump'].some(option => configured.has(option) && configured.get(option) !== 'none')) {
        throw new RelayError('ssh_config', 'This OpenSSH host uses ProxyJump or ProxyCommand. Relay supports direct SSH connections.');
      }
      const destination = host.safeParse(configured.get('hostname'));
      const username = target.username || configured.get('user');
      if (!destination.success || !username || /[\s\x00-\x1f\x7f@%]/.test(username)) {
        throw new RelayError('ssh_config', 'OpenSSH returned an invalid hostname or username for this connection.');
      }
      const algorithms = target.compatibility?.mode === 'modern' ? [] : algorithmNames.flatMap(name => {
        const key = name.toLowerCase();
        const value = configured.get(key);
        if (!value || value === defaults.get(key)) return [];
        if (!/^[a-z\d@._+-]+(?:,[a-z\d@._+-]+)*$/i.test(value)) {
          throw new RelayError('ssh_config', 'OpenSSH returned an invalid ' + name + ' list.');
        }
        return ['  ' + name + ' ' + value];
      });
      return { target: { ...target, host: destination.data, username }, algorithms };
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof RelayError) throw error;
      throw new RelayError('ssh_config', 'OpenSSH could not evaluate this host’s configuration. Check your SSH config and the connection’s algorithm lists.');
    }
  }
}
