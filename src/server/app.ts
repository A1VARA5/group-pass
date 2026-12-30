// The web server: the website, one public settings file, and the fee payer.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import type { Logger } from 'pino';
import { allowed, ask, known, live, Unreachable, type Indexer } from './indexer.js';
import { MAX_TX_BYTES, Refused, visitor, type Limits } from './rules.js';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
};
const MAX_WAITING = 20;
const BUSY = 'Very busy, please try again in a minute';

/** Every DUST coin is tied up in a payment that hasn't landed yet, or the wallet really is empty. The log says which wallet error it was. */
function outOfCoins(error: unknown, deep = 0): boolean {
  if (!error || typeof error !== 'object' || deep > 8) return false;
  const { message, cause, failure, defect } = error as Record<string, unknown>;
  return /insufficient funds/i.test(String(message ?? '')) || [cause, failure, defect].some((e) => outOfCoins(e, deep + 1));
}

export type AppOptions = {
  logger: Logger;
  limits: Limits;
  /** Checks and pays for one transaction. Throws Refused for anything we don't pay for. */
  pay: (tx: Uint8Array) => Promise<string>;
  /** Told to the website. Public. */
  settings: { networkId: string; contractAddress: string };
  /** Never sent to a visitor: on some networks our key is in it. */
  indexer: Indexer;
  /** How often a visitor may read the chain through us. */
  reads: Limits;
  /** Pages with live updates open at the same time. */
  maxLive?: number;
  /** The only other addresses the page may talk to. */
  connect: string[];
  siteDir?: string;
  /** True only behind a proxy of ours that sets X-Forwarded-For. Otherwise anyone could fake their address. */
  behindProxy?: boolean;
};

function readBody(req: IncomingMessage, max: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (part: Buffer) => {
      size += part.length;
      if (size > max) { req.pause(); reject(new Refused('Too big', 413)); } else parts.push(part);
    });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

function txFrom(body: string): Uint8Array {
  let tx: unknown;
  try { tx = (JSON.parse(body) as { tx?: unknown } | null)?.tx; } catch { /* refused below */ }
  if (typeof tx !== 'string' || tx.length === 0 || tx.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(tx)) throw new Refused('Not a transaction');
  return Uint8Array.from(Buffer.from(tx, 'hex'));
}

export function createApp({ logger, limits, pay, settings, connect, indexer, reads, maxLive = 300, siteDir, behindProxy = false }: AppOptions): Server {
  // Every file is listed at the start, so a request can only ever name one of these.
  const site = new Map<string, Buffer>();
  if (siteDir && existsSync(siteDir)) {
    for (const f of readdirSync(siteDir, { recursive: true, withFileTypes: true })) {
      if (!f.isFile()) continue;
      const full = join(f.parentPath, f.name);
      site.set('/' + relative(siteDir, full).split(sep).join('/'), readFileSync(full));
    }
  }
  const headers = {
    'content-security-policy': `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' ${connect.join(' ')}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'strict-transport-security': 'max-age=31536000',
  };
  const send = (res: ServerResponse, status: number, body: unknown) => {
    if (res.headersSent) return;
    res.writeHead(status, { ...headers, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
  };

  // One payment at a time: two at once could pick the same DUST.
  let waiting = 0;
  let line: Promise<unknown> = Promise.resolve();
  const inLine = <T>(job: () => Promise<T>): Promise<T> => {
    if (waiting >= MAX_WAITING) throw new Refused(BUSY, 503);
    waiting++;
    const mine = line.then(job).finally(() => { waiting--; });
    line = mine.catch(() => undefined);
    return mine;
  };

  const who = (req: IncomingMessage) => {
    const forwarded = behindProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim() : undefined;
    return visitor(forwarded || req.socket.remoteAddress || 'unknown');
  };
  // Other websites can't send JSON here without asking first, and we never say yes.
  const jsonOnly = (req: IncomingMessage) => { if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new Refused('Send JSON', 415); };
  const questions = known();

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '/').split('?')[0]!;
    if (path === '/api/settings' && req.method === 'GET') return send(res, 200, settings);
    if (path === '/api/pay' && req.method === 'POST') {
      jsonOnly(req);
      limits.take(who(req));
      const tx = txFrom(await readBody(req, MAX_TX_BYTES * 2 + 100));
      return send(res, 200, { txId: await inLine(() => pay(tx)) });
    }
    if (path === '/api/indexer' && req.method === 'POST') {
      jsonOnly(req);
      reads.take(who(req));
      const body = await readBody(req, 16_000);
      let asked: unknown;
      try { asked = JSON.parse(body); } catch { throw new Refused('Not a question this page asks'); }
      return send(res, 200, await ask(indexer, allowed(asked, settings.contractAddress, questions)));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new Refused('Not found', 404);
    const file = path === '/' ? '/index.html' : path;
    const content = site.get(file);
    if (!content) throw new Refused('Not found', 404);
    res.writeHead(200, {
      ...headers, 'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': file.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    }).end(req.method === 'HEAD' ? undefined : content);
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      if (e instanceof Refused) {
        if (e.status === 413) res.setHeader('connection', 'close');
        return send(res, e.status, { error: e.message });
      }
      if (e instanceof Unreachable) {
        logger.warn({ kind: e.message }, 'the indexer did not answer');
        return send(res, 502, { error: 'The network is not answering right now' });
      }
      // The visitor gets a plain sentence, the details stay here.
      logger.error({ err: e }, 'payment failed');
      if (outOfCoins(e)) return send(res, 503, { error: BUSY });
      send(res, 502, { error: 'The network did not accept this. Nothing was charged to you.' });
    });
  });
  live(server, { indexer, contractAddress: settings.contractAddress, questions, logger, maxLive, enter: (req) => reads.take(who(req)) });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  return server;
}
