import { Cable, CircleEllipsis, Network, Router, Server, Shield } from 'lucide-react';
import type { FolderColor, Profile } from '../shared/contracts';

const icons = { server: Server, switch: Network, router: Router, firewall: Shield, other: CircleEllipsis };
export const connectionIcon = (profile: Profile) => profile.serial ? Cable : icons[profile.deviceType ?? 'server'];
export const connectionDetail = (profile: Profile) => profile.serial
  ? profile.serial.path + ' · ' + profile.serial.baudRate + ' baud' : (profile.username ? profile.username + '@' : '') + profile.host;

export const folderPalette: Record<FolderColor, string | undefined> = {
  default: undefined, blue: '#7aa2f7', green: '#9ece6a', yellow: '#e0af68', orange: '#ff9e64',
  red: '#f7768e', purple: '#bb9af7', cyan: '#7dcfff', gray: '#8e96b4',
};
export const optionLabel = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
