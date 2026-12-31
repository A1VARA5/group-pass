// Small rules the page needs. No network and no wallet in here.
import { EARLIER, everything, LATER, OneLeftBefore, LOST, NOT_SENT, PROOFS_FULL, ServerSaidNo } from "./again";
import { NO_ANSWER } from "../midnight/quiet";
import { activeInvite, activeOrganiserSecret, inviteCodes, BENT, CHANGED, countNumber, FEWEST, keysFit, keysMark, keysReal, locksMark, MADE_UP, NEEDS_LINK, NO_TOTAL, NOT_COMPARED, pureCircuits, secretBehind, SWAPPED, votesMark, votesReal, type Ledger, type MemberPassPrivateState } from "../midnight/contract";

export type Settings = { networkId: string; contractAddress: string };

/** The page reads the chain through our own server, which keeps the key. */
export const indexerAt = (origin: string) => ({ http: `${origin}/api/indexer`, ws: `${origin.replace(/^http/, "ws")}/api/indexer/ws` });

/** Event names live on the chain as 32 bytes, so that is the most they can be. */
export function eventId(name: string): Uint8Array {
  const clean = name.normalize("NFC").replace(/\s+/g, " ").trim();
  const bytes = new TextEncoder().encode(clean);
  if (bytes.length === 0) throw new Error("Give the event a name");
  if (bytes.length > 32) throw new Error("That name is too long. It has room for 32 plain letters, and ones like š or an emoji take more");
  if (/\p{C}/u.test(clean)) throw new Error("That name has hidden characters in it");
  const id = new Uint8Array(32);
  id.set(bytes);
  return id;
}

/**
 * A new event: 24 bytes of name and 8 that nobody can guess. A stamp comes out of the event, the group and the member's secret. With a name alone a server
 * could show "March meetup" to one person early, keep their stamp, and pick them out at the real one.
 */
export function newEvent(name: string, l: Pick<Ledger, "events">): Uint8Array {
  const id = eventId(name);
  if (id.subarray(24).some((b) => b !== 0)) throw new Error("That name is too long. It has room for 24 plain letters, and ones like š or an emoji take more");
  if ([...l.events].some((e) => eventLabel(e) === eventLabel(id))) throw new Error("This event already exists");
  id.set(crypto.getRandomValues(new Uint8Array(8)), 24);
  return id;
}
export const eventLabel = (id: Uint8Array): string => { const named = new Uint8Array(32); named.set(id.subarray(0, 24)); return plainName(named); };

/** Without the marks nobody sees. Chat apps put them around what you copy. */
const seen = (pasted: string) => pasted.replace(/\p{Cf}/gu, "");
const RUN = /(?<!\d)\d{4}(?:[\s.\-\u2010-\u2015]*\d{4}){7,}(?!\d)/g;
/** Every number of 32 digits in whatever somebody pasted. A date or a year can stand right next to one, so each comes with all the ways to read it. */
export const numbersIn = (pasted: string): string[][] => [...seen(pasted).matchAll(RUN)].map(([run]) => {
  const four = run.replace(/\D/g, "").match(/.{4}/g)!;
  return four.slice(7).map((_, n) => four.slice(n, n + 8).join(""));
});
/** Is it this number, and no other one next to it? "You sent 1580 ... but mine says 5438 ..." has the right one in it too, and means no.
 * Somebody can write theirs with commas, or cut it off. So 16 digits or more that are left over, with no letter between them, are another number. A date and a time have 14.
 * WhatsApp puts the phone number of somebody you haven't saved right behind those, so "+370 612 34567:" is a name here. */
const PHONE = /\+(?:[\s().\-]*\d){7,15}\s*:/g;
export const onlyNumber = (pasted: string, mine: string): boolean => {
  const found = numbersIn(pasted), one = mine.replace(/ /g, "");
  const rests = seen(pasted).replace(RUN, (run) => { const four = run.replace(/\D/g, "").length / 4; return "0".repeat((four % 8) * 4) || "x"; }).replace(PHONE, "x");
  if (rests.split(/\p{L}/u).some((rest) => rest.replace(/\P{Nd}/gu, "").length >= 16)) return false;
  return found.length > 0 && found.every((ways) => (ways.length <= 3 && ways.includes(one)) || (ways.length % 8 === 1 && ways.every((w, n) => n % 8 > 0 || w === one))); // or mine twice in a row;
};

/** Anyone can call the contract with strange bytes, so hidden characters are never shown. */
export function eventName(id: Uint8Array): string {
  const end = id.indexOf(0);
  const text = new TextDecoder().decode(end < 0 ? id : id.subarray(0, end)).replace(/\p{C}/gu, "").trim();
  return text || "Unnamed event";
}
/** Somebody with their own program can open a second "Pizza?" with bytes behind it that nobody sees. The page would never make that one, so it says so. */
export function plainName(id: Uint8Array): string {
  const text = eventName(id);
  try { if (hex(eventId(text)) === hex(id)) return text; } catch { /* then it isn't ours either */ }
  return `${text} (not made by this page, ask your organisers)`;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));

