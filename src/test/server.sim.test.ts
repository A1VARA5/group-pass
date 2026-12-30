// The fee payer and web server, attacked without a network.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pino from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { LOST } from '../../ui/src/lib/again.js';
import { createPayer, MayHaveLanded } from '../server/payer.js';
import { createApp, type AppOptions } from '../server/app.js';
import { Limits, LONGEST_MS, MAX_FEE, mustBeOurs, Refused, Seen, visitor } from '../server/rules.js';

const OURS = 'aa'.repeat(32);
const now = new Date('2026-12-29T12:00:00Z');
const call = (over = {}) => ({ address: OURS, entryPoint: 'join', ...over });
const intent = (over = {}) => ({ actions: [call()], ttl: new Date(now.getTime() + 60_000), ...over });
const tx = (over = {}) => ({ intents: new Map([[1, intent()]]), fees: () => 5n, ...over });
const check = (t: object) => () => mustBeOurs(t as never, { contractAddress: OURS, maxFee: 10n, params: {} as never, now });
const withIntent = (over: object) => tx({ intents: new Map([[1, intent(over)]]) });

describe('what gets paid for', () => {
  it('all our calls, also when the name comes as bytes', () => {
    for (const entryPoint of ['join', 'checkIn', 'invite', 'setEvent', 'remove', 'openVote', 'cast', 'helpCount', 'swapOrganiser', 'getReady', new TextEncoder().encode('join')])
      expect(check(withIntent({ actions: [call({ entryPoint })] }))).not.toThrow();
  });

  it('a call right on the limits', () => {
    expect(check(withIntent({ ttl: new Date(now.getTime() + LONGEST_MS) }))).not.toThrow();
    expect(check(tx({ fees: () => 10n }))).not.toThrow();
  });

  it.each([
    ['another contract', withIntent({ actions: [call({ address: 'bb'.repeat(32) })] })],
    ['a circuit we never listed', withIntent({ actions: [call({ entryPoint: 'drain' })] })],
    ['a deploy', withIntent({ actions: [{ address: OURS, initialState: {} }] })],
    ['a second call hidden behind ours', withIntent({ actions: [call(), call({ address: 'bb'.repeat(32) })] })],
    ['a second intent hidden behind ours', tx({ intents: new Map([[1, intent()], [2, intent()]]) })],
    ['an empty intent', withIntent({ actions: [] })],
    ['no intent', tx({ intents: undefined })],
    ['a rewards claim', tx({ rewards: {} })],
    ['shielded tokens', tx({ guaranteedOffer: {} })],
    ['later shielded tokens', tx({ fallibleOffer: new Map([[1, {}]]) })],
    ['NIGHT', withIntent({ guaranteedUnshieldedOffer: {} })],
    ['later NIGHT', withIntent({ fallibleUnshieldedOffer: {} })],
    ['a DUST registration', withIntent({ dustActions: {} })],
    ['an expired call', withIntent({ ttl: now })],
    ['a call that never expires', withIntent({ ttl: new Date(now.getTime() + LONGEST_MS + 1) })],
    ['a call that costs too much', tx({ fees: () => 11n })],
    // The real ledger only looks at the checking time when it is asked to, and then it throws.
    ['a call the network takes too long to check', tx({ fees: (_: unknown, strict?: boolean) => { if (strict) throw new Error('exceeded limit of time to dismiss'); return 5n; } })],
  ])('not %s', (_name, bad) => expect(check(bad)).toThrow(Refused));
});

it('one call can never cost us more than a few real ones do', () => {
  // Measured on 30 December 2026: our ten calls cost 1.7 to 2.1 DUST. One DUST is 10^15.
  expect(MAX_FEE).toBeGreaterThanOrEqual(5n * 10n ** 15n);
  expect(MAX_FEE).toBeLessThanOrEqual(10n * 10n ** 15n);
});

