// The page reads the chain through our server. Attacked here with a fake indexer that has a key in its address.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { BLOCK_TIME } from '../../contract/block-time.js';
import { createApp, type AppOptions } from '../server/app.js';
import { allowed, clean, known } from '../server/indexer.js';
import { Limits } from '../server/rules.js';

const OURS = 'aa'.repeat(32), OTHER = 'bb'.repeat(32), KEY = 'preprodSECRETkey';
const query = 'query CONTRACT_STATE_QUERY($address: HexEncoded!, $offset: BlockOffset) { block(offset: $offset) { __typename protocolVersion } contract(address: $address, offset: $offset) { __typename state } }';
const HEAD = 'query HEAD_PROTOCOL_VERSION_QUERY { block { protocolVersion __typename } }';
const SUB = known();
const logs: string[] = [];
let up: Server, seen: { url: string; body: any }[], wsSeen: string[], app: Server, url: string, status: number;
const port = (s: Server) => (s.address() as AddressInfo).port;
const listen = (s: Server) => new Promise<void>((r) => s.listen(0, '127.0.0.1', r));

async function start(over: Partial<AppOptions> = {}) {
  app?.close();
  app = createApp({
    logger: pino({ level: 'trace' }, { write: (l: string) => void logs.push(l) }), limits: new Limits(5, 100), reads: new Limits(5, 100), pay: async () => 'x', connect: [],
    indexer: { http: `http://127.0.0.1:${port(up)}/v0?project_id=${KEY}`, ws: `ws://127.0.0.1:${port(up)}/v0/ws?project_id=${KEY}` },
    settings: { networkId: 'preprod', contractAddress: OURS }, ...over,
  });
  await listen(app);
  url = `http://127.0.0.1:${port(app)}`;
}
beforeEach(async () => {
  seen = []; wsSeen = []; logs.length = 0; status = 200;
  up = createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }).on('end', () => { seen.push({ url: req.url!, body: JSON.parse(b) }); res.writeHead(status).end('{"data":{"ok":1}}'); }); });
  new WebSocketServer({ server: up }).on('connection', (s) => s.on('message', (d) => { wsSeen.push(String(d)); s.send(`{"echo":${String(d)}}`); }));
  await listen(up);
  await start();
});
afterEach(() => { app.close(); up.close(); });
const post = (body: unknown, headers = {}) => fetch(`${url}/api/indexer`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const dial = (origin = url, path = '/api/indexer/ws') => new Promise<WebSocket | number>((r) => {
  const s = new WebSocket(url.replace('http', 'ws') + path, 'graphql-transport-ws', { origin });
  s.on('open', () => r(s)).on('unexpected-response', (_q, res) => r(res.statusCode!)).on('error', () => undefined);
});

it('passes on what the page asks, and nothing extra', async () => {
  const r = await post({ operationName: 'CONTRACT_STATE_QUERY', query, variables: { address: OURS, more: 1 }, extensions: { x: 1 } });
  expect(await r.json()).toEqual({ data: { ok: 1 } });
  expect(seen[0]!.url).toContain(KEY);
  expect(seen[0]!.body).toEqual({ operationName: 'CONTRACT_STATE_QUERY', query, variables: { address: OURS } });
});

it('passes on the one question of our own, and no other', async () => {
  expect((await post({ operationName: 'BLOCK_TIME_QUERY', query: BLOCK_TIME, variables: {} })).status).toBe(200);
  expect(seen.at(-1)!.body).toEqual({ operationName: 'BLOCK_TIME_QUERY', query: BLOCK_TIME, variables: {} });
  expect((await post({ query: BLOCK_TIME.replace('timestamp', 'timestamp hash') })).status).toBe(403);
});

it('the key never reaches a visitor or a log, also when the indexer fails', async () => {
  const answers = [await (await fetch(`${url}/api/settings`)).text()];
  status = 500;
  const r = await post({ query: HEAD }); expect(r.status).toBe(502); answers.push(await r.text());
  up.closeAllConnections(); await new Promise((done) => up.close(done));
  answers.push(await (await post({ query: HEAD })).text());
  const s = await dial() as WebSocket;
  await new Promise((done) => s.on('close', done));
  expect(answers.join('') + logs.join('')).not.toContain(KEY);
  expect(logs.join('')).toContain('live indexer connection failed');
});

it.each([
  ['a question of their own', { query: 'query X { transactions { raw } }' }],
  ['a known one with a second question behind it', { query: `${HEAD} query X { transactions { raw } }` }],
  ['another contract', { query, variables: { address: OTHER } }],
  ['no contract', { query }],
  ['a list', [{ query: HEAD }]],
  ['nothing', 'null'],
])('not %s', async (_n, body) => {
  expect((await post(body)).status).toBe(403);
  expect(seen).toHaveLength(0);
});

it('not junk, and not huge', async () => {
  expect((await post('{')).status).toBe(400);
  expect((await post('x'.repeat(20_000))).status).toBe(413);
  expect((await post({ query: HEAD }, { 'content-type': 'text/plain' })).status).toBe(415);
  expect(seen).toHaveLength(0);
});

it('one visitor can\'t use up everything', async () => {
  for (let i = 0; i < 5; i++) expect((await post({ query: HEAD })).status).toBe(200);
  expect((await post({ query: HEAD })).status).toBe(429);
  expect(await dial()).toBe(429);
});

it('live updates go through, checked', async () => {
  const s = await dial() as WebSocket;
  const answer = new Promise((r) => s.once('message', (d) => r(JSON.parse(String(d)))));
  s.send(JSON.stringify({ type: 'connection_init', payload: { x: 1 } }));
  expect(await answer).toEqual({ echo: { type: 'connection_init' } });
  s.send(JSON.stringify({ id: '1', type: 'subscribe', payload: { query, variables: { address: OTHER } } }));
  await new Promise((r) => s.on('close', r));
  expect(wsSeen).toHaveLength(1);
});

it('every live question counts, not only opening the line', async () => {
  const s = await dial() as WebSocket, closed = new Promise((r) => s.on('close', r));
  for (let id = 0; id < 20; id++) s.send(JSON.stringify({ id: String(id), type: 'subscribe', payload: { query, variables: { address: OURS } } }));
  await closed;
  expect(wsSeen.length).toBeLessThan(5); // five reads an hour here, and opening the line was one
  expect(await dial()).toBe(429);
});

it('live updates: only our own page, only so many, only that address', async () => {
  expect(await dial('https://evil.example')).toBe(403);
  expect(await dial(url, '/other')).toBe(404);
  await start({ maxLive: 1 });
  const s = await dial() as WebSocket;
  expect(await dial()).toBe(503);
  s.terminate();
});

it.each(['$ address', '$\n address', '$,address'])('another contract does not get in by writing %j', async (name) => {
  const body = { query: query.replaceAll('$address', name), variables: { address: OTHER } };
  expect((await post(body)).status).toBe(403);
  expect(seen).toHaveLength(0);
  expect(() => clean(JSON.stringify({ id: '1', type: 'subscribe', payload: body }), OURS, SUB)).toThrow('Only our own contract');
});

it('the rules themselves', () => {
  expect(SUB.size).toBeGreaterThan(8);
  expect(() => allowed({ query: 'x' }, OURS, SUB)).toThrow('Not a question');
  expect(() => clean('{"type":"next"}', OURS, SUB)).toThrow('Not a message');
  expect(clean('{"type":"complete","id":"1","x":2}', OURS, SUB)).toBe('{"id":"1","type":"complete"}');
});