/** The secret goes after the #, the one part of a link a browser never sends to a server. */
export const inviteLink = (origin: string, code: Uint8Array) => `${origin}/#invite=${hex(code)}`;

/** For the group chat: the vote and a fingerprint of its counting keys. Our server never sees it, so it can't show other keys without the page noticing. */
export const voteLink = (origin: string, id: Uint8Array, l: Ledger) => `${origin}/#vote=${hex(id)}.${keysMark(id, l.votes.lookup(id))}`;
/** What this person can do with a vote. "changed": the record shows other keys than the link had. "madeUp": there's a key nobody has the secret of. */
export const linkState = (state: MemberPassPrivateState, id: Uint8Array, contractAddress: string, l: Ledger): "none" | "fits" | "changed" | "madeUp" => {
  const mark = state.voteKeys?.[hex(id)];
  // Whoever opened the vote knows when it ends. Another end on the record would end up in the link, and so with everybody.
  const ends = state.opened?.[hex(id)];
  if ((mark !== undefined && !keysFit(l, id, mark)) || (ends?.length && l.votes.member(id) && !ends.includes(String(l.votes.lookup(id).ends)))) return "changed";
  return !keysReal(l, unhex(contractAddress), id) ? "madeUp" : mark === undefined ? "none" : "fits";
};
/** An organiser gives out a link only for a vote with their own key in it and three proven ones. Gives back its fingerprint. */
export function markToStandBehind(state: MemberPassPrivateState, id: Uint8Array, contractAddress: string, l: Ledger): string {
  if (linkState(state, id, contractAddress, l) === "changed") throw new Error(CHANGED);
  if (!keysReal(l, unhex(contractAddress), id)) throw new Error(MADE_UP);
  if (mySeat(state, id, l) === undefined) throw new Error(NOT_MINE);
  return keysMark(id, l.votes.lookup(id));
}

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
  return `Copy the link now. It starts working when another organiser agrees to invite ${shortKey(hash)}.`;
}

/** The public code of an organiser. A secret link must never pass for one. */
export function keyFrom(pasted: string): Uint8Array {
  const text = pasted.trim();
  if (!/^[0-9a-f]{64}$/i.test(text)) throw new Error("Paste the whole organiser code they sent you");
  return unhex(text);
}
export const keyText = (key: Uint8Array) => hex(key);
/** Enough to tell two apart, also when somebody makes codes until one looks like yours. With 8 letters that took seconds. */
export const shortKey = (key: Uint8Array) => hex(key).slice(0, 24).replace(/(....)(?=.)/g, "$1 ");
export const NOT_THAT_CODE = "That's not the code in this request. Don't agree, and call the other organisers";
/** The second organiser puts in the code they got from the new one. What the record shows was written by the first organiser and came through a server. */
export function sameCode(pasted: string, coming: Uint8Array): void { if (!sameKey(keyFrom(pasted), coming)) throw new Error(NOT_THAT_CODE); }
export const sameKey = (a: Uint8Array | undefined, b: Uint8Array) => a !== undefined && hex(a) === hex(b);

export type Request = { kind: "invite"; invite: Uint8Array; by: Uint8Array } | { kind: "remove"; invite: Uint8Array; by: Uint8Array } | { kind: "swap"; leaving: Uint8Array; coming: Uint8Array; by: Uint8Array };
/** What one organiser asked for and a second one has to agree to. The contract ignores the ones left out here. Invites and removals wait in one list: an invite somebody used can only be a removal. */
export const requests = (l: Ledger, now = Date.now()): Request[] => [
  ...[...l.removals].filter(([invite, { by, until }]) => l.organisers.member(by) && now / 1000 < until && !l.invites.member(invite)).map(([invite, { by }]): Request => ({ kind: l.seats.member(invite) ? "remove" : "invite", invite, by })),
  ...[...l.swaps].filter(([s, { by, until }]) => l.organisers.member(by) && now / 1000 < until && l.organisers.member(s.leaving) && !l.organisers.member(s.coming)).map(([s, { by }]): Request => ({ kind: "swap", ...s, by })),
];

export type Me = { member: boolean; organiser: Uint8Array | undefined; inviteWorks: boolean; inviteWaits: boolean };

