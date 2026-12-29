// Small rules the page needs. No network and no wallet in here.
import { pureCircuits, type Ledger, type MemberPassPrivateState } from "../midnight/contract";

export type Settings = { networkId: string; contractAddress: string };

/** The page reads the chain through our own server, which keeps the key. */
export const indexerAt = (origin: string) => ({ http: `${origin}/api/indexer`, ws: `${origin.replace(/^http/, "ws")}/api/indexer/ws` });

/** Event names live on the chain as 32 bytes, so that is the most they can be. */
export function eventId(name: string): Uint8Array {
  const clean = name.normalize("NFC").trim();
  const bytes = new TextEncoder().encode(clean);
  if (bytes.length === 0) throw new Error("Give the event a name");
  if (bytes.length > 32) throw new Error("That name is too long, keep it under 32 letters");
  if (/\p{C}/u.test(clean)) throw new Error("That name has hidden characters in it");
  const id = new Uint8Array(32);
  id.set(bytes);
  return id;
}

/** Anyone can call the contract with strange bytes, so hidden characters are never shown. */
export function eventName(id: Uint8Array): string {
  const end = id.indexOf(0);
  const text = new TextDecoder().decode(end < 0 ? id : id.subarray(0, end)).replace(/\p{C}/gu, "").trim();
  return text || "Unnamed event";
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));

/** The secret goes after the #, the one part of a link a browser never sends to a server. */
export const inviteLink = (origin: string, code: Uint8Array) => `${origin}/#invite=${hex(code)}`;

export function readLink(hash: string): { inviteCode?: Uint8Array; organiserSecret?: Uint8Array } {
  const found = /^#(invite|organiser)=([0-9a-f]{64})$/i.exec(hash);
  if (!found) return {};
  return found[1]!.toLowerCase() === "invite" ? { inviteCode: unhex(found[2]!) } : { organiserSecret: unhex(found[2]!) };
}

/** What the organiser pastes to remove someone: the invite link they once sent. */
export function inviteFrom(pasted: string): Uint8Array {
  const at = pasted.indexOf("#");
  const code = at < 0 ? undefined : readLink(pasted.slice(at).trim()).inviteCode;
  if (!code) throw new Error("Paste the whole invite link you sent them");
  return code;
}

export type Me = { member: boolean; organiser: boolean; inviteWorks: boolean };

export function whoAmI(state: MemberPassPrivateState, l: Ledger): Me {
  const same = (a: Uint8Array, b: Uint8Array) => hex(a) === hex(b);
  return {
    member: l.members.findPathForLeaf(pureCircuits.envelopeFor(state.secret, state.randomness)) !== undefined,
    organiser: state.organiserSecret !== undefined && same(pureCircuits.organiserKey(state.organiserSecret), l.organiser),
    inviteWorks: state.inviteCode !== undefined && l.invites.member(pureCircuits.inviteHash(state.inviteCode)),
  };
}

export const checkedIn = (state: MemberPassPrivateState, id: Uint8Array, l: Ledger) =>
  l.usedPasses.member(pureCircuits.stampFor(state.secret, id));

export const COUNTING_SECONDS = 172_800n; // the contract gives everyone two days

export type VoteRow = { id: Uint8Array; key: string; question: string; ends: bigint; sealed: bigint; yes: bigint; no: bigint; phase: "open" | "counting" | "done" };
export const votes = (l: Ledger, now = Date.now()): VoteRow[] => {
  const t = BigInt(Math.floor(now / 1000));
  return [...l.votes].map(([id, ends]): VoteRow => ({
    id, key: hex(id), question: eventName(id), ends,
    sealed: l.sealedVotes.lookup(id).read(), yes: l.yes.lookup(id).read(), no: l.no.lookup(id).read(),
    phase: t < ends ? "open" : t < ends + COUNTING_SECONDS ? "counting" : "done",
  })).sort((a, b) => (a.ends < b.ends ? 1 : a.ends > b.ends ? -1 : a.question.localeCompare(b.question)));
};

/** What I voted, if my ballot is still waiting. Only my own secret can open it, so nothing extra is stored. */
export function myVote(state: MemberPassPrivateState, id: Uint8Array, contractAddress: string, l: Ledger): boolean | undefined {
  const group = unhex(contractAddress);
  const mark = pureCircuits.ballotFor(state.secret, id, group);
  if (!l.ballots.member(mark)) return undefined;
  const sealed = hex(l.ballots.lookup(mark)), salt = pureCircuits.saltFor(state.secret, id, group);
  return [true, false].find((answer) => hex(pureCircuits.sealFor(answer, salt)) === sealed);
}

export const when = (seconds: bigint) => new Date(Number(seconds) * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

export type EventRow = { id: Uint8Array; key: string; name: string; count: bigint };
export const events = (l: Ledger): EventRow[] =>
  [...l.events].map((id) => ({ id, key: hex(id), name: eventName(id), count: l.checkIns.lookup(id).read() })).sort((a, b) => a.name.localeCompare(b.name));

// Only sentences written for people reach the page. Everything else becomes one plain line.
const KNOWN = [
  "Only the organiser can do this", "This invite already exists", "This event already exists",
  "This invite is not valid or was already used", "There is no such event", "You are not a member",
  "You already checked in to this event", "This vote already exists", "There is no such vote", "Voting is over", "Voting is still open", "Counting is over",
  "You already voted", "There is no vote of yours to count", "That is not what you voted", "That end is in the past", "That end is too far away", "You need an invite", "Nobody joined with this invite", "Someone already joined with this invite", "Paste the whole invite link you sent them", "You are not the organiser",
  "Too many tries, please wait an hour", "The free limit for today is used up", "Very busy, please try again in a minute",
  "This took too long, please try again", "The network did not accept this. Nothing was charged to you.",
];

export function plainReason(error: unknown): string {
  const all: string[] = [];
  for (let e: unknown = error, i = 0; e && i < 8; i++) {
    const { message, reason, cause } = e as { message?: unknown; reason?: unknown; cause?: unknown };
    all.push(String(message ?? ""), String(reason ?? ""));
    e = cause;
  }
  const text = all.join("\n");
  const known = KNOWN.find((k) => text.includes(k));
  if (known) return known;
  if (/reject|denied|declin|cancel/i.test(text)) return "You said no in your wallet, so nothing happened.";
  if (/6300|proof server|prov(e|ing)/i.test(text)) return "The proof could not be made. Check the setting under Where proofs are made.";
  return "That did not work. Check your connection and try again.";
}
