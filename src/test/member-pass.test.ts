// Real proofs on a real chain. A member with no money at all goes through the
// whole flow, and the fee payer is attacked with genuine transactions.
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createUnprovenCallTx, deployContract, submitCallTx, type DeployedContract, type Ledger9ContractProviders } from '@midnightntwrk/midnight-js-contracts';
import { LedgerParameters, Transaction } from '@midnightntwrk/midnight-js-protocol/v9';
import { MidnightWalletProvider, startWallet, syncWallet } from '@midnightntwrk/mnkit-wallet';
import type { EnvironmentConfiguration } from '@midnightntwrk/testkit-js';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { CompiledMemberPassContract, ledger, pureCircuits, zkConfigPath, type Contract } from '../../contract/index.js';
import { createMemberPassPrivateState, randomSecret, type MemberPassPrivateState } from '../../contract/witnesses.js';
import { getConfig } from '../config.js';
import { again } from '../../ui/src/lib/again.js';
import { askToPay, freeProviders, lockWithoutFee } from '../free-user.js';
import { buildProviders, ledgerState, type MemberPassProviders } from '../providers.js';
import { createApp } from '../server/app.js';
import { createPayer } from '../server/payer.js';
import { Limits, MAX_FEE } from '../server/rules.js';

// @ts-expect-error the indexer client looks for a browser WebSocket
globalThis.WebSocket = WebSocket;

const logger = pino({ level: process.env['LOG_LEVEL'] ?? 'warn' });
const network = process.env['MIDNIGHT_NETWORK'] ?? 'local';
const config = getConfig();
const env: EnvironmentConfiguration = { walletNetworkId: config.networkId, ...config };
const MEETUP = new TextEncoder().encode('meetup'.padEnd(32, '\0'));
const PARTY = new TextEncoder().encode('party'.padEnd(32, '\0'));

/** Midnight.js hides the contract's own reason in error.cause, so read the whole chain. */
async function reason(job: Promise<unknown>): Promise<string> {
  let e: unknown = await job.then(() => new Error('IT WAS ACCEPTED'), (x: unknown) => x);
  const all: string[] = [];
  while (e instanceof Error) { all.push(e.message); e = e.cause; }
  return all.join(' | ');
}

