// The three keys that can change the rules, without a chain. The real chain counts them in member-pass.test.ts.
import { sampleSigningKey, signatureVerifyingKey, verifySignature } from '@midnightntwrk/midnight-js-protocol/v9';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fieldsOf, mustFitOldData, mustMatchMyBuild, oneSwap, repair, sign, swapHolder, type Change, type Swap } from '../change-keys.js';

const keys = Array.from({ length: 4 }, () => sampleSigningKey());
const holders = keys.map(signatureVerifyingKey), rules = { committee: holders.slice(0, 3), threshold: 2, counter: 5n };
const rulesFile = JSON.parse(readFileSync(new URL('./rules.json', import.meta.url), 'utf8')) as Record<'join' | 'cast' | 'setEvent', string>;
const address = '11'.repeat(32), fresh = holders[3]!.value;

describe('the keys that can change the rules', () => {
  it('two holders sign the same change, also after it was sent around as text', () => {
    const asked = sign(swapHolder(address, rules, holders[2]!.value, fresh), rules, keys[0]!);
    const agreed = sign(JSON.parse(JSON.stringify(asked)) as Swap, rules, keys[1]!);
    expect(agreed.signed.map(([seat]) => seat)).toEqual([0, 1]);
    expect(agreed.holders.map((h) => h.value)).toEqual([holders[0]!.value, holders[1]!.value, fresh]);
  });
  it('a file that swaps more than one key is refused, whatever the sender says about it', () => {
    const asked = swapHolder(address, rules, holders[2]!.value, fresh), mine = Array.from({ length: 3 }, () => signatureVerifyingKey(sampleSigningKey()));
    expect(oneSwap(asked, rules)).toEqual({ leaves: holders[2]!.value, comes: fresh });
    for (const taken of [mine, [holders[0]!, mine[1]!, mine[2]!], holders.slice(0, 3)]) expect(() => oneSwap({ ...asked, holders: taken }, rules)).toThrow('exactly one key');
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

describe('putting a repaired rule on the chain', () => {
  // Real ones from the compiler, the ledger refuses anything else. They only stand in for "old" and "new" here.
  const [good, old, other] = [rulesFile.join, rulesFile.cast, rulesFile.setEvent].map((r) => new Uint8Array(Buffer.from(r, 'hex'))) as [Uint8Array, Uint8Array, Uint8Array];
  it('two holders sign the same repair, also after it was sent around as text', () => {
    const asked = sign(repair(address, rules, 'join', old, good), rules, keys[0]!);
    expect(sign(JSON.parse(JSON.stringify(asked)) as Change, rules, keys[1]!).signed.map(([seat]) => seat)).toEqual([0, 1]);
  });
  it('a signature only fits that action, that rule and that contract', () => {
    const values = [repair(address, rules, 'join', old, good), repair(address, rules, 'cast', old, good), repair(address, rules, 'join', old, other), repair(address, rules, 'join', undefined, good), repair('22'.repeat(32), rules, 'join', old, good)]
      .map((c) => sign(c, rules, keys[0]!).signed[0]![1].value);
    expect(new Set(values).size).toBe(5);
  });
  it('nobody agrees to a rule their own computer did not build', () => {
    const asked = repair(address, rules, 'join', old, good);
    expect(() => mustMatchMyBuild(asked, good)).not.toThrow();
    expect(() => mustMatchMyBuild(asked, old)).toThrow('Your own build');
    expect(() => mustMatchMyBuild(asked, new Uint8Array([...good, 0]))).toThrow('Your own build');
  });
  it('junk is not a rule', () => {
    expect(() => sign(repair(address, rules, 'join', old, new Uint8Array([1, 2, 3])), rules, keys[0]!)).toThrow('verifier-key');
  });
  it('there has to be something to repair', () => {
    expect(() => repair(address, rules, 'join', good, good)).toThrow('already has');
  });
});

describe('a repair must not mix up the data that is already there', () => {
  // The chain keeps data by place. Swap two lines of the contract and one list is read as the other, without an error.
  const read = (file: string) => JSON.parse(readFileSync(new URL(`../../contract/${file}`, import.meta.url), 'utf8'));
  const live = read('live-layout.json') as string[], build = read('managed/member-pass/compiler/contract-info.json') as { ledger: any[] };
  it('this contract still has every field where the live one has it', () => {
    // Fails after you touched a ledger line? Fine for a new group: npm run change-key layout. Never for one that is already online.
    expect(fieldsOf(build)).toEqual(live);
    expect(() => mustFitOldData(live, build)).not.toThrow();
  });
  it('refuses two swapped lines, a new field, a missing one and another type', () => {
    const [a, b, ...rest] = build.ledger;
    const swapped = [{ ...b, index: a.index }, { ...a, index: b.index }, ...rest];
    for (const ledger of [swapped, [...build.ledger, { ...a, name: 'extra', index: 99 }], build.ledger.slice(0, -1), [{ ...a, storage: 'Counter' }, b, ...rest]])
      expect(() => mustFitOldData(live, { ledger })).toThrow('another place');
  });
  it('an old compiler that does not say where things are is not a yes', () => {
    expect(() => mustFitOldData(live, {} as never)).toThrow('compile');
    expect(() => mustFitOldData([], { ledger: [] })).toThrow('compile');
  });
});
