// The three keys that can change the rules, without a chain. The real chain counts them in member-pass.test.ts.
import { sampleSigningKey, signatureVerifyingKey, verifySignature } from '@midnightntwrk/midnight-js-protocol/v9';
import { describe, expect, it } from 'vitest';
import { sign, swapHolder, type Change } from '../change-keys.js';

const keys = Array.from({ length: 4 }, () => sampleSigningKey());
const holders = keys.map(signatureVerifyingKey), rules = { committee: holders.slice(0, 3), threshold: 2, counter: 5n };
const address = '11'.repeat(32), fresh = holders[3]!.value;

describe('the keys that can change the rules', () => {
  it('two holders sign the same change, also after it was sent around as text', () => {
    const asked = sign(swapHolder(address, rules, holders[2]!.value, fresh), rules, keys[0]!);
    const agreed = sign(JSON.parse(JSON.stringify(asked)) as Change, rules, keys[1]!);
    expect(agreed.signed.map(([seat]) => seat)).toEqual([0, 1]);
    expect(agreed.holders.map((h) => h.value)).toEqual([holders[0]!.value, holders[1]!.value, fresh]);
  });
  it('a signature is worth nothing for another change', () => {
    const [, one] = sign(swapHolder(address, rules, holders[2]!.value, fresh), rules, keys[0]!).signed[0]!;
    const [, two] = sign(swapHolder(address, rules, holders[1]!.value, fresh), rules, keys[0]!).signed[0]!;
    const [, elsewhere] = sign(swapHolder('22'.repeat(32), rules, holders[2]!.value, fresh), rules, keys[0]!).signed[0]!;
    expect(new Set([one.value, two.value, elsewhere.value]).size).toBe(3);
    expect(verifySignature(holders[0]!, new Uint8Array(32), one)).toBe(false);
  });
  it('refuses a stranger, the same holder twice, and an old change', () => {
    const asked = sign(swapHolder(address, rules, holders[2]!.value, fresh), rules, keys[0]!);
    expect(() => sign(asked, rules, keys[3]!)).toThrow('not one of the three');
    expect(() => sign(asked, rules, keys[0]!)).toThrow('You already signed');
    expect(() => sign(asked, { ...rules, counter: 6n }, keys[1]!)).toThrow('Start again');
  });
  it('there are always three different holders', () => {
    expect(() => swapHolder(address, rules, holders[2]!.value, holders[0]!.value)).toThrow('three different');
    expect(() => swapHolder(address, rules, fresh, holders[0]!.value)).toThrow('does not hold a key');
  });
});
