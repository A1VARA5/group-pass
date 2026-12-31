// The chain takes a call that expires within an hour, counted from its own clock. The phone that made the call has another one.
import { readFileSync } from 'node:fs';
import { Intent, LedgerState, Transaction, WellFormedStrictness } from '@midnightntwrk/ledger-v9';
import { expect, it } from 'vitest';
import { expiry, TTL_SECONDS } from '../../contract/roomy.js';
import { getConfig } from '../config.js';
import { buildProviders } from '../providers.js';

const lenient = Object.assign(new WellFormedStrictness(), { enforceBalancing: false, verifyNativeProofs: false, verifyContractProofs: false, enforceLimits: false, verifySignatures: false });
const chainTime = new Date(1_800_000_000_000);
const from = (secondsFast: number) => () => {
  const made = Intent.new(expiry(chainTime.getTime() + secondsFast * 1000));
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

it('the end of a call is always a full ten minutes, never sooner than twenty minutes and never past what the chain takes', () => {
  for (let i = 0; i < 2_000; i++) { const now = 1_798_000_000_000 + i * 977_123, end = expiry(now).getTime(); expect(end % 600_000).toBe(0); expect(end - now).toBeGreaterThanOrEqual(1_200_000); expect(end - now).toBeLessThanOrEqual(1_800_000); }
});

it('is worked out where it is written down. Any sooner and the time in between shows', () => {
  for (const file of ['contract/roomy.ts', 'src/change-keys.ts']) { const code = readFileSync(file, 'utf8'); expect(code, file).toContain('Intent.new(expiry(Date.now()))'); expect(code, file).not.toMatch(/Intent\.new\(new Date/); }
});
