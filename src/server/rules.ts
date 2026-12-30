// What the fee payer agrees to pay for. Everything not on this list is refused.
import type { ContractAction, LedgerParameters, Proofish, Bindingish, Signaturish, Transaction } from '@midnightntwrk/midnight-js-protocol/v9';

export const CIRCUITS = ['invite', 'setEvent', 'join', 'checkIn', 'remove', 'openVote', 'cast', 'helpCount', 'swapOrganiser', 'getReady'] as const;
export const MAX_TX_BYTES = 64 * 1024;

/** 10 DUST. Our calls cost 1.7 to 2.1 (30 December 2026), and the price moves a little with every block. */
export const MAX_FEE = 10n ** 16n;
export const LONGEST_MS = 2 * 3_600_000;

export class Refused extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

type Tx = Pick<Transaction<Signaturish, Proofish, Bindingish>, 'rewards' | 'intents' | 'guaranteedOffer' | 'fallibleOffer' | 'fees'>;
export type Rules = { contractAddress: string; maxFee: bigint; params: LedgerParameters; now?: Date };

/** Throws unless this is exactly one call to one of our circuits, moving no money. */
export function mustBeOurs(tx: Tx, { contractAddress, maxFee, params, now = new Date() }: Rules): void {
  const intents = [...(tx.intents?.values() ?? [])];
  const actions = intents.flatMap((i) => i.actions as ContractAction<Proofish>[]);
  const call = actions[0];
  if (intents.length !== 1 || actions.length !== 1 || call === undefined || tx.rewards) throw new Refused('Only a single call is paid for');
  const name = !('entryPoint' in call) ? '' : typeof call.entryPoint === 'string' ? call.entryPoint : new TextDecoder().decode(call.entryPoint);
  if (call.address !== contractAddress || !(CIRCUITS as readonly string[]).includes(name)) throw new Refused('Only calls to the member pass are paid for');
  const [intent] = intents;
  if (tx.guaranteedOffer || tx.fallibleOffer?.size || intent!.guaranteedUnshieldedOffer || intent!.fallibleUnshieldedOffer || intent!.dustActions)
    throw new Refused('Calls that move tokens are not paid for');
  if (intent!.ttl <= now) throw new Refused('This took too long, please try again');
  if (intent!.ttl.getTime() > now.getTime() + LONGEST_MS) throw new Refused('This call stays valid for too long');
  let fee: bigint;
  // `true` also asks whether the network can check it fast enough for its size. It throws when not, and then nothing is paid yet.
  try { fee = tx.fees(params, true); } catch (e) { throw new Refused(`The network would not take this call: ${String(e).slice(0, 120)}`); }
  if (fee > maxFee) throw new Refused('This call costs too much');
}

/**
 * A call that landed, or might have, is never paid for again. Sending it again
 * would make the wallet reserve fee money until it expires, so five repeats could
 * stop us paying for anyone. Seen on a real chain on 29 December 2026.
 * A call that surely did not land is forgotten, so the real person can try again.
 */
export class Seen {
  private readonly until = new Map<string, number>();
  constructor(private readonly clock = () => Date.now()) {}
  add(id: string): void {
    const now = this.clock();
    for (const [old, end] of this.until) { if (end > now) break; this.until.delete(old); }
    if (this.until.has(id)) throw new Refused('This was already sent', 409);
    this.until.set(id, now + LONGEST_MS);
  }
  forget(id: string): void { this.until.delete(id); }
}

/** One home connection gets a whole IPv6 /64, so count that as one visitor. */
export const visitor = (ip: string): string => {
  const v4 = ip.replace(/^::ffff:/, '');
  if (!v4.includes(':')) return v4;
  const [head = '', tail] = v4.split('::');
  const left = head.split(':').filter(Boolean);
  const right = tail === undefined ? [] : tail.split(':').filter(Boolean);
  return [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right].slice(0, 4).join(':') + '::/64';
};

/** Counts per visitor per hour and for everyone per day. Kept in memory only: no list of who came. */
export class Limits {
  private hour = -1;
  private day = -1;
  private people = new Map<string, number>();
  private total = 0;
  constructor(readonly perVisitor: number, readonly perDay: number, private readonly clock = () => Date.now()) {}

  take(who: string): void {
    const hour = Math.floor(this.clock() / 3_600_000);
    if (hour !== this.hour) { this.hour = hour; this.people.clear(); }
    if (Math.floor(hour / 24) !== this.day) { this.day = Math.floor(hour / 24); this.total = 0; }
    const used = this.people.get(who) ?? 0;
    if (used >= this.perVisitor) throw new Refused('Too many tries, please wait an hour', 429);
    if (this.total >= this.perDay) throw new Refused('The free limit for today is used up', 429);
    this.people.set(who, used + 1);
    this.total++;
  }

  /** For a call that cost us nothing. The visitor's own count stays, but strangers can't use up everybody's day with junk. */
  nothingSpent(): void { this.total = Math.max(0, this.total - 1); }

  /** For a try that failed because we were busy. */
  giveBack(who: string): void {
    const used = this.people.get(who) ?? 0;
    if (used < 1) return;
    this.people.set(who, used - 1);
    this.total = Math.max(0, this.total - 1);
  }
}