export function whoAmI(state: MemberPassPrivateState, l: Ledger): Me {
  const secret = activeOrganiserSecret(state, l), invites = inviteCodes(state).map((c) => pureCircuits.inviteHash(c));
  return {
    member: l.members.findPathForLeaf(pureCircuits.envelopeFor(state.secret, state.randomness)) !== undefined,
    organiser: secret && pureCircuits.organiserKey(secret),
    inviteWorks: activeInvite(state, l) !== undefined,
    inviteWaits: requests(l).some((r) => r.kind === "invite" && invites.some((i) => sameKey(i, r.invite))),
  };
}

export const checkedIn = (state: MemberPassPrivateState, id: Uint8Array, contractAddress: string, l: Ledger) =>
  l.stamps.member(id) && l.stamps.lookup(id).member(pureCircuits.stampFor(state.secret, id, unhex(contractAddress)));

/** When a vote ends, in seconds. The first minute is gone before anybody can see it: a real wallet has to sign it and a block has to take it. */
export const endsAfter = (minutes: number, now = Date.now()): bigint => BigInt(Math.floor(now / 1000) + 60 + minutes * 60);

export type VoteRow = { id: Uint8Array; key: string; question: string; ends: bigint; sealed: bigint; yes: bigint | undefined; helped: number | undefined; tooEarly: boolean; phase: "open" | "few" | "settling" | "counting" | "done" };
/** A block or two after the end. Before that a late vote could still come in and change the number. */
export const SETTLED = 45n;
/** The contract takes no total before the end, so a result from before that is a lie. Unless this clock is slow, and phones can be a few minutes off. */
const SLOW_CLOCK = 300n;
export const votes = (l: Ledger, now = Date.now()): VoteRow[] => {
  const t = BigInt(Math.floor(now / 1000));
  return [...l.votes].map(([id, { ends }]): VoteRow => {
    const tooEarly = l.results.member(id) && t + SLOW_CLOCK < ends, yes = l.results.member(id) && !tooEarly ? l.results.lookup(id) : undefined;
    const sealed = l.sealedVotes.lookup(id).read();
    return {
      id, key: hex(id), question: plainName(id), ends, yes, sealed, tooEarly,
      helped: l.parts.member(id) ? Number(l.parts.lookup(id).seat) : undefined,
      phase: yes !== undefined ? "done" : t < ends ? "open" : t < ends + SETTLED ? "settling" : sealed < FEWEST ? "few" : "counting",
    };
  }).sort((a, b) => (a.ends < b.ends ? 1 : a.ends > b.ends ? -1 : a.question.localeCompare(b.question)));
};

/** Did I vote? What I voted is written down nowhere, not even here. */
export const iVoted = (state: MemberPassPrivateState, id: Uint8Array, contractAddress: string, l: Ledger): boolean =>
  l.voted.member(id) && l.voted.lookup(id).member(pureCircuits.ballotFor(state.secret, id, unhex(contractAddress)));

/**
 * What to compare before anybody counts, or undefined when the sealed votes on this record are bent. A total can only be taken apart by leaving people out,
 * and whoever compares the number and finds their own vote can't have been left out.
 */
export const toCompare = (id: Uint8Array, contractAddress: string, l: Ledger): string | undefined =>
  votesReal(l, unhex(contractAddress), id) ? countNumber(votesMark(l, id)) : undefined;
/** Is the vote that left this browser among the sealed ones, with the very locks it had? "none": nobody voted here. "earlier": it's one from before a reload or a change of mind, so this page can't say which answer it has. */
export function myVote(state: MemberPassPrivateState, id: Uint8Array, contractAddress: string, l: Ledger): "none" | "in" | "earlier" | "missing" {
  const sent = state.cast?.[hex(id)];
  if (!sent) return "none";
  const mark = pureCircuits.ballotFor(state.secret, id, unhex(contractAddress));
  if (!l.voted.member(id) || !l.voted.lookup(id).member(mark)) return "missing";
  const there = locksMark(id, l.voted.lookup(id).lookup(mark).locks);
  // One person has one vote. If our server said that this one landed, then no other one of mine can be in there, and somebody is lying.
  if (sent.landed !== undefined) return sent.landed === there ? "in" : "missing";
  return sent.locks.includes(there) ? "in" : sent.older?.includes(there) ? "earlier" : "missing";
}

/** My place among the three who can count this vote. It stays mine if I am replaced after the vote was opened. */
export function mySeat(state: MemberPassPrivateState, id: Uint8Array, l: Ledger): number | undefined {
  const seat = l.votes.lookup(id).keys.findIndex((key) => secretBehind(state, key, id) !== undefined);
  return seat < 0 ? undefined : seat;
}

