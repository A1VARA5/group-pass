// The commands from docs/test-network.md, run the way a person runs them: put it online, look who holds the keys,
// repair a rule that stopped working, hand a key over. On a real chain.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { submitCallTx, type Ledger9ContractProviders } from '@midnightntwrk/midnight-js-contracts';
import { signatureVerifyingKey } from '@midnightntwrk/midnight-js-protocol/v9';
import { startWallet } from '@midnightntwrk/mnkit-wallet';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { changeKeyFor, organiserSecretFor } from '../../contract/deploy-args.js';
import { CompiledMemberPassContract, ledger, zkConfigPath, type Contract } from '../../contract/index.js';
import { createMemberPassPrivateState } from '../../contract/witnesses.js';
import { repair, ruleOf, sendChange, sign, whoCanChange, type Change, type Repair } from '../change-keys.js';
import { getConfig } from '../config.js';
import { readDeployments } from '../deployments.js';
import { buildProviders, ledgerState, type MemberPassProviders } from '../providers.js';

// @ts-expect-error the indexer client looks for a browser WebSocket
globalThis.WebSocket = WebSocket;

const network = process.env['MIDNIGHT_NETWORK'] ?? 'local', config = getConfig();

/** Runs a script like npm does. Gives back everything it said and whether it worked. */
const run = (script: string, args: string[] = [], who = '1') => new Promise<{ ok: boolean; said: string }>((done) => {
  const p = spawn('node_modules/.bin/vite-node', [`scripts/${script}.ts`, ...args], { env: { ...process.env, CHANGE_KEY: who, MIDNIGHT_NETWORK: network, VITEST: '' } });
  let said = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { said += d; });
  p.on('close', (code) => done({ ok: code === 0, said }));
});
const works = async (...a: Parameters<typeof run>) => { const r = await run(...a); expect(r.ok, r.said).toBe(true); return r.said; };
const fails = async (...a: Parameters<typeof run>) => { const r = await run(...a); expect(r.ok, r.said).toBe(false); return r.said; };
const event = (name: string) => new TextEncoder().encode(name.padEnd(32, '\0'));

/** The commands use the same wallet, so ours is only open in between. */
async function withWallet<T>(job: (providers: MemberPassProviders) => Promise<T>): Promise<T> {
  const w = await startWallet(pino({ level: 'warn' }), { walletNetworkId: config.networkId, ...config }, { network, faucet: config.faucet, syncTimeoutMs: 600_000 });
  try {
    const p = buildProviders(w, zkConfigPath, config);
    await p.privateStateProvider.forContract(readDeployments(network)!.contracts['member-pass']!.address as never)
      .set('organiser', createMemberPassPrivateState({ organiserSecret: organiserSecretFor(network, 1) }));
    return await job(p);
  } finally { await w.stop(); }
}

describe.skipIf(network !== 'local')('the commands', () => {
  it('put it online, repair a broken rule with two of three, and hand a key over', async () => {
    await works('deploy');
    const address = readDeployments(network)!.contracts['member-pass']!.address;
    const value = (n: 1 | 2 | 3 | 'mine') => signatureVerifyingKey(changeKeyFor(network, n)).value;
    const three = await works('change-key', ['who']);
    for (const n of [1, 2, 3] as const) expect(three).toContain(value(n));
    expect(three).toContain('It takes 2 of them');

    const open = (p: MemberPassProviders, name: string) => submitCallTx(p as Ledger9ContractProviders<Contract>,
      { compiledContract: CompiledMemberPassContract, contractAddress: address, privateStateId: 'organiser', circuitId: 'setEvent', args: [event(name), true] } as never);
    const read = async (p: MemberPassProviders) => ledger(ledgerState(await p.publicDataProvider.queryContractState(address)));
    await withWallet(async (p) => {
      await open(p, 'before');
      // Break it: "open an event" gets the rule of another action, so no honest proof fits any more.
      const rules = await whoCanChange(p, address);
      const wrong = repair(address, rules, 'setEvent', await ruleOf(p, address, 'setEvent'), await p.zkConfigProvider.getVerifierKey('join' as never));
      await expect(sendChange(p, sign(wrong, rules, changeKeyFor(network, 1)))).rejects.toThrow(); // one key is not enough
      await sendChange(p, sign(sign(wrong, rules, changeKeyFor(network, 1)), rules, changeKeyFor(network, 2)));
      await expect(open(p, 'while broken')).rejects.toThrow();
    });

    expect(await fails('change-key', ['repair', 'join'])).toContain('already has this rule');
    await works('change-key', ['repair', 'setEvent'], '1');
    const file = `repair-setEvent-${network}.json`, asked = JSON.parse(readFileSync(file, 'utf8')) as Repair;
    expect(await fails('change-key', ['agree', file], '1')).toContain('You already signed');
    // Somebody swaps the rule in the file on its way to the second holder.
    mkdirSync('test-output', { recursive: true });
    writeFileSync('test-output/swapped.json', JSON.stringify({ ...asked, rule: readFileSync(`${zkConfigPath}/keys/cast.verifier`).toString('hex') } satisfies Change));
    expect(await fails('change-key', ['agree', 'test-output/swapped.json'], '2')).toContain('Your own build makes another rule');
    // The live contract has two lines the other way round. Neither the one who asks nor the one who agrees gets past that.
    const layout = 'contract/live-layout.json', live = readFileSync(layout, 'utf8'), [a, b, ...rest] = JSON.parse(live) as string[];
    writeFileSync(layout, JSON.stringify([b, a, ...rest]));
    try {
      expect(await fails('change-key', ['repair', 'setEvent'], '1')).toContain('in another place');
      expect(await fails('change-key', ['agree', file, 'yes'], '2')).toContain('in another place');
    } finally { writeFileSync(layout, live); }
    expect(await works('change-key', ['agree', file], '2')).toContain('Nothing is signed yet');
    expect(await works('change-key', ['agree', file, 'yes'], '2')).toContain('Done');

    await withWallet(async (p) => {
      await open(p, 'after');
      const l = await read(p);
      expect([l.events.member(event('before')), l.events.member(event('after')), l.events.member(event('while broken'))]).toEqual([true, true, false]);
    });

    expect(await works('change-key', ['mine'], 'mine')).toContain(value('mine'));
    await works('change-key', ['swap', value(3), value('mine')], '1');
    expect(await works('change-key', ['agree', `swap-key-${network}.json`, 'yes'], '2')).toContain('Done');
    const now = await works('change-key', ['who']);
    expect([now.includes(value('mine')), now.includes(value(3))]).toEqual([true, false]);
    expect(await fails('change-key', ['swap', value(1), value(3)], '3')).toContain('not one of the three');
  }, 900_000);
});
