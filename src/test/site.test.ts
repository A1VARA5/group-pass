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
import pino from 'pino';
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { CompiledMemberPassContract, pureCircuits, zkConfigPath, type Contract } from '../../contract/index.js';
import { createMemberPassPrivateState, randomSecret } from '../../contract/witnesses.js';
import { getConfig } from '../config.js';
import { buildProviders } from '../providers.js';
import { createApp } from '../server/app.js';
import { createPayer } from '../server/payer.js';
import { Limits, MAX_FEE } from '../server/rules.js';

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
  const pages: Page[] = [];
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
    page.on('console', (m) => { if (m.type() === 'error') complaints.push(m.text()); });
    page.on('pageerror', (e) => complaints.push(String(e)));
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
      await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true });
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
      logger, siteDir: SITE, limits: new Limits(1000, 1000), pay: createPayer(payer, contractAddress, MAX_FEE),
      settings: { networkId: config.networkId, contractAddress }, indexer: { http: config.indexer, ws: config.indexerWS }, reads: new Limits(100_000, 100_000),
      connect: ['http://127.0.0.1:6300'],
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch();
  }, 600_000);

  afterAll(async () => {
    for (const [i, p] of pages.entries()) await p.screenshot({ path: `${SHOTS}/last-${i}.png` }).catch(() => undefined);
    if (complaints.length) console.log('The browser complained:', complaints);
    await browser?.close();
    server?.close();
    for (const w of [...wallets, payer]) await w?.stop();
  });

  it('an organiser invites someone, who joins and checks in without paying', async () => {
    const [organiser, member] = await Promise.all([person(), person()]);
    await organiser.goto(url);
    await organiser.getByText('No events yet').waitFor();
    await shots(organiser, '1-first-visit');

    await enter(organiser, `#organiser=${Buffer.from(organiserSecret).toString('hex')}`);
    await organiser.getByRole('heading', { name: 'You are an organiser' }).waitFor();
    expect(new URL(organiser.url()).hash).toBe('');
    await organiser.getByLabel('New event').fill('Summer meetup');
    await organiser.getByRole('button', { name: 'Open event' }).click();
    await organiser.getByRole('heading', { name: 'Summer meetup' }).waitFor();
    await organiser.getByRole('button', { name: 'Make an invite' }).click();
    const link = await organiser.getByLabel('Send this to one person').inputValue();
    await shots(organiser, '2-organiser');

    await enter(member, new URL(link).hash);
    await member.getByRole('button', { name: 'Join' }).click();
    await member.getByRole('heading', { name: 'You are a member' }).waitFor();
    expect(new URL(member.url()).hash).toBe('');
    await shots(member, '3-member');
    await member.getByRole('button', { name: 'Check in to Summer meetup' }).click();
    await member.getByText('one more stamp, with no name').waitFor();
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

    // A quick vote: sealed while it runs, counted afterwards.
    await organiser.getByLabel('New yes or no vote').fill('Pizza?');
    await organiser.getByLabel('Open for').selectOption('2');
    await organiser.getByRole('button', { name: 'Open vote' }).click();
    await member.getByRole('button', { name: 'Yes to Pizza?' }).click();
    await member.getByText('You voted yes').waitFor();
    await organiser.getByText('1 sealed vote.').waitFor();
    await shots(member, '6-voted');
    await member.getByRole('button', { name: 'Count my yes to Pizza?' }).click({ timeout: 180_000 });
    await organiser.getByText('Yes 1, no 0. 1 of 1 counted.').waitFor();
    await shots(organiser, '7-counted');

    // The organiser changes their mind. The member's own page notices by itself.
    await organiser.getByLabel('Remove a member').fill('not a link');
    await organiser.getByRole('button', { name: 'Remove', exact: true }).click();
    await organiser.getByText('Paste the whole invite link').waitFor();
    await organiser.getByLabel('Remove a member').fill(link);
    await organiser.getByRole('button', { name: 'Remove', exact: true }).click();
    await organiser.getByText('Waiting for another organiser').waitFor();
    const second = await person();
    await enter(second, `#organiser=${Buffer.from(secondSecret).toString('hex')}`);
    await second.getByRole('button', { name: /Agree to: Remove/ }).waitFor();
    await shots(second, '8-asked');
    await second.getByRole('button', { name: /Agree to: Remove/ }).click();
    await second.getByText('They are no longer a member.').waitFor();
    const members = organiser.locator('dl div', { hasText: 'Members' }).locator('dd');
    await expect.poll(() => members.textContent(), { timeout: 60_000 }).toBe('0'); // who is in now, not who ever joined
    await shots(organiser, '5-removed');
    await member.getByRole('heading', { name: 'You are not a member yet' }).waitFor();

    // The third organiser's link got around. The other two put someone new in that seat.
    await member.getByText('Asked to become an organiser?').click();
    await member.getByRole('button', { name: 'Make my organiser code' }).click();
    const code = await member.getByLabel('Your organiser code').inputValue();
    await second.getByLabel('Replace an organiser').selectOption(Buffer.from(pureCircuits.organiserKey(thirdSecret)).toString('hex'));
    await second.getByLabel('Code of the new one').fill(code);
    await second.getByRole('button', { name: 'Replace', exact: true }).click();
    await organiser.getByRole('button', { name: /Agree to: Replace/ }).click();
    await organiser.getByText('The new organiser is in.').waitFor();
    await member.getByRole('heading', { name: 'You are an organiser' }).waitFor();
    await shots(member, '9-new-organiser');
    expect(complaints).toEqual([]);
  });
});
