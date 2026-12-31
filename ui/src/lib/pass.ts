// Small rules the page needs. No network and no wallet in here.
import { everything, LOST, PROOFS_FULL } from "./again";
import { activeOrganiserSecret, CHANGED, FEWEST, keysFit, keysMark, pureCircuits, secretBehind, SWAPPED, type Ledger, type MemberPassPrivateState } from "../midnight/contract";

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

/** For the group chat: the vote and a fingerprint of its counting keys. Our server never sees it, so it can't show other keys without the page noticing. */
export const voteLink = (origin: string, id: Uint8Array, l: Ledger) => `${origin}/#vote=${hex(id)}.${keysMark(id, l.votes.lookup(id).keys)}`;
/** What this person can do with an open vote. "changed": the record shows other keys than the link had. */
export const linkState = (state: MemberPassPrivateState, id: Uint8Array, l: Ledger): "none" | "fits" | "changed" => {
  const mark = state.voteKeys?.[hex(id)];
  return mark === undefined ? "none" : keysFit(l, id, mark) ? "fits" : "changed";
};

export type Link = { inviteCode?: Uint8Array; organiserSecret?: Uint8Array; vote?: { id: Uint8Array; mark: string } };
export function readLink(hash: string): Link {
  const vote = /^#vote=([0-9a-f]{64})\.([0-9a-f]{64})$/i.exec(hash);
  if (vote) return { vote: { id: unhex(vote[1]!), mark: vote[2]!.toLowerCase() } };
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

/** What to tell the organiser about the link they just made. */
export function inviteNews(link: string, l: Ledger): string {
  const hash = pureCircuits.inviteHash(inviteFrom(link));
  if (l.seats.member(hash)) return "Somebody joined with this invite.";
  if (l.invites.member(hash)) return "This invite works now.";
  return `Copy the link now, this page shows it once. It starts working when another organiser agrees to invite ${shortKey(hash)}.`;
}

/** The public code of an organiser. A secret link must never pass for one. */
export function keyFrom(pasted: string): Uint8Array {
  const text = pasted.trim();
  if (!/^[0-9a-f]{64}$/i.test(text)) throw new Error("Paste the whole organiser code they sent you");
  return unhex(text);
}
export const keyText = (key: Uint8Array) => hex(key);
export const shortKey = (key: Uint8Array) => hex(key).slice(0, 8);
export const sameKey = (a: Uint8Array | undefined, b: Uint8Array) => a !== undefined && hex(a) === hex(b);

export type Request = { kind: "invite"; invite: Uint8Array; by: Uint8Array } | { kind: "remove"; invite: Uint8Array; by: Uint8Array } | { kind: "swap"; leaving: Uint8Array; coming: Uint8Array; by: Uint8Array };
/** What one organiser asked for and a second one has to agree to. The contract ignores the ones left out here. Invites and removals wait in one list: an invite somebody used can only be a removal. */
export const requests = (l: Ledger, now = Date.now()): Request[] => [
  ...[...l.removals].filter(([invite, { by, until }]) => l.organisers.member(by) && now / 1000 < until && !l.invites.member(invite)).map(([invite, { by }]): Request => ({ kind: l.seats.member(invite) ? "remove" : "invite", invite, by })),
  ...[...l.swaps].filter(([s, { by, until }]) => l.organisers.member(by) && now / 1000 < until && l.organisers.member(s.leaving) && !l.organisers.member(s.coming)).map(([s, { by }]): Request => ({ kind: "swap", ...s, by })),
];

export type Me = { member: boolean; organiser: Uint8Array | undefined; inviteWorks: boolean; inviteWaits: boolean };

export function whoAmI(state: MemberPassPrivateState, l: Ledger): Me {
  const secret = activeOrganiserSecret(state, l), invite = state.inviteCode && pureCircuits.inviteHash(state.inviteCode);
  return {
    member: l.members.findPathForLeaf(pureCircuits.envelopeFor(state.secret, state.randomness)) !== undefined,
    organiser: secret && pureCircuits.organiserKey(secret),
    inviteWorks: invite !== undefined && l.invites.member(invite),
    inviteWaits: requests(l).some((r) => r.kind === "invite" && sameKey(invite, r.invite)),
  };
}

export const checkedIn = (state: MemberPassPrivateState, id: Uint8Array, contractAddress: string, l: Ledger) =>
  l.stamps.member(id) && l.stamps.lookup(id).member(pureCircuits.stampFor(state.secret, id, unhex(contractAddress)));

/** When a vote ends, in seconds. The first minute is gone before anybody can see it: a real wallet has to sign it and a block has to take it. */
export const endsAfter = (minutes: number, now = Date.now()): bigint => BigInt(Math.floor(now / 1000) + 60 + minutes * 60);

export type VoteRow = { id: Uint8Array; key: string; question: string; ends: bigint; sealed: bigint; yes: bigint | undefined; helped: number | undefined; phase: "open" | "few" | "counting" | "done" };
export const votes = (l: Ledger, now = Date.now()): VoteRow[] => {
  const t = BigInt(Math.floor(now / 1000));
  return [...l.votes].map(([id, { ends }]): VoteRow => {
    const yes = l.results.member(id) ? l.results.lookup(id) : undefined;
    const sealed = l.sealedVotes.lookup(id).read();
    return {
      id, key: hex(id), question: eventName(id), ends, yes, sealed,
      helped: l.parts.member(id) ? Number(l.parts.lookup(id).seat) : undefined,
      phase: yes !== undefined ? "done" : t < ends ? "open" : sealed < FEWEST ? "few" : "counting",
    };
  }).sort((a, b) => (a.ends < b.ends ? 1 : a.ends > b.ends ? -1 : a.question.localeCompare(b.question)));
};

/** Did I vote? What I voted is written down nowhere, not even here. */
export const iVoted = (state: MemberPassPrivateState, id: Uint8Array, contractAddress: string, l: Ledger): boolean =>
  l.voted.member(id) && l.voted.lookup(id).member(pureCircuits.ballotFor(state.secret, id, unhex(contractAddress)));

/** My place among the three who can count this vote. It stays mine if I am replaced after the vote was opened. */
export function mySeat(state: MemberPassPrivateState, id: Uint8Array, l: Ledger): number | undefined {
  const seat = l.votes.lookup(id).keys.findIndex((key) => secretBehind(state, key) !== undefined);
  return seat < 0 ? undefined : seat;
}

export const when = (seconds: bigint) => new Date(Number(seconds) * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

export type EventRow = { id: Uint8Array; key: string; name: string; count: bigint; open: boolean };
export const events = (l: Ledger): EventRow[] =>
  [...l.events].map((id) => ({ id, key: hex(id), name: eventName(id), count: l.checkIns.lookup(id).read(), open: l.stamps.member(id) })).sort((a, b) => a.name.localeCompare(b.name));

export { LOST };
export const NEEDS_LINK = "Open the vote link from your group first";

// Only sentences written for people reach the page. Everything else becomes one plain line.
const KNOWN = [
  LOST, CHANGED, SWAPPED, NEEDS_LINK,
  "Only an organiser can do this", "You already asked. Another organiser has to agree", "That is not an organiser", "They are already an organiser", "Paste the whole organiser code they sent you", "This invite already exists", "This event already exists",
  "This invite is not valid or was already used", "There is no such event", "You are not a member",
  "You already checked in to this event", "This vote already exists", "There is no such vote", "Voting is over", "Voting is still open", "This vote is already counted", "You already helped. Another organiser has to do it too",
  "All three organisers have to get ready to count first", "Only an organiser from when this vote was opened can do this", "This event is closed", "Too few people voted, counting would give them away", "This event is not open",
  "You already voted", "That end is in the past", "That end is too far away", "You need an invite", "Nobody joined with this invite", "Someone already joined with this invite", "Paste the whole invite link you sent them", "You are not an organiser",
  "Too many tries, please wait an hour", "The free limit for today is used up", "Very busy, please try again in a minute",
  "This took too long, please try again", "The network did not accept this. Nothing was charged to you.",
];

export function plainReason(error: unknown, network?: string): string {
  const all = everything(error), words = (from: typeof all) => from.flatMap((e) => [e["message"], e["reason"]]).filter((w) => typeof w === "string").join("\n");
  const text = words(all);
  const known = KNOWN.find((k) => text.includes(k));
  if (known) return known;
  if (/network id/i.test(text)) return `Your wallet is on another network. Switch it to ${network ?? "the one this group uses"}, then try again.`;
  // Midnight.js says "rejected" about every call that failed. Only a wallet can say that a person did it.
  if (/reject|denied|declin|cancel|not approve/i.test(words(all.filter((e) => !String(e["code"]).startsWith("MIDNIGHT_JS"))))) return "You said no in your wallet, so nothing happened.";
  if (PROOFS_FULL.test(text)) return "Too many proofs at once. Wait a few seconds, then try again.";
  if (/6300|proof server|\bprov(e|ing|er)\b/i.test(text)) return "The proof could not be made. Check the setting under Where proofs are made.";
  return "That did not work. Check your connection and try again.";
}
