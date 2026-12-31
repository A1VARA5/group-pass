/// <reference lib="dom" />
// Two people use the real website in a real browser, on a real chain. The wallet
// is the official test wallet, and it is empty. Needs the browser image devnet.py picks.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { deployContract, type DeployedContract, type Ledger9ContractProviders } from '@midnightntwrk/midnight-js-contracts';
import { MidnightWalletProvider, startWallet, syncWallet } from '@midnightntwrk/mnkit-wallet';
import { DAppConnectorWalletAdapter, type EnvironmentConfiguration } from '@midnightntwrk/testkit-js';
import { Transaction } from '@midnightntwrk/midnight-js-protocol/v9';
import pino from 'pino';
import { chromium, firefox, webkit, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { CompiledMemberPassContract, pureCircuits, zkConfigPath, type Contract } from '../../contract/index.js';
import { createMemberPassPrivateState, randomSecret } from '../../contract/witnesses.js';
import { getConfig } from '../config.js';
import { buildProviders } from '../providers.js';
import { createApp } from '../server/app.js';
import { createPayer } from '../server/payer.js';
import { Limits, MAX_FEE } from '../server/rules.js';
import { tryOut } from '../server/tryout.js';

// @ts-expect-error the indexer client looks for a browser WebSocket
globalThis.WebSocket = WebSocket;

const SHOTS = 'test-output';
const SITE = 'ui/dist';
const HAS_BROWSER = existsSync(process.env['PLAYWRIGHT_BROWSERS_PATH'] ?? '');
const logger = pino({ level: 'warn' });
const config = getConfig();
const env: EnvironmentConfiguration = { walletNetworkId: config.networkId, ...config };
const PASSPHRASE = 'Blue-Kettle-Sings-Loud-7';

// REQUIRE_BROWSER is set by devnet.py, so a missing browser can't turn into a silent skip there.
describe.skipIf(!HAS_BROWSER && !process.env['REQUIRE_BROWSER'])('The website', () => {
  let payer: MidnightWalletProvider, browser: Browser, server: Server, url: string;
  const wallets: MidnightWalletProvider[] = [];
  const complaints: string[] = [];
  let picture = false; // in WebKit the test tool puts its own style in the page for a picture, and our security policy blocks it
  const pages: Page[] = [];
  const sent: string[] = [];
  const organiserSecret = randomSecret(), secondSecret = randomSecret(), thirdSecret = randomSecret();

  /** A new person: their own browser and their own empty wallet. */
  async function person(): Promise<Page> {
    const wallet = await MidnightWalletProvider.build(logger, env, { kind: 'seed', value: randomBytes(32).toString('hex') });
    await wallet.start();
    await syncWallet(logger, wallet.wallet);
    wallets.push(wallet);
    const api = new DAppConnectorWalletAdapter(wallet as never, env) as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await context.exposeFunction('walletCall', (method: string, args: unknown[]) => api[method]!(...args));
    await context.addInitScript((networkId) => {
      const ask = (window as never as { walletCall: (m: string, a: unknown[]) => Promise<unknown> }).walletCall;
      const connected = Object.fromEntries(['getConfiguration', 'getShieldedAddresses', 'balanceUnsealedTransaction']
        .map((m) => [m, (...a: unknown[]) => ask(m, a)]));
      (window as never as { midnight: unknown }).midnight = { test: {
        name: 'Test wallet', rdns: 'test', icon: '', apiVersion: '4.1.0',
        connect: async (id: string) => { if (id !== networkId) throw new Error('wrong network'); return connected; },
      } };
    }, config.networkId);
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error' && !(picture && m.text().startsWith('Refused to apply a stylesheet'))) complaints.push(m.text()); });
    page.on('pageerror', (e) => complaints.push(String(e)));
    page.on('request', (r) => { if (r.url().endsWith('/api/pay')) sent.push((r.postDataJSON() as { tx: string }).tx); });
    page.setDefaultTimeout(60_000);
    pages.push(page);
    return page;
  }
  async function enter(page: Page, hash: string): Promise<void> {
    await page.goto(`${url}/${hash}`);
    await page.getByRole('button', { name: 'Connect wallet' }).click();
    await page.getByLabel('Passphrase').fill(PASSPHRASE);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await page.getByText('Where proofs are made').click();
    await page.getByLabel('A proof server on this computer').check();
  }
  async function shots(page: Page, name: string): Promise<void> {
    for (const [width, height] of [[390, 844], [1440, 900], [2560, 1440]] as const) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} at ${width} scrolls sideways`).toBeLessThanOrEqual(0);
      picture = true;
      await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true });
      await page.waitForTimeout(300);
      picture = false;
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  beforeAll(async () => {
    mkdirSync(SHOTS, { recursive: true });
    payer = await startWallet(logger, env, { network: 'local', role: 'BOB', faucet: '', syncTimeoutMs: 600_000 });
    const d = await deployContract(buildProviders(payer, zkConfigPath, config, { dbName: 'midnight-level-db/site', storeName: 'site', password: PASSPHRASE }) as Ledger9ContractProviders<Contract>, {
      compiledContract: CompiledMemberPassContract, privateStateId: 'deployer',
      initialPrivateState: createMemberPassPrivateState(), args: [[organiserSecret, secondSecret, thirdSecret].map((s) => pureCircuits.organiserKey(s))],
    }) as DeployedContract<Contract>;
    const contractAddress = d.deployTxData.public.contractAddress as string;
    server = createApp({
      logger, siteDir: SITE, limits: new Limits(1000, 1000), pay: createPayer(payer, contractAddress, MAX_FEE, tryOut(config, contractAddress)),
      settings: { networkId: config.networkId, contractAddress }, indexer: { http: config.indexer, ws: config.indexerWS }, reads: new Limits(100_000, 100_000),
      connect: ['http://127.0.0.1:6300'],
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await { chromium, firefox, webkit }[process.env['SITE_BROWSER'] ?? 'chromium']!.launch();
  }, 600_000);

  afterAll(async () => {
    for (const [i, p] of pages.entries()) await p.screenshot({ path: `${SHOTS}/last-${i}.png` }).catch(() => undefined);
    if (complaints.length) console.log('The browser complained:', complaints);
    await browser?.close();
    server?.close();
    for (const w of [...wallets, payer]) await w?.stop();
  });

  it('an organiser invites someone, who joins and checks in without paying', async () => {
    const [organiser, member, second] = await Promise.all([person(), person(), person()]);
    // Somebody makes the invite, a second organiser looks at it and agrees.
    const agree = async () => { await second.getByRole('button', { name: /Agree to: New invite/ }).click(); await second.getByText('The invite works now.').waitFor(); };
    await organiser.goto(url);
    await organiser.getByText('No events yet').waitFor();
    await shots(organiser, '1-first-visit');

    await enter(organiser, `#organiser=${Buffer.from(organiserSecret).toString('hex')}`);
    await organiser.getByRole('heading', { name: 'You are an organiser' }).waitFor();
    expect(new URL(organiser.url()).hash).toBe('');
    await organiser.getByLabel('New event').fill('Summer meetup');
    await organiser.getByRole('button', { name: 'Open event' }).click();
    await organiser.getByRole('heading', { name: 'Summer meetup' }).waitFor();
    await enter(second, `#organiser=${Buffer.from(secondSecret).toString('hex')}`);
    await organiser.getByRole('button', { name: 'Make an invite' }).click();
    await organiser.getByText('You asked. Now another organiser has to agree.').waitFor();
    const link = await organiser.getByLabel('Send this to one person').inputValue();
    await shots(organiser, '2-organiser');
    // Safari's engine drew this box white, with pale text nobody could read. No test noticed, only a look at the picture.
    expect(await organiser.getByLabel('Replace an organiser').evaluate((box) => getComputedStyle(box).appearance)).toBe('none');

    await enter(member, new URL(link).hash);
    await member.getByText('waiting for a second organiser').waitFor();
    expect(await member.getByRole('button', { name: 'Join' }).count()).toBe(0);
    await shots(second, '2-agree');
    await agree();
    await organiser.getByText('This invite works now').waitFor();
    await member.getByRole('button', { name: 'Join' }).click();
    await member.getByRole('heading', { name: 'You are a member' }).waitFor();
    expect(new URL(member.url()).hash).toBe('');
    await shots(member, '3-member');
    await member.getByRole('button', { name: 'Check in to Summer meetup' }).click();
    await member.getByText('one more stamp, with no name').waitFor();
    // By the time it says so, the button is gone. With a real wallet somebody pressed it twice.
    expect(await member.getByRole('button', { name: /Check in/ }).count()).toBe(0);
    await member.getByText('1 member checked in').waitFor();
    await shots(member, '4-checked-in');
    // The organiser sees that one member came, live, and no name anywhere.
    await organiser.getByText('1 member checked in').waitFor();

    // Coming back later still works, and still offers no second check in.
    await member.reload();
    await member.getByLabel('Passphrase').fill('Wrong-Kettle-Sings-Loud-7');
    await member.getByRole('button', { name: 'Unlock' }).click();
    await member.getByRole('alert').waitFor();
    await member.getByLabel('Passphrase').fill(PASSPHRASE);
    await member.getByRole('button', { name: 'Unlock' }).click();
    await member.getByText('You are in', { exact: true }).waitFor();
    expect(await member.getByRole('button', { name: /Check in/ }).count()).toBe(0);

    // Votes are counted by two organisers, so all three get ready first.
    const third = await person();
    await enter(third, `#organiser=${Buffer.from(thirdSecret).toString('hex')}`);
    expect(await organiser.getByLabel('New yes or no vote').count()).toBe(0);
    for (const p of [organiser, second, third]) {
      await p.getByRole('button', { name: 'Get ready to count' }).click();
      await p.getByText('You are ready to count votes.').waitFor();
    }
    // It takes three votes before anything is counted, so two organisers join as members too.
    for (const p of [organiser, second]) {
      await organiser.getByRole('button', { name: 'Make an invite' }).click();
      await organiser.getByText('You asked. Now another organiser has to agree.').waitFor();
      await agree();
      // They are connected already, so the link alone is enough.
      await p.goto(url + new URL(await organiser.getByLabel('Send this to one person').inputValue()).hash);
      await p.getByRole('button', { name: 'Join' }).click();
      await p.getByRole('heading', { name: 'You are a member' }).waitFor();
    }
    await organiser.getByLabel('New yes or no vote').fill('Pizza?');
    await organiser.getByLabel('Open for').selectOption('5');
    await organiser.getByRole('button', { name: 'Open vote' }).click();
    // The organiser sends the vote link to the other two first, and then to the group. Without it nobody can vote.
    await member.getByText('Open the vote link from your group first.').waitFor();
    expect(await member.getByRole('button', { name: 'Yes to Pizza?' }).count()).toBe(0);
    await organiser.getByRole('button', { name: 'Get the vote link of Pizza?' }).click();
    const voteLink = await organiser.getByLabel('Vote link of Pizza?').inputValue();
    expect(voteLink).toMatch(/#vote=[0-9a-f]{64}\.[0-9a-f]{64}$/);
    await shots(organiser, '6-vote-link');
    for (const p of [second, member]) {
      // One wrong number, like a server that shows other keys: the page says no.
      const hash = new URL(voteLink).hash, last = hash.at(-1) === '0' ? '1' : '0';
      await p.evaluate((h) => { location.hash = h; }, hash.slice(0, -1) + last);
      await p.getByText("This vote link doesn't fit the vote this page was shown.").waitFor();
      await p.evaluate((h) => { location.hash = h; }, hash);
      await p.getByRole('button', { name: 'Yes to Pizza?' }).waitFor();
    }
    await second.getByText('Your counting key is in this vote.').waitFor();
    // The third one looks too. If the server had put another key in their place, only their page could say so.
    await third.evaluate((h) => { location.hash = h; }, new URL(voteLink).hash);
    await third.getByText('Your counting key is in this vote.').waitFor();
    await shots(third, '6-third-looks');
    // All three at the same moment.
    await Promise.all(([[member, 'Yes'], [organiser, 'Yes'], [second, 'No']] as const).map(async ([p, answer]) => {
      await p.getByRole('button', { name: `${answer} to Pizza?` }).click();
      await p.getByText('You voted. That is all you have to do.').waitFor({ timeout: 100_000 });
      await p.getByText('Your sealed vote is on the public record').waitFor();
    }));
    await organiser.getByText('3 sealed votes').waitFor();
    await shots(member, '6-voted');
    // Five minutes, one spare, and one for the last votes. Then everybody who voted sees the same number, with their own vote in it.
    await organiser.getByRole('button', { name: 'Help count Pizza?' }).waitFor({ timeout: 540_000 });
    const numbers = await Promise.all([organiser, second, member].map(async (p) => { await p.getByText('Your vote is in there.').waitFor({ timeout: 60_000 }); return p.locator('.compare .number').textContent(); }));
    expect(numbers[0]).toMatch(/^(\d{4} ){7}\d{4}$/);
    expect(new Set(numbers).size).toBe(1);
    for (const p of [organiser, second, member]) await p.getByRole('button', { name: 'Hide this message' }).waitFor({ state: 'hidden', timeout: 10_000 }); // it covered the number on a phone
    await shots(organiser, '7-compare'); await shots(member, '7-compare-member');
    // Each of the two puts in the number the other one sent. With a wrong one nothing goes out.
    const numberIn = (p: typeof organiser) => p.getByLabel('Number another organiser sent you for Pizza?'), wrong = numbers[1]!.replace(/.$/, (d) => (d === '0' ? '1' : '0'));
    await numberIn(organiser).fill(wrong); await organiser.getByRole('button', { name: 'Help count Pizza?' }).click(); await organiser.getByText("That's not the number of the votes on your page").waitFor(); await shots(organiser, '7-wrong-number');
    await numberIn(organiser).fill(numbers[1]!); await organiser.getByRole('button', { name: 'Help count Pizza?' }).click();
    await organiser.getByText('Your part is in.').waitFor({ timeout: 150_000 });
    expect(await organiser.getByRole('button', { name: /Help count/ }).count()).toBe(0);
    await shots(organiser, '7-one-part');
    await numberIn(second).fill(numbers[0]!); await second.getByRole('button', { name: 'Help count Pizza?' }).click();
    await second.getByText('Counted. The total is on the public record.').waitFor({ timeout: 150_000 });
    // The member did nothing after voting, and sees the result.
    await member.getByText('Yes 2, no 1. The chain only takes the right total.').waitFor({ timeout: 150_000 });
    await shots(member, '7-counted');

    // Closing the event keeps the number.
    await organiser.getByRole('button', { name: 'Close Summer meetup' }).click();
    await member.getByText('1 member checked in. Closed').waitFor();

    // The organiser changes their mind. The member's own page notices by itself.
    await organiser.getByLabel('Remove a member').fill('not a link');
    await organiser.getByRole('button', { name: 'Remove', exact: true }).click();
    await organiser.getByText('Paste the whole invite link').waitFor();
    await organiser.getByLabel('Remove a member').fill(link);
    await organiser.getByRole('button', { name: 'Remove', exact: true }).click();
    await organiser.getByText('Waiting for another organiser').waitFor();
    await second.getByRole('button', { name: /Agree to: Remove/ }).waitFor();
    await shots(second, '8-asked');
    await second.getByRole('button', { name: /Agree to: Remove/ }).click();
    await second.getByText('They are no longer a member.').waitFor();
    const members = organiser.locator('dl div', { hasText: 'Members' }).locator('dd');
    await expect.poll(() => members.textContent(), { timeout: 60_000 }).toBe('2'); // who is in now, not who ever joined
    await shots(organiser, '5-removed');
    await member.getByRole('heading', { name: 'You are not a member yet' }).waitFor();

    // The third organiser's link got around. The other two put someone new in that seat.
    await member.getByText('Asked to become an organiser?').click();
    await member.getByRole('button', { name: 'Make my organiser code' }).click();
    const code = await member.getByLabel('Your organiser code').inputValue();
    await second.getByLabel('Replace an organiser').selectOption(Buffer.from(pureCircuits.organiserKey(thirdSecret)).toString('hex'));
    await second.getByLabel('Code of the new one').fill(code);
    await second.getByRole('button', { name: 'Replace', exact: true }).click();
    // The code comes from the new organiser, not from the record. A wrong one gets nowhere.
    const theirs = organiser.getByLabel('Paste the code the new organiser gave you'), agreeTo = organiser.getByRole('button', { name: /Agree to: Replace/ });
    await theirs.fill(code.slice(0, 63) + (code.endsWith('0') ? '1' : '0')); await agreeTo.click(); await organiser.getByText("That's not the code in this request").waitFor();
    await shots(organiser, '9-wrong-code');
    await theirs.fill(code); await agreeTo.click();
    await organiser.getByText('The new organiser is in.').waitFor();
    await member.getByRole('heading', { name: 'You are an organiser' }).waitFor();
    await shots(member, '9-new-organiser');
    expect(complaints).toEqual([]);
  }, 20 * 60_000);
  it('every call that left a browser ends on a full ten minutes, so the time does not say whose device it was', () => {
    expect(sent.length).toBeGreaterThan(1);
    for (const hex of sent) for (const i of Transaction.deserialize('signature', 'proof', 'binding', Uint8Array.from(Buffer.from(hex, 'hex'))).intents!.values()) expect(i.ttl.getTime() % 600_000).toBe(0);
  });
});