describe(`Member pass (${network})`, () => {
  let payer: MidnightWalletProvider, member: MidnightWalletProvider;
  let rich: MemberPassProviders, free: MemberPassProviders;
  let server: Server, url: string, address: string, otherAddress: string;
  const organiserSecret = randomSecret(), secondSecret = randomSecret(), thirdSecret = randomSecret();
  const inviteCode = randomSecret();

  const read = async () => ledger(ledgerState(await rich.publicDataProvider.queryContractState(address)));
  const dust = async (w: MidnightWalletProvider) => (await w.wallet.waitForSyncedState()).dust.balance(new Date());
  const be = (who: string, state: MemberPassPrivateState, at = address) => free.privateStateProvider.forContract(at as never).set(who, state);
  const options = (who: string, circuitId: string, args: unknown[] = [], at = address) =>
    ({ compiledContract: CompiledMemberPassContract, contractAddress: at, privateStateId: who, circuitId, args }) as never;
  const call = (who: string, circuitId: string, ...args: unknown[]) => submitCallTx(free as Ledger9ContractProviders<Contract>, options(who, circuitId, args));
  /** A finished, proven call that nobody has paid for yet. */
  const prepare = async (who: string, circuitId: string, args: unknown[] = [], at = address): Promise<Uint8Array> => {
    const made = await createUnprovenCallTx(free as never, options(who, circuitId, args, at)) as unknown as { private: { unprovenTx: never } };
    return (await lockWithoutFee(member, (await free.proofProvider.proveTx(made.private.unprovenTx)).serialize())).serialize();
  };
  const deploy = async () => {
    const d = await deployContract(rich as Ledger9ContractProviders<Contract>, {
      compiledContract: CompiledMemberPassContract, privateStateId: 'deployer',
      initialPrivateState: createMemberPassPrivateState(), args: [[organiserSecret, secondSecret, thirdSecret].map((s) => pureCircuits.organiserKey(s))],
    }) as DeployedContract<Contract>;
    return d.deployTxData.public.contractAddress as string;
  };

  beforeAll(async () => {
    payer = await startWallet(logger, env, { network, faucet: config.faucet, syncTimeoutMs: 600_000 });
    member = await MidnightWalletProvider.build(logger, env, { kind: 'seed', value: randomBytes(32).toString('hex') });
    await member.start();
    await syncWallet(logger, member.wallet);
    rich = buildProviders(payer, zkConfigPath, config);
    address = await deploy();
    otherAddress = await deploy();
    server = createApp({
      logger, limits: new Limits(1000, 1000), pay: createPayer(payer, address, MAX_FEE), connect: [],
      settings: { networkId: config.networkId, contractAddress: address }, indexer: { http: config.indexer, ws: config.indexerWS }, reads: new Limits(1000, 1000),
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    free = freeProviders(member, zkConfigPath, config, url);
  }, 900_000);

  afterAll(async () => { server?.close(); await member?.stop(); await payer?.stop(); });

  it('someone with no money joins and checks in', async () => {
    expect(await dust(member)).toBe(0n);
    await be('organiser', createMemberPassPrivateState({ organiserSecret }));
    await be('second', createMemberPassPrivateState({ organiserSecret: secondSecret }));
    await be('member', createMemberPassPrivateState({ inviteCode }));
    await call('organiser', 'invite', pureCircuits.inviteHash(inviteCode));
    await call('organiser', 'openEvent', MEETUP);
    await call('member', 'join');
    // Two check ins, both finished before either is paid for: the classic double spend.
    const [first, second] = [await prepare('member', 'checkIn', [MEETUP]), await prepare('member', 'checkIn', [MEETUP])];
    const fee = Transaction.deserialize('signature', 'proof', 'binding', first).fees(LedgerParameters.initialParameters());
    console.log('one check in:', first.length, 'bytes, fee', fee);
    expect(fee * 10n).toBeLessThan(MAX_FEE); // room to spare, but not a blank cheque
    await askToPay(url, first);
    await expect.poll(async () => (await read()).checkIns.lookup(MEETUP).read(), { timeout: 60_000, interval: 1000 }).toBe(1n);
    const before = await dust(payer);
    for (let i = 0; i < 4; i++) expect(await reason(askToPay(url, second))).toContain('did not accept');
    for (let i = 0; i < 6; i++) expect(await reason(askToPay(url, first))).toContain('already sent');
    await new Promise((r) => setTimeout(r, 13_000)); // two blocks, in case one slipped through
    expect((await read()).checkIns.lookup(MEETUP).read()).toBe(1n);
    expect(await dust(payer)).toBeGreaterThanOrEqual(before); // the refused ones cost nothing and hold nothing back
    expect((await payer.wallet.waitForSyncedState()).dust.pendingCoins).toHaveLength(0);
    expect(await dust(member)).toBe(0n);
  });

  it('two members who check in at the same moment both get in', async () => {
    const people = ['anna', 'ben'];
    for (const who of people) {
      const code = randomSecret();
      await call('organiser', 'invite', pureCircuits.inviteHash(code));
      await be(who, createMemberPassPrivateState({ inviteCode: code }));
      await call(who, 'join');
    }
    await call('organiser', 'openEvent', PARTY);
    // Both proofs are made before either one lands.
    const ready = [await prepare('anna', 'checkIn', [PARTY]), await prepare('ben', 'checkIn', [PARTY])];
    const count = async () => (await read()).checkIns.lookup(PARTY).read();
    await askToPay(url, ready[0]!);
    await expect.poll(count, { timeout: 60_000, interval: 1000 }).toBe(1n);
    // Ben's proof is now from before Anna's stamp. The page does the same as this: old proof first, then a new one.
    let tries = 0;
    await again(async () => {
      if (tries++ > 0) return void await call('ben', 'checkIn', PARTY);
      const answer = await askToPay(url, ready[1]!).then(() => 'in', (e: Error) => e.message);
      console.log('OLD PROOF:', answer);
      if (answer !== 'in') throw new Error(answer);
    });
    await expect.poll(count, { timeout: 60_000, interval: 1000 }).toBe(2n);
  });

  it('a removed member can not check in, not even with a proof made before, and the others still can', async () => {
    const LATER = new TextEncoder().encode('later'.padEnd(32, '\0'));
    const codes = { cara: randomSecret(), dan: randomSecret() };
    for (const [who, code] of Object.entries(codes)) {
      await call('organiser', 'invite', pureCircuits.inviteHash(code));
      await be(who, createMemberPassPrivateState({ inviteCode: code }));
      await call(who, 'join');
    }
    await call('organiser', 'openEvent', LATER);
    const early = await prepare('cara', 'checkIn', [LATER]); // a good proof, kept for later
    await call('organiser', 'remove', pureCircuits.inviteHash(codes.cara));
    expect(await reason(call('organiser', 'remove', pureCircuits.inviteHash(codes.cara)))).toContain('You already asked');
    expect((await read()).removals.size()).toBe(1n);
    await call('second', 'remove', pureCircuits.inviteHash(codes.cara));
    expect(await reason(askToPay(url, early))).toContain('did not accept');
    expect(await reason(call('cara', 'checkIn', LATER))).toContain('You are not a member');
    await call('dan', 'checkIn', LATER);
    expect((await read()).checkIns.lookup(LATER).read()).toBe(1n);
  });

  it('a secret vote, start to finish, with the real clock', async () => {
    const PIZZA = new TextEncoder().encode('Pizza?'.padEnd(32, '\0'));
    for (const who of ['eve', 'finn']) {
      const code = randomSecret();
      await call('organiser', 'invite', pureCircuits.inviteHash(code));
      await be(who, createMemberPassPrivateState({ inviteCode: code }));
      await call(who, 'join');
    }
    const ends = BigInt(Math.floor(Date.now() / 1000) + 100);
    await call('organiser', 'openVote', PIZZA, ends);
    await call('eve', 'cast', PIZZA, true);
    expect(await reason(call('eve', 'cast', PIZZA, false))).toContain('You already voted');
    const late = await prepare('finn', 'cast', [PIZZA, false]); // a good vote, sent too late
    expect(await reason(call('eve', 'count', PIZZA, true))).toContain('Voting is still open');
    await new Promise((r) => setTimeout(r, Math.max(0, Number(ends) * 1000 - Date.now()) + 15_000));
    expect(await reason(askToPay(url, late))).toContain('did not accept');
    expect(await reason(call('eve', 'count', PIZZA, false))).toContain('That is not what you voted');
    await call('eve', 'count', PIZZA, true);
    const l = await read();
    expect([l.sealedVotes, l.yes, l.no].map((m) => m.lookup(PIZZA).read())).toEqual([1n, 1n, 0n]);
  }, 600_000);

  it('two organisers lock out a stolen link, and a call the thief had ready is worthless', async () => {
    const fresh = randomSecret(), key = pureCircuits.organiserKey;
    await be('thief', createMemberPassPrivateState({ organiserSecret: thirdSecret }));
    await be('fresh', createMemberPassPrivateState({ organiserSecret: fresh }));
    const ready = await prepare('thief', 'invite', [randomSecret()]);
    await call('organiser', 'swapOrganiser', key(thirdSecret), key(fresh));
    await call('second', 'swapOrganiser', key(thirdSecret), key(fresh));
    expect(await reason(askToPay(url, ready))).toContain('did not accept');
    expect(await reason(call('thief', 'invite', randomSecret()))).toContain('Only an organiser can do this');
    await call('fresh', 'invite', randomSecret());
    expect((await read()).organisers.size()).toBe(3n);
  });

  it('the contract refuses on a real network too', async () => {
    expect(await reason(call('member', 'checkIn', MEETUP))).toContain('You already checked in to this event');
    await be('stranger', createMemberPassPrivateState({ inviteCode: randomSecret(), organiserSecret: randomSecret() }));
    expect(await reason(call('stranger', 'join'))).toContain('This invite is not valid or was already used');
    expect(await reason(call('stranger', 'checkIn', MEETUP))).toContain('You are not a member yet');
    expect(await reason(call('stranger', 'openEvent', MEETUP))).toContain('Only an organiser can do this');
  });

  it('a perfect call to somebody else\'s contract is not paid for', async () => {
    await be('organiser', createMemberPassPrivateState({ organiserSecret }), otherAddress);
    const foreign = await prepare('organiser', 'openEvent', [MEETUP], otherAddress);
    expect(await reason(askToPay(url, foreign))).toContain('Only calls to the member pass are paid for');
  });

  it('a call changed on the way is refused', async () => {
    const good = await prepare('organiser', 'openEvent', [randomSecret()]);
    let accepted = 0;
    for (const at of [0.2, 0.4, 0.6, 0.8]) {
      const bad = Uint8Array.from(good);
      bad[Math.floor(bad.length * at)]! ^= 1;
      if ((await reason(askToPay(url, bad))).includes('ACCEPTED')) accepted++;
    }
    expect(accepted).toBe(0);
    await askToPay(url, good); // and the server still works afterwards
  });
});
