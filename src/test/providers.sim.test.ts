import { createRequire } from 'node:module';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createMemberPassPrivateState, randomSecret } from '../../contract/witnesses.js';
import { getConfig } from '../config.js';
import { buildProviders } from '../providers.js';

// The database lets one program in at a time. Two test files that ran side by side shared one, and sometimes one of them got locked out.
const store = createRequire(createRequire(import.meta.url).resolve('@midnightntwrk/midnight-js-level-private-state-provider'));
const { ClassicLevel } = store('classic-level') as { ClassicLevel: new (at: string) => { open(): Promise<void>; close(): Promise<void> } };
const somebodyElse = new ClassicLevel('midnight-level-db');
beforeAll(() => somebodyElse.open());
afterAll(() => somebodyElse.close());

it('another program that has the shared database open does not lock us out', async () => {
  const wallet = { getCoinPublicKey: () => '00'.repeat(32) } as unknown as Parameters<typeof buildProviders>[0];
  const mine = buildProviders(wallet, '.', getConfig()).privateStateProvider.forContract('11'.repeat(32) as never);
  const inviteCode = randomSecret();
  await mine.set('me', createMemberPassPrivateState({ inviteCode }));
  expect((await mine.get('me') as { inviteCode: Uint8Array }).inviteCode).toEqual(inviteCode);
});
