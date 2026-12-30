// The chain takes a call that expires within an hour, counted from its own clock. The phone that made the call has another one.
import { Intent, LedgerState, Transaction, WellFormedStrictness } from '@midnightntwrk/ledger-v9';
import { expect, it } from 'vitest';
import { TTL_SECONDS } from '../../contract/roomy.js';
import { getConfig } from '../config.js';
import { buildProviders } from '../providers.js';

const lenient = Object.assign(new WellFormedStrictness(), { enforceBalancing: false, verifyNativeProofs: false, verifyContractProofs: false, enforceLimits: false, verifySignatures: false });
const chainTime = new Date(1_800_000_000_000);
const from = (secondsFast: number) => () => {
  const made = Intent.new(new Date(chainTime.getTime() + (secondsFast + TTL_SECONDS) * 1000));
  Transaction.fromPartsRandomized('undeployed', undefined, undefined, made).wellFormed(LedgerState.blank('undeployed'), lenient, chainTime);
};

it('a phone whose clock is ten minutes fast or slow still gets in', () => {
  expect(from(600)).not.toThrow();
  expect(from(-600)).not.toThrow();
  expect(from(3600)).toThrow('TTL'); // so the chain really does look
});

it('everything we send uses it', () => {
  const wallet = { getCoinPublicKey: () => '00'.repeat(32) } as unknown as Parameters<typeof buildProviders>[0];
  expect((buildProviders(wallet, '.', getConfig()) as unknown as { config: { ttlSeconds: number } }).config.ttlSeconds).toBe(TTL_SECONDS);
});