describe('limits', () => {
  it('the same call is only taken once, and is forgotten when it has expired', () => {
    let time = 0;
    const seen = new Seen(() => time);
    seen.add('a'); seen.add('b');
    expect(() => seen.add('a')).toThrow('already sent');
    seen.forget('b');
    seen.add('b');
    time = LONGEST_MS;
    seen.add('a');
  });

  it('per visitor per hour, and for everyone per day', () => {
    let time = Date.UTC(2026, 11, 29, 10);
    const l = new Limits(2, 3, () => time);
    l.take('a'); l.take('a');
    expect(() => l.take('a')).toThrow('wait an hour');
    l.take('b');
    expect(() => l.take('c')).toThrow('for today');
    time += 3_600_000;
    expect(() => l.take('a')).toThrow('for today');
    time += 24 * 3_600_000;
    l.take('a');
  });

  it('a try that was our own fault is given back, and never more than that', () => {
    const l = new Limits(1, 1);
    l.take('a'); l.giveBack('a'); l.take('a');
    expect(() => l.take('a')).toThrow('wait an hour');
    l.giveBack('a'); l.giveBack('a'); l.giveBack('b'); l.take('a');
    expect(() => l.take('b')).toThrow('for today');
  });

  it('one home is one visitor', () => {
    expect(visitor('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(visitor('2001:db8:1:2:aaaa::1')).toBe(visitor('2001:db8:1:2::9'));
    expect(visitor('2001:db8::1')).toBe(visitor('2001:db8:0:0:5::1'));
    expect(visitor('2001:db8:1:3::1')).not.toBe(visitor('2001:db8:1:2::1'));
  });
});

describe('the fee wallet', () => {
  it('is never touched by junk', async () => {
    const wallet = new Proxy({}, { get: () => { throw new Error('the wallet was touched'); } });
    const pay = createPayer(wallet as never, OURS, 1n, async () => undefined);
    for (const junk of [new Uint8Array(), new Uint8Array(500), new TextEncoder().encode('midnight:transaction[v9]')])
      await expect(pay(junk)).rejects.toThrow(new Refused('Not a transaction'));
  });
});

describe('the web server', () => {
  let stop = () => {};
  afterEach(() => stop());
  async function start(over: Partial<AppOptions> = {}) {
    const siteDir = mkdtempSync(join(tmpdir(), 'site-'));
    writeFileSync(join(siteDir, 'index.html'), 'hello');
    const app = createApp({
      logger: pino({ level: 'silent' }), limits: new Limits(5, 100), pay: async () => 'tx1', connect: ['https://indexer.example'],
      settings: { networkId: 'undeployed', contractAddress: OURS }, indexer: { http: '', ws: '' }, reads: new Limits(1, 1), siteDir, ...over,
    });
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    stop = () => { app.closeAllConnections(); app.close(); };
    const url = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const pay = (body: string, headers: Record<string, string> = {}) =>
      fetch(url + '/api/pay', { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } });
    return { url, pay };
  }

  it('pays a good one', async () => {
    const { pay } = await start();
    const r = await pay('{"tx":"abcd"}');
    expect([r.status, await r.json()]).toEqual([200, { txId: 'tx1' }]);
  });

  it('sends big files zipped, and only once', async () => {
    const siteDir = mkdtempSync(join(tmpdir(), 'site-')), key = Buffer.alloc(300_000, 'a proving key '), noise = randomBytes(5000);
    writeFileSync(join(siteDir, 'join.prover'), key); writeFileSync(join(siteDir, 'noise.bin'), noise);
    const { url } = await start({ siteDir }), get = (f: string, headers: Record<string, string>) => fetch(url + f, { headers });
    const zipped = await get('/join.prover', { 'accept-encoding': 'gzip' });
    expect([zipped.headers.get('content-encoding'), zipped.headers.get('vary')]).toEqual(['gzip', 'accept-encoding']);
    expect(Number(zipped.headers.get('content-length'))).toBeLessThan(key.length / 10);
    expect(Buffer.from(await zipped.arrayBuffer()).equals(key)).toBe(true);
    // A browser that can't unzip gets it plain, and what doesn't shrink is never zipped.
    for (const [f, say, whole] of [['/join.prover', 'identity', key], ['/join.prover', 'gzip;q=0', key], ['/noise.bin', 'gzip', noise]] as const) {
      const r = await get(f, { 'accept-encoding': say });
      expect(r.headers.get('content-encoding'), f + say).toBeNull();
      expect(Buffer.from(await r.arrayBuffer()).equals(whole), f + say).toBe(true);
    }
    // Asked again: nothing is sent, unless the file is another one by now.
    const tag = zipped.headers.get('etag')!, again = await get('/join.prover', { 'if-none-match': tag });
    expect([again.status, (await again.arrayBuffer()).byteLength]).toEqual([304, 0]);
    expect(again.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect((await get('/noise.bin', { 'if-none-match': tag })).status).toBe(200);
  });

  it('refuses junk before it reaches the wallet', async () => {
    let reached = 0;
    const { pay } = await start({ limits: new Limits(99, 99), pay: async () => { reached++; return ''; } });
    for (const bad of ['', 'x', 'null', '[]', '{}', '{"tx":5}', '{"tx":""}', '{"tx":"abc"}', '{"tx":"zz"}']) expect((await pay(bad)).status, bad).toBe(400);
    expect((await pay('{"tx":"ab"}', { 'content-type': 'text/plain' })).status).toBe(415);
    expect(reached).toBe(0);
  });

  it('refuses huge bodies', async () => {
    const { pay } = await start();
    expect((await pay(`{"tx":"${'ab'.repeat(200_000)}"}`)).status).toBe(413);
  });

  it('a made up address does not get around the limit', async () => {
    const { pay } = await start({ limits: new Limits(1, 99) });
    await pay('{"tx":"ab"}', { 'x-forwarded-for': '1.1.1.1' });
    expect((await pay('{"tx":"ab"}', { 'x-forwarded-for': '2.2.2.2' })).status).toBe(429);
  });

  it('behind our proxy only the last address counts', async () => {
    const { pay } = await start({ limits: new Limits(1, 99), behindProxy: true });
    await pay('{"tx":"ab"}', { 'x-forwarded-for': '1.1.1.1, 9.9.9.9' });
    expect((await pay('{"tx":"ab"}', { 'x-forwarded-for': '2.2.2.2, 9.9.9.9' })).status).toBe(429);
    expect((await pay('{"tx":"ab"}', { 'x-forwarded-for': '9.9.9.9, 8.8.8.8' })).status).toBe(200);
  });

  it('never shows what went wrong inside, and keeps working', async () => {
    let first = true;
    const { pay } = await start({ pay: async () => { if (first) { first = false; throw new Error('seed 1234 at /home/x'); } return 'ok'; } });
    const r = await pay('{"tx":"ab"}');
    expect(r.status).toBe(502);
    expect(await r.text()).not.toMatch(/seed|home/);
    expect((await pay('{"tx":"ab"}')).status).toBe(200);
  });

  // A fee ties up a DUST coin until the next block. The wallet then says it has too little, in one of these shapes.
  it('says it is busy when every DUST coin is in use, and does not say how it knows', async () => {
    const words = 'Insufficient Funds: could not balance dust';
    for (const why of [new Error(words), { message: '', cause: { _tag: 'Fail', failure: { _tag: 'Wallet.InsufficientFunds', message: words } } }]) {
      const { pay } = await start({ pay: async () => { throw new Error('The fee could not be added', { cause: why }); } });
      const r = await pay('{"tx":"ab"}');
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ error: 'Very busy, please try again in a minute' });
      stop();
    }
  });

  it('never sends a call twice after any other failure, because the first one may have landed', async () => {
    let tries = 0;
    const { pay } = await start({ pay: async () => { tries++; throw new Error('connection lost'); } });
    expect([(await pay('{"tx":"ab"}')).status, tries]).toEqual([502, 1]);
  });

  it('does not use up your tries while it is busy', async () => {
    let free = false;
    const { pay } = await start({ limits: new Limits(1, 1), pay: async () => { if (!free) throw new Error('Insufficient Funds: could not balance dust'); return 'in'; } });
    for (let i = 0; i < 3; i++) expect((await pay('{"tx":"ab"}')).status).toBe(503);
    free = true;
    expect([(await pay('{"tx":"ab"}')).status, (await pay('{"tx":"ab"}')).status]).toEqual([200, 429]);
  });

  it('says that a call may still have worked, in words the page knows and never tries again', async () => {
    const { pay } = await start({ pay: async () => { throw new MayHaveLanded('no answer'); } });
    const r = await pay('{"tx":"ab"}');
    expect([r.status, await r.json()]).toEqual([502, { error: LOST }]);
  });

  it('junk and refused calls use up a visitor, not the free limit everyone shares', async () => {
    let answer: () => string = () => { throw new Error('the chain said no'); };
    const { pay } = await start({ limits: new Limits(9, 2), pay: async () => answer() });
    for (const bad of ['{}', '{"tx":"zz"}', '{"tx":"ab"}', '{"tx":"ab"}']) expect((await pay(bad)).status).not.toBe(429);
    // Money that was spent, or might have been, does count.
    answer = () => 'in';
    expect((await pay('{"tx":"ab"}')).status).toBe(200);
    answer = () => { throw new MayHaveLanded('no answer'); };
    expect((await pay('{"tx":"ab"}')).status).toBe(502);
    expect((await pay('{"tx":"ab"}')).status).toBe(429);
  });

  it('junk still uses up the visitor who sends it', async () => {
    const { pay } = await start({ limits: new Limits(2, 99) });
    expect([(await pay('{}')).status, (await pay('{}')).status, (await pay('{}')).status]).toEqual([400, 400, 429]);
  });

  it('turns people away when the queue is full', async () => {
    let open = () => {};
    const gate = new Promise<void>((r) => { open = r; });
    const { pay } = await start({ limits: new Limits(99, 99), pay: async () => { await gate; return 'x'; } });
    const all = Array.from({ length: 51 }, () => pay('{"tx":"ab"}').then((r) => r.status));
    expect(await Promise.race(all)).toBe(503); // only a refusal can answer while the queue stands still
    open();
    expect((await Promise.all(all)).filter((s) => s === 200)).toHaveLength(50);
  });

  it('the site can only be read', async () => {
    const { url } = await start();
    for (const method of ['PUT', 'DELETE', 'POST']) expect((await fetch(url, { method })).status, method).toBe(404);
  });

  it('serves only the site, with strict headers', async () => {
    const { url } = await start();
    const home = await fetch(url);
    expect(await home.text()).toBe('hello');
    expect(home.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(home.headers.get('access-control-allow-origin')).toBeNull();
    for (const p of ['/../package.json', '/%2e%2e/package.json', '/.env', '/index.html/../../x']) expect((await fetch(url + p)).status, p).toBe(404);
  });
});
