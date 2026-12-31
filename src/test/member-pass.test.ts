// Real proofs on a real chain. A member with no money at all goes through the
// whole flow, and the fee payer is attacked with genuine transactions.
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { deployContract, submitRemoveVerifierKeyTx, type DeployedContract, type Ledger9ContractProviders } from '@midnightntwrk/midnight-js-contracts';
import { ContractOperationVersion, LedgerParameters, MaintenanceUpdate, sampleSigningKey, signatureVerifyingKey, signData, Transaction, VerifierKeyRemove, type SigningKey } from '@midnightntwrk/midnight-js-protocol/v9';
import { MidnightWalletProvider, startWallet, syncWallet } from '@midnightntwrk/mnkit-wallet';
import type { EnvironmentConfiguration } from '@midnightntwrk/testkit-js';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { CompiledMemberPassContract, ledger, pureCircuits, zkConfigPath, type Contract } from '../../contract/index.js';
import { createMemberPassPrivateState, randomSecret, type MemberPassPrivateState } from '../../contract/witnesses.js';
import { anyBox, askUntil, findTotal, keysMark, votesMark } from '../../contract/count.js';
import { roomyCall, roomyTx, type RoomyOptions } from '../../contract/roomy.js';
import { getConfig } from '../config.js';
import { again } from '../../ui/src/lib/again.js';
import { askToPay, freeProviders, lockWithoutFee } from '../free-user.js';
import { sendChange, shareRules, sign, submit, swapHolder, whoCanChange } from '../change-keys.js';
import { buildProviders, ledgerState, type MemberPassProviders } from '../providers.js';
import { createApp } from '../server/app.js';
import { createPayer } from '../server/payer.js';
import { CIRCUITS, Limits, MAX_FEE } from '../server/rules.js';
import { tryOut } from '../server/tryout.js';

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
  const changeKeys = [1, 2, 3].map(() => sampleSigningKey());
  let oldKey: SigningKey;

  const read = async () => ledger(ledgerState(await rich.publicDataProvider.queryContractState(address)));
  const dust = async (w: MidnightWalletProvider) => (await w.wallet.waitForSyncedState()).dust.balance(new Date());
  const be = (who: string, state: MemberPassPrivateState, at = address) => free.privateStateProvider.forContract(at as never).set(who, state);
  const options = (who: string, circuitId: string, args: unknown[] = [], at = address) =>
    ({ compiledContract: CompiledMemberPassContract, contractAddress: at, privateStateId: who, circuitId, args }) as never;
  const call = (who: string, circuitId: string, ...args: unknown[]) => roomyCall(free, options(who, circuitId, args) as unknown as RoomyOptions);
  /** What a page writes down: the vote link somebody opened, or the set of sealed votes they compared. */
  const knows = async (who: string, more: Partial<MemberPassPrivateState>) => be(who, { ...(await free.privateStateProvider.forContract(address as never).get(who) as MemberPassPrivateState), ...more });
  /** A finished, proven call that nobody has paid for yet. */
  const prepare = async (who: string, circuitId: string, args: unknown[] = [], at = address): Promise<Uint8Array> => {
    const made = await roomyTx(free, options(who, circuitId, args, at) as unknown as RoomyOptions);
    const start = Date.now(), proven = await free.proofProvider.proveTx(made as never);
    console.log('one proof took', (Date.now() - start) / 1000, 's');
    return (await lockWithoutFee(member, proven.serialize())).serialize();
  };
  /** One organiser asks, another agrees. */
  const invite = async (code: Uint8Array) => { for (const who of ['organiser', 'second']) await call(who, 'invite', pureCircuits.inviteHash(code), askUntil()); };
  const deploy = async () => {
    const d = await deployContract(rich as Ledger9ContractProviders<Contract>, {
      compiledContract: CompiledMemberPassContract, privateStateId: 'deployer',
      initialPrivateState: createMemberPassPrivateState(), args: [[organiserSecret, secondSecret, thirdSecret].map((s) => pureCircuits.organiserKey(s))],
    }) as DeployedContract<Contract>;
    return d.deployTxData.public.contractAddress as string;
  };

  const costs = new Map<string, bigint>(), turnedDown: string[] = [];

  beforeAll(async () => {
    payer = await startWallet(logger, env, { network, ...(network === 'local' ? { role: 'CHARLIE' } : {}), faucet: config.faucet, syncTimeoutMs: 600_000 });
    member = await MidnightWalletProvider.build(logger, env, { kind: 'seed', value: randomBytes(32).toString('hex') });
    await member.start();
    await syncWallet(logger, member.wallet);
    rich = buildProviders(payer, zkConfigPath, config);
    address = await deploy();
    otherAddress = await deploy();
    oldKey = await rich.privateStateProvider.getSigningKey(address as never) as SigningKey;
    await shareRules(rich, address, changeKeys.map(signatureVerifyingKey)); // the other one stays the way Midnight.js leaves it
    const look = tryOut(config, address);
    const pay = createPayer(payer, address, MAX_FEE, async (tx) => { const why = await look(tx); if (why) turnedDown.push(why); return why; });
    const note = (bytes: Uint8Array) => {
      const tx = Transaction.deserialize('signature', 'proof', 'binding', bytes), [call] = [...tx.intents!.values()][0]!.actions;
      const name = String((call as { entryPoint: string | Uint8Array }).entryPoint), fee = tx.fees(LedgerParameters.initialParameters());
      if (fee > (costs.get(name) ?? 0n)) costs.set(name, fee);
    };
    server = createApp({
      logger, limits: new Limits(1000, 1000), pay: (tx) => { note(tx); return pay(tx); }, connect: [],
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
    const hash = pureCircuits.inviteHash(inviteCode);
    await call('organiser', 'invite', hash, askUntil());
    expect(await reason(call('member', 'join'))).toContain('This invite is not valid or was already used'); // one organiser is not enough
    expect(await reason(call('organiser', 'invite', hash, askUntil()))).toContain('You already asked');
    await call('second', 'invite', hash, askUntil());
    await call('organiser', 'setEvent', MEETUP, true);
    await call('member', 'join');
    // Two check ins, both finished before either is paid for: the classic double spend.
    const [first, second] = [await prepare('member', 'checkIn', [MEETUP]), await prepare('member', 'checkIn', [MEETUP])];
    const fee = Transaction.deserialize('signature', 'proof', 'binding', first).fees(LedgerParameters.initialParameters());
    console.log('one check in:', first.length, 'bytes, fee', fee);
    expect(fee * 3n).toBeLessThan(MAX_FEE); // room to spare, but not a blank cheque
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
      await invite(code);
      await be(who, createMemberPassPrivateState({ inviteCode: code }));
      await call(who, 'join');
    }
    await call('organiser', 'setEvent', PARTY, true);
    // Both proofs are made before either one lands.
    const ready = [await prepare('anna', 'checkIn', [PARTY]), await prepare('ben', 'checkIn', [PARTY])];
    const count = async () => (await read()).checkIns.lookup(PARTY).read();
    await askToPay(url, ready[0]!);
    await expect.poll(count, { timeout: 60_000, interval: 1000 }).toBe(1n);
    // Ben's proof is from before Anna's stamp. Without the room in roomy.ts the chain refused it here.
    await askToPay(url, ready[1]!);
    await expect.poll(count, { timeout: 60_000, interval: 1000 }).toBe(2n);
  });

  it('a removed member can not check in, not even with a proof made before, and the others still can', async () => {
    const LATER = new TextEncoder().encode('later'.padEnd(32, '\0'));
    const codes = { cara: randomSecret(), dan: randomSecret() };
    for (const [who, code] of Object.entries(codes)) {
      await invite(code);
      await be(who, createMemberPassPrivateState({ inviteCode: code }));
      await call(who, 'join');
    }
    await call('organiser', 'setEvent', LATER, true);
    const early = await prepare('cara', 'checkIn', [LATER]); // a good proof, kept for later
    await call('organiser', 'remove', pureCircuits.inviteHash(codes.cara), askUntil());
    expect(await reason(call('organiser', 'remove', pureCircuits.inviteHash(codes.cara), askUntil()))).toContain('You already asked');
    expect((await read()).removals.size()).toBe(1n);
    await call('second', 'remove', pureCircuits.inviteHash(codes.cara), askUntil());
    expect(await reason(askToPay(url, early))).toContain('did not accept');
    expect(await reason(call('cara', 'checkIn', LATER))).toContain('You are not a member');
    await call('dan', 'checkIn', LATER);
    expect((await read()).checkIns.lookup(LATER).read()).toBe(1n);
  });

  it('a secret vote with the real clock: two people vote at the same moment, two organisers count, nobody comes back', async () => {
    const start = Date.now(), at = (what: string) => console.log(`${what}: ${Math.round((Date.now() - start) / 1000)} s`);
    const PIZZA = new TextEncoder().encode('Pizza?'.padEnd(32, '\0')), KEYS = [organiserSecret, secondSecret, thirdSecret].map((s) => pureCircuits.organiserKey(s));
    await be('third', createMemberPassPrivateState({ organiserSecret: thirdSecret }));
    for (const who of ['organiser', 'second', 'third']) await call(who, 'getReady');
    for (const who of ['eve', 'finn', 'gail', 'hana']) {
      const code = randomSecret();
      await invite(code);
      await be(who, createMemberPassPrivateState({ inviteCode: code }));
      await call(who, 'join');
    }
    at('four people joined');
    const ends = BigInt(Math.floor(Date.now() / 1000) + 360);
    await call('organiser', 'openVote', PIZZA, ends, KEYS);
    const pizza = Buffer.from(PIZZA).toString('hex'), voteKeys = { [pizza]: keysMark(PIZZA, (await read()).votes.lookup(PIZZA)) };
    expect(await reason(call('eve', 'cast', PIZZA, true, 1n))).toContain('Open the vote link');
    for (const who of ['organiser', 'third', 'eve', 'finn', 'gail', 'hana']) await knows(who, { voteKeys });
    const one = await prepare('eve', 'cast', [PIZZA, true, 1n]);
    console.log('one vote:', one.length, 'bytes, fee', Transaction.deserialize('signature', 'proof', 'binding', one).fees(LedgerParameters.initialParameters()));
    const sealed = async () => (await read()).sealedVotes.lookup(PIZZA).read();
    // The worst case: both in the same box at the same moment. One of them has to make a new proof, like the page does.
    let tries = 0;
    await Promise.all(['eve', 'finn'].map((who) => again(() => { tries++; return call(who, 'cast', PIZZA, true, 1n); }, 5)));
    console.log('TWO VOTES IN ONE BOX, tries:', tries);
    expect(tries).toBeGreaterThan(2); // or they never met, and this proves nothing
    await call('gail', 'cast', PIZZA, false, anyBox());
    await expect.poll(sealed, { timeout: 60_000, interval: 1000 }).toBe(3n);
    expect(await reason(call('eve', 'cast', PIZZA, false, 5n))).toContain('You already voted');
    expect(await reason(call('organiser', 'helpCount', PIZZA, 0n, 0n))).toContain('Voting is still open');
    at('everyone voted');
    const late = await prepare('hana', 'cast', [PIZZA, false, 3n]); // a good vote, sent too late
    await new Promise((r) => setTimeout(r, Math.max(0, Number(ends) * 1000 - Date.now()) + 15_000));
    // On the chain it would land in a block, fail there, and cost us the fee. So our server tries it first and doesn't pay.
    const money = await dust(payer), before = turnedDown.length;
    expect(await reason(askToPay(url, late))).toContain('did not accept');
    expect(turnedDown.length).toBe(before + 1); // it was us who said no, before paying
    console.log('the late vote:', turnedDown.at(-1));
    await new Promise((r) => setTimeout(r, 13_000));
    expect(await dust(payer)).toBeGreaterThanOrEqual(money);
    expect([await sealed(), (await read()).voted.lookup(PIZZA).size()]).toEqual([3n, 3n]);
    at('voting is over');
    expect(await reason(call('third', 'helpCount', PIZZA, 2n, 0n))).toContain('Compare the number');
    for (const who of ['organiser', 'third']) await knows(who, { sealed: { [pizza]: votesMark(await read(), PIZZA) } });
    await call('third', 'helpCount', PIZZA, 2n, 0n);
    const total = findTotal(await read(), PIZZA, 0, organiserSecret)!;
    expect(total).toBe(2n);
    expect(await reason(call('organiser', 'helpCount', PIZZA, 0n, 1n))).toContain('That is not the total');
    await call('organiser', 'helpCount', PIZZA, 0n, total);
    const l = await read();
    expect([l.sealedVotes.lookup(PIZZA).read(), l.results.lookup(PIZZA), l.boxes.size()]).toEqual([3n, 2n, 0n]);
    at('counted');
  }, 900_000); // six minutes of it is the vote being open for real

  it('a closed event keeps its number and lets nobody in, not even with a proof made before', async () => {
    const early = await prepare('dan', 'checkIn', [MEETUP]);
    const before = (await read()).checkIns.lookup(MEETUP).read();
    await call('second', 'setEvent', MEETUP, false);
    expect(await reason(askToPay(url, early))).toContain('did not accept');
    expect(await reason(call('dan', 'checkIn', MEETUP))).toContain('This event is closed');
    const l = await read();
    expect([l.checkIns.lookup(MEETUP).read(), l.stamps.member(MEETUP)]).toEqual([before, false]);
  });

  it('two of three keys can change the rules, one can not, and neither can the key it was deployed with', async () => {
    // stopping one action is the smallest change of the rules
    const change = (at: string) => submitRemoveVerifierKeyTx(rich as Ledger9ContractProviders, CompiledMemberPassContract as never, at as never, 'getReady' as never);
    expect((await whoCanChange(rich, otherAddress)).committee.length).toBe(1);
    await change(otherAddress); // the way Midnight.js leaves a contract, one key is enough
    const stop = async (...signers: [bigint, SigningKey][]) => {
      const { counter } = await whoCanChange(rich, address);
      const update = new MaintenanceUpdate(address, [new VerifierKeyRemove('getReady', new ContractOperationVersion('v4'))], counter);
      return submit(rich, signers.reduce((u, [seat, k]) => u.addSignature(seat, signData(k, update.dataToSign)), update));
    };
    const [a, b, c] = changeKeys as [SigningKey, SigningKey, SigningKey];
    for (const signers of [[[0n, oldKey]], [[0n, a]], [[0n, a], [1n, a]], [[0n, a], [1n, oldKey]]] as [bigint, SigningKey][][])
      expect(await reason(stop(...signers))).not.toContain('ACCEPTED');
    expect((await whoCanChange(rich, address)).counter).toBe(1n); // nothing got through
    // The third key got lost. The other two put a new one in, and the lost one is worthless.
    const fresh = sampleSigningKey(), rules = await whoCanChange(rich, address);
    const asked = sign(swapHolder(address, rules, signatureVerifyingKey(c).value, signatureVerifyingKey(fresh).value), rules, a);
    expect(await reason(sendChange(rich, asked))).not.toContain('ACCEPTED');
    await sendChange(rich, sign(asked, rules, b));
    expect(await reason(stop([0n, a], [2n, c]))).not.toContain('ACCEPTED');
    await stop([1n, b], [2n, fresh]); // and two of the new three can
    expect((await whoCanChange(rich, address)).counter).toBe(3n);
  }, 600_000);

  it('two organisers lock out a stolen link, and a call the thief had ready is worthless', async () => {
    const fresh = randomSecret(), key = pureCircuits.organiserKey;
    await be('thief', createMemberPassPrivateState({ organiserSecret: thirdSecret }));
    await be('fresh', createMemberPassPrivateState({ organiserSecret: fresh }));
    const ready = await prepare('thief', 'invite', [randomSecret(), askUntil()]);
    await call('organiser', 'swapOrganiser', key(thirdSecret), key(fresh), askUntil());
    await call('second', 'swapOrganiser', key(thirdSecret), key(fresh), askUntil());
    expect(await reason(askToPay(url, ready))).toContain('did not accept');
    expect(await reason(call('thief', 'invite', randomSecret(), askUntil()))).toContain('Only an organiser can do this');
    await call('fresh', 'invite', randomSecret(), askUntil());
    expect((await read()).organisers.size()).toBe(3n);
  });

  it('the fee limit is a few times the dearest real call, not a blank cheque', () => {
    console.log('what our calls cost:', Object.fromEntries(costs));
    const dearest = [...costs.values()].reduce((a, b) => (a > b ? a : b));
    expect([costs.size, dearest * 3n < MAX_FEE]).toEqual([CIRCUITS.length, true]);
  });

  it('the contract refuses on a real network too', async () => {
    expect(await reason(call('anna', 'checkIn', PARTY))).toContain('You already checked in to this event');
    await be('stranger', createMemberPassPrivateState({ inviteCode: randomSecret(), organiserSecret: randomSecret() }));
    expect(await reason(call('stranger', 'join'))).toContain('This invite is not valid or was already used');
    expect(await reason(call('stranger', 'checkIn', PARTY))).toContain('You are not a member yet');
    expect(await reason(call('stranger', 'setEvent', MEETUP, true))).toContain('Only an organiser can do this');
  });

  it('a perfect call to somebody else\'s contract is not paid for', async () => {
    await be('organiser', createMemberPassPrivateState({ organiserSecret }), otherAddress);
    const foreign = await prepare('organiser', 'setEvent', [MEETUP, true], otherAddress);
    expect(await reason(askToPay(url, foreign))).toContain('Only calls to the member pass are paid for');
  });

  it('a call changed on the way is refused', async () => {
    const good = await prepare('organiser', 'setEvent', [randomSecret(), true]);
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
