// What `npm run deploy` puts on the chain. The first run on a network makes the
// organiser's secret and keeps it in .secrets/ (git ignores that folder).
// Back that file up: whoever has it is the organiser, and nobody can replace it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deployable, type Deployable } from '../src/deployments.js';
import { CompiledMemberPassContract, pureCircuits, type Contract, zkConfigPath } from './index.js';
import { createMemberPassPrivateState, randomSecret } from './witnesses.js';

export function organiserSecretFor(network: string, dir = fileURLToPath(new URL('../.secrets/', import.meta.url))): Uint8Array {
  if (!/^[a-z]+$/.test(network)) throw new Error(`Unknown network ${network}`);
  const file = `${dir}organiser-${network}.txt`;
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, Buffer.from(randomSecret()).toString('hex'), { mode: 0o600, flag: 'wx' });
  }
  const text = readFileSync(file, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/.test(text)) throw new Error(`${file} is damaged, restore it from your backup`);
  return Uint8Array.from(Buffer.from(text, 'hex'));
}

export const deployables: Record<string, Deployable<any>> = {
  'member-pass': deployable<Contract>({
    compiledContract: CompiledMemberPassContract,
    zkConfigPath,
    privateStateId: 'MemberPassState',
    initialPrivateState: createMemberPassPrivateState(),
    args: () => [pureCircuits.organiserKey(organiserSecretFor(process.env['MIDNIGHT_NETWORK'] ?? 'local'))],
  }),
};