export const when = (seconds: bigint) => new Date(Number(seconds) * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

export type EventRow = { id: Uint8Array; key: string; name: string; count: bigint; open: boolean };
export const events = (l: Ledger): EventRow[] =>
  [...l.events].map((id) => ({ id, key: hex(id), name: eventLabel(id), count: l.checkIns.lookup(id).read(), open: l.stamps.member(id) }))
    .map((e, _, all) => { const same = all.filter((x) => x.name === e.name).map((x) => x.key).sort(); return same.length > 1 ? { ...e, name: `${e.name} (${same.indexOf(e.key) + 1} of ${same.length} with this name)` } : e; })
    .sort((a, b) => a.name.localeCompare(b.name));

export { LOST };
/** One organiser and our server together could put a made up key where the third one belongs. The third one is who can see that. */
export const NOT_MINE = "Your counting key is not in this vote";
export const HIDDEN = "This page was told that your vote landed, but this record doesn't have it. Look again in a minute. If it stays like this, tell your organisers not to count";
export const OTHER_TOTAL = "This isn't the total that came out when you counted. One of the two is false, so tell your group";
export const TOO_EARLY = "This record shows a result before the vote is over, and that can't be. Somebody is showing you a false record, so tell your organisers";
export const NOT_LET_IN = "This browser has an organiser secret that this group doesn't know. If you're waiting to be let in, that's fine";
export const NOT_LISTED = "You were an organiser here, and this record doesn't know it any more. If the others replaced you, that's fine. If not, somebody is showing you a false record: tell the other organisers, and tell your group not to vote";
export const TWO_TOTALS = "The same votes just gave another total than before. Somebody is showing you false records. Tell the other organisers before you go on";
export const NOT_IN = "Your own vote is not among the sealed ones. Don't count, and tell the other organisers";
export const OTHER_VOTES = "That's not the number of the votes on your page. Paste only the number, and check it again. If it stays different, don't count, and tell the other organisers";
export const NOT_ASKED = "There is no such request any more, or there never was one. Call the other organisers";
export const TOO_SOON = "The last votes can still come in. Try again in a minute";

// Only sentences written for people reach the page. Everything else becomes one plain line.
const KNOWN = [
  LOST, CHANGED, TWO_TOTALS, MADE_UP, SWAPPED, BENT, NO_TOTAL, NOT_IN, OTHER_VOTES, NOT_ASKED, NOT_MINE, NOT_THAT_CODE, NEEDS_LINK, NOT_COMPARED, TOO_SOON, NO_ANSWER,
  "Only an organiser can do this", "You already asked. Another organiser has to agree", "That is not an organiser", "They are already an organiser", "Paste the whole organiser code they sent you", "This invite already exists", "This event already exists",
  "This invite is not valid or was already used", "There is no such event", "You are not a member",
  "You already checked in to this event", "This vote already exists", "There is no such vote", "Voting is over", "Voting is still open", "This vote is already counted", "You already helped. Another organiser has to do it too",
  "All three organisers have to get ready to count first", "Only an organiser from when this vote was opened can do this", "This event is closed", "Too few people voted, counting would give them away", "This event is not open",
  "You already voted", "That end is in the past", "That end is too far away", "You need an invite", "Nobody joined with this invite", "Someone already joined with this invite", "Paste the whole invite link you sent them", "You are not an organiser",
  "Too many tries, please wait an hour", "The free limit for today is used up", "Very busy, please try again in a minute",
  NOT_SENT, "This took too long, please try again", "The network did not accept this. Nothing was charged to you.",
];

export function plainReason(error: unknown, network?: string): string {
  const all = everything(error), words = (from: typeof all) => from.flatMap((e) => [e["message"], e["reason"]]).filter((w) => typeof w === "string").join("\n");
  const text = words(all);
  const known = KNOWN.find((k) => text.includes(k));
  // A lying server can make the next look fail with any words it likes. What counts is that something of ours is out there.
  if (all.some((e) => (e as unknown) instanceof OneLeftBefore)) return known && known !== LOST ? `${known.replace(/\.$/, "")}. ${EARLIER}` : LOST;
  if (known) return known !== LOST && all.some((e) => (e as unknown) instanceof ServerSaidNo) ? `${known.replace(/\.$/, "")}. ${LATER}` : known;
  if (/network id/i.test(text)) return `Your wallet is on another network. Switch it to ${network ?? "the one this group uses"}, then try again.`;
  // Midnight.js says "rejected" about every call that failed. Only a wallet can say that a person did it.
  if (/reject|denied|declin|cancel|not approve/i.test(words(all.filter((e) => !String(e["code"]).startsWith("MIDNIGHT_JS"))))) return "You said no in your wallet, so nothing happened.";
  if (PROOFS_FULL.test(text)) return "Too many proofs at once. Wait a few seconds, then try again.";
  if (/6300|proof server|\bprov(e|ing|er)\b/i.test(text)) return "The proof could not be made. Check the setting under Where proofs are made.";
  return "That did not work. Check your connection and try again.";
}
