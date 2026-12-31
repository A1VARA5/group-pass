// Lets the page read the chain through us. On Preprod and Mainnet the indexer's
// address contains our key, so the page must never see it. This is not an open
// door either: only the library's own questions, and only about our contract.
import { readFileSync } from 'node:fs';
import type { IncomingMessage, Server } from 'node:http';
import { createRequire } from 'node:module';
import type { Duplex } from 'node:stream';
import type { Logger } from 'pino';
import { WebSocket, WebSocketServer } from 'ws';
import { BLOCK_TIME } from '../../contract/block-time.js';
import { Refused } from './rules.js';

export type Indexer = { http: string; ws: string };
export type Question = { operationName: string; query: string; variables: Record<string, unknown> };
const MAX_QUESTION = 16_000;
const MAX_UNREAD = 8_000_000;

/** The same question can come with other spacing, and Apollo adds __typename. */
const shape = (query: string) => query.replace(/__typename|[\s,]+/g, '');

/** Every question the official library can ask, read from the installed version, and one of ours. */
export function known(): Set<string> {
  const file = createRequire(import.meta.url).resolve('@midnightntwrk/midnight-js-indexer-public-data-provider');
  const found = [...readFileSync(file, 'utf8').matchAll(/\bgql\(`([^`]+)`\)/g)].map((m) => shape(m[1]!));
  if (found.length === 0) throw new Error('No questions found in the indexer library, its layout changed');
  return new Set([...found, shape(BLOCK_TIME)]);
}

/** Gives back a clean copy with nothing extra in it. */
export function allowed(asked: unknown, contractAddress: string, questions: Set<string>): Question {
  const { operationName, query, variables } = (asked ?? {}) as Record<string, unknown>;
  if (typeof query !== 'string' || !questions.has(shape(query))) throw new Refused('Not a question this page asks', 403);
  const { address, offset } = (variables ?? {}) as Record<string, unknown>;
  // Asked of the squeezed text, because `$ address` means the same to the indexer as `$address`.
  if ((address !== undefined || shape(query).includes('$address')) && address !== contractAddress) throw new Refused('Only our own contract can be read here', 403);
  return { operationName: String(operationName), query, variables: { ...(address === undefined ? {} : { address }), ...(offset === undefined ? {} : { offset }) } };
}

/** Errors can have the address in them, and the address has the key. So only the kind of error is kept. */
export async function ask(indexer: Indexer, question: Question): Promise<unknown> {
  try {
    const r = await fetch(indexer.http, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(question),
      redirect: 'error', signal: AbortSignal.timeout(20_000),
    });
    if (r.ok) return await r.json();
    throw new Error(`it said ${r.status}`);
  } catch (e) {
    throw new Unreachable(e instanceof Error && e.message.startsWith('it said') ? e.message : (e as Error).name);
  }
}
export class Unreachable extends Error {}

/** Live updates. Every message from the page is checked, everything from the indexer goes straight back. */
export function live(server: Server, o: { indexer: Indexer; contractAddress: string; questions: Set<string>; logger: Logger; maxLive: number; enter: (req: IncomingMessage) => void }): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_QUESTION, handleProtocols: () => 'graphql-transport-ws' });
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    try {
      if (req.url !== '/api/indexer/ws') throw new Refused('Not found', 404);
      // A browser always says which site is asking. Other sites don't get to use our key.
      if (originHost(req) !== req.headers.host) throw new Refused('Other sites can\'t use this', 403);
      if (wss.clients.size >= o.maxLive) throw new Refused('Very busy, please try again in a minute', 503);
      o.enter(req);
    } catch (e) {
      const status = e instanceof Refused ? e.status : 500;
      return void socket.end(`HTTP/1.1 ${status} No\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
    }
    wss.handleUpgrade(req, socket, head, (page) => {
      const up = new WebSocket(o.indexer.ws, 'graphql-transport-ws', { handshakeTimeout: 15_000, followRedirects: false });
      const early: string[] = [];
      const end = () => { page.close(1011); setTimeout(() => page.terminate(), 2_000).unref(); up.terminate(); };
      page.on('message', (data) => {
        try {
          const text = clean(String(data), o.contractAddress, o.questions);
          if (JSON.parse(text).type === 'subscribe') o.enter(req); // one line could ask without end otherwise
          if (up.readyState === WebSocket.OPEN) up.send(text);
          else if (early.push(text) > 20) end();
        } catch { end(); }
      });
      up.on('open', () => { for (const text of early.splice(0)) up.send(text); });
      up.on('message', (data) => { if (page.bufferedAmount > MAX_UNREAD) end(); else page.send(String(data)); });
      up.on('error', (e) => { o.logger.warn({ kind: (e as NodeJS.ErrnoException).code ?? e.name }, 'the live indexer connection failed'); end(); });
      up.on('close', end);
      page.on('error', end);
      page.on('close', end);
    });
  });
}

function originHost(req: IncomingMessage): string | undefined {
  try { return new URL(req.headers.origin ?? '').host; } catch { return undefined; }
}

/** One message of the graphql-transport-ws protocol, rebuilt from only the parts we know. */
export function clean(text: string, contractAddress: string, questions: Set<string>): string {
  const m = JSON.parse(text) as { type?: unknown; id?: unknown; payload?: unknown };
  if (m.type === 'subscribe') return JSON.stringify({ id: String(m.id), type: 'subscribe', payload: allowed(m.payload, contractAddress, questions) });
  if (m.type === 'complete') return JSON.stringify({ id: String(m.id), type: 'complete' });
  if (m.type === 'connection_init' || m.type === 'ping' || m.type === 'pong') return JSON.stringify({ type: m.type });
  throw new Refused('Not a message this page sends');
}
