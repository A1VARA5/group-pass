// Everything the page can do with the contract.
import { findDeployedContract } from "@midnightntwrk/midnight-js-contracts";
import { indexerPublicDataProvider } from "@midnightntwrk/midnight-js-indexer-public-data-provider";
import type { ContractAddress } from "@midnightntwrk/midnight-js-protocol/v9/compact-runtime";
import { again, BUSY, everything, LOST, REFUSED } from "@/lib/again";
import { indexerAt, linkState, markToStandBehind, myVote, newEvent, eventLabel, eventId, onlyNumber, sameKey, NOT_ASKED, NOT_IN, OTHER_VOTES, toCompare, SETTLED, TOO_SOON, TWO_TOTALS, type Link, type Settings } from "@/lib/pass";
import {
  inviteCodes, lookFirst, organiserSecrets, withSecrets, anyBox, askUntil, BENT, CompiledMemberPassContract, createInitialPrivateState, CHANGED, findTotal, ledger, MADE_UP, NEEDS_LINK, PRIVATE_STATE_ID, pureCircuits, randomSecret, secretBehind, SWAPPED, takeLocks, votesMark,
  type Ledger, type MemberPassCircuits, type MemberPassPrivateState,
} from "./contract";
import { BLOCK_TIME } from "../../../contract/block-time.js";
import { ask, quiet } from "./quiet";
import { roomyCall } from "../../../contract/roomy.js";
import { contractStateData, type MemberPassProviders } from "./providers";

/** Reads the public record. Needs no wallet. */
export function publicRecord(s: Settings): () => Promise<Ledger> {
  const { http, ws } = indexerAt(window.location.origin);
  const reader = quiet(indexerPublicDataProvider(
    http, ws, window.WebSocket as unknown as Parameters<typeof indexerPublicDataProvider>[2],
  ));
  return async () => {
    const found = await reader.queryContractState(s.contractAddress as ContractAddress);
    if (!found) throw new Error("The contract is not on the chain yet");
    return ledger(contractStateData(found));
  };
}

/** When the newest block that our indexer knows was made. Not a number when it doesn't say. */
async function newestBlock(): Promise<number> {
  const r = await ask(indexerAt(window.location.origin).http, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operationName: "BLOCK_TIME_QUERY", query: BLOCK_TIME, variables: {} }) });
  const said = (await r.json().catch(() => null)) as { data?: { block?: { timestamp?: unknown } | null } } | null;
  return Number(said?.data?.block?.timestamp ?? NaN);
}

const hexOf = (id: Uint8Array) => Array.from(id, (b) => b.toString(16).padStart(2, "0")).join("");

let making: Promise<void> = Promise.resolve();

export async function openPass(providers: MemberPassProviders, address: string, { vote, organiserSecret, ...link }: Link) {
  const store = providers.privateStateProvider.forContract(address as ContractAddress);
  // One tab at a time, or two tabs could each make a secret and one would be lost.
  const change = (how: (old: MemberPassPrivateState) => MemberPassPrivateState) => navigator.locks.request(`member-pass-${address}`, async (): Promise<MemberPassPrivateState> => {
    const next = how((await store.get(PRIVATE_STATE_ID)) ?? createInitialPrivateState());
    await store.set(PRIVATE_STATE_ID, next);
    return next;
  });
  let asks = false;
  let state = await change((old) => {
    // Never replace an existing secret: it is the membership. An organiser secret can be the only copy too, so that one is asked about.
    const mine = organiserSecrets(old);
    asks = organiserSecret !== undefined && mine.length > 0 && !mine.some((s) => s.join() === organiserSecret.join());
    const older = inviteCodes(old).filter((c) => String(c) !== String(link.inviteCode));
    return { ...old, ...(link.inviteCode && { inviteCode: link.inviteCode, olderInviteCodes: older }), ...(organiserSecret && mine.length === 0 && { organiserSecret }) };
  });
  // Also checks that the contract at this address is really ours, by its verifier keys.
  await findDeployedContract(providers, {
    compiledContract: CompiledMemberPassContract, contractAddress: address as ContractAddress, privateStateId: PRIVATE_STATE_ID,
  });
  // One call at a time while it's being made: `check` and the locks of a vote wait in one place each, and a second call would take them away.
  const send = async (circuitId: MemberPassCircuits, args: unknown[], beforeSend?: () => Promise<void>, check?: (l: Ledger) => void) => {
    let free = () => {}; const before = making; making = new Promise((done) => { free = done; }); await before;
    let open = true; const once = () => { if (open) { open = false; lookFirst(undefined); free(); } };
    try {
      lookFirst(check);
      return await roomyCall(providers, { compiledContract: CompiledMemberPassContract, contractAddress: address, privateStateId: PRIVATE_STATE_ID, circuitId, args, beforeSend: async () => { await beforeSend?.(); once(); } });
    } finally { once(); }
  };
  const call = (circuitId: MemberPassCircuits, ...args: unknown[]) => send(circuitId, args);
  // Agreeing sends an end that is long over. The contract looks at the end only when it writes down a new request, so a request that isn't there gets a no
  // instead of becoming mine. A server showed one organiser a request nobody made, and the next organiser agreed to that one for real.
  // `from` is who asked, on the page I looked at. It has to be the same on the record the call is made from, or I'd call the wrong person about it.
  const request = async (from: Uint8Array | undefined, circuitId: "invite" | "remove" | "swapOrganiser", ...args: Uint8Array[]) => {
    const check = from && ((l: Ledger) => {
      const [a, b] = args as [Uint8Array, Uint8Array], swap = { leaving: a, coming: b };
      const asker = circuitId === "swapOrganiser" ? l.swaps.member(swap) && l.swaps.lookup(swap).by : l.removals.member(a) && l.removals.lookup(a).by;
      if (!asker || !sameKey(asker, from)) throw new Error(NOT_ASKED);
    });
    try { await again(() => send(circuitId, [...args, from ? 0n : askUntil()], undefined, check)); }
    catch (e) { throw from && everything(e).some((x) => String(x["message"]).includes("That request is already over")) ? new Error(NOT_ASKED, { cause: e }) : e; }
  };
  const tries = new Map<string, string[]>(); // the locks of every try, for each answer. Only until this page closes: which answer they have is never stored
  const read = async () => {
    const found = await providers.publicDataProvider.queryContractState(address as ContractAddress);
    if (!found) throw new Error("The contract is not on the chain");
    return ledger(contractStateData(found));
  };
  /** After a call landed. If this look fails, the call still did what it did. */
  const readAfter = () => read().catch((cause: unknown) => { throw new Error(LOST, { cause }); });
  /** Another tab may have changed something since. */
  const fresh = async () => { state = await change((old) => old); };
  const keep = async (id: Uint8Array, mark: string, l: Ledger) => { state = await change((old) => {
    const h = hexOf(id), mine = l.votes.lookup(id).keys.map((k) => secretBehind(old, k)).find((s) => s !== undefined);
    return { ...old, voteKeys: { [h]: mark, ...old.voteKeys }, ...(mine && { voteSecrets: { ...old.voteSecrets, [h]: mine } }) }; // the first link wins
  }); };
  // Only kept when it fits what we see. A link that doesn't is either a bad link or a server that lies, and this page can't tell which.
  let voteNews: "fits" | "changed" | "madeUp" | "unknown" | undefined;
  if (vote) {
    const l = await read();
    const known = state.voteKeys?.[hexOf(vote.id)];
    const fits = linkState({ ...state, voteKeys: { [hexOf(vote.id)]: vote.mark } }, vote.id, address, l);
    voteNews = !l.votes.member(vote.id) ? "unknown" : known !== undefined && known !== vote.mark ? "changed" : fits === "none" ? "changed" : fits;
    if (voteNews === "fits") await keep(vote.id, vote.mark, l);
  }
  return {
    get state() { return state; },
    voteNews,
    /** The record can be a block behind right after a vote lands. That's no lie yet, also not after a reload. */
    justLanded: (vote: string) => { const age = Date.now() - (state.cast?.[vote]?.at ?? -Infinity); return age >= 0 && age < 90_000; },
    /** The link has another organiser secret than the one in this browser. Nothing happens before a yes. */
    asksToReplace: asks,
    replaceOrganiser: async () => { state = await change((old) => withSecrets(old, organiserSecret, old.nextOrganiserSecret)); },
    /** An organiser who sees their own counting key in the vote can stand behind its link. */
    standBehind: async (id: Uint8Array, l: Ledger) => { await fresh(); await keep(id, markToStandBehind(state, id, address, l), l); },
    /** Makes a new organiser secret here and gives back its public code. The secret never leaves this browser. */
    organiserCode: async (l: Ledger): Promise<Uint8Array> => await navigator.locks.request(`member-pass-${address}`, async () => {
      const old = (await store.get(PRIVATE_STATE_ID)) ?? state;
      const waiting = old.nextOrganiserSecret, isIn = waiting !== undefined && l.organisers.member(pureCircuits.organiserKey(waiting));
      // Still waiting to be let in? Then show the same code again, or the first one would be worthless.
      const next = waiting && !isIn ? waiting : randomSecret();
      const now = withSecrets(old, isIn ? waiting : old.organiserSecret, next);
      await store.set(PRIVATE_STATE_ID, now);
      state = now;
      return pureCircuits.organiserKey(next);
    }),
    join: () => again(() => call("join")),
    checkIn: (id: Uint8Array) => again(() => call("checkIn", id)),
    openEvent: async (name: string, l: Ledger) => {
      const label = `name ${eventLabel(eventId(name))}`; let id = newEvent(name, l);
      // The same press twice is the same event, as long as the first call can still turn up. Later than that it's a new one, because by then the server has known the old one for too long.
      state = await change((old) => { const before = old.events?.[label], age = Date.now() - (before?.at ?? 0); if (before && age >= 0 && age < 1_800_000) { id = Uint8Array.from(before.id.match(/../g)!, (x) => parseInt(x, 16)); return old; } return { ...old, events: { ...old.events, [label]: { id: hexOf(id), at: Date.now() } } }; });
      await again(() => call("setEvent", id, true));
    },
    closeEvent: (id: Uint8Array) => again(() => call("setEvent", id, false)),
    getReady: () => again(() => call("getReady")),
    openVote: async (id: Uint8Array, ends: bigint, l: Ledger) => {
      const h = hexOf(id), end = String(ends), note = async (how: (old: readonly string[]) => readonly string[]) => { state = await change((old) => ({ ...old, opened: { ...old.opened, [h]: how(old.opened?.[h] ?? []) } })); };
      // Never taken out again, whatever the server says about it: it could keep the call, send it later, and show an end of its own until then.
      await again(() => send("openVote", [id, ends, [...l.organisers]], () => note((old) => [...old.filter((e) => e !== end), end])));
    },
    cast: async (id: Uint8Array, answer: boolean) => { if (!state.voteKeys?.[hexOf(id)]) throw new Error(NEEDS_LINK);
      const h = hexOf(id), key = `${h} ${answer}`;
      // Written down before it leaves. If the answer gets lost on the way back, this page still knows its own vote.
      // A try with the other answer, or one from before a reload, can still land when the server kept it. So those stay too, but apart: that one isn't the answer picked now.
      const beforeSend = async () => {
        const locks = takeLocks(id); if (!locks) throw new Error("This vote has no locks");
        const mine = [...(tries.get(key) ?? []), locks]; tries.set(key, mine);
        state = await change((old) => { const was = old.cast?.[h]; return { ...old, cast: { ...old.cast, [h]: { ...was, locks: mine, older: [...(was?.older ?? []), ...(was?.locks ?? [])].filter((x) => !mine.includes(x)) } } }; });
      };
      await again(() => send("cast", [id, answer, anyBox()], beforeSend)); // another box every try
      state = await change((old) => ({ ...old, cast: { ...old.cast, [h]: { ...old.cast![h]!, landed: tries.get(key)!.at(-1)!, at: Date.now() } } }));
    },
    /**
     * Gives this organiser's part. Says true if that finished the vote. `compared` is the number another organiser sent, not the one on this page:
     * a server can change the page after everybody looked. This way two honest organisers can only ever count the same votes.
     */
    helpCount: async (id: Uint8Array, seat: number, compared: string, withoutMine = false) => {
      await fresh();
      const now = await read(), link = linkState(state, id, address, now), { keys, ends } = now.votes.lookup(id), secret = secretBehind(state, keys[seat]!, id);
      // Without this a server could make up a question, put one real vote in it, and ask an organiser to count that.
      if (link !== "fits") throw new Error(link === "none" ? NEEDS_LINK : link === "madeUp" ? MADE_UP : CHANGED);
      if (!secret) throw new Error("Only an organiser from when this vote was opened can do this");
      // This browser agrees to one set of votes, for good. A clock that runs ahead would agree before the last vote is in, so ask the server for the time as well.
      const theirs = Date.parse((await ask("/api/settings", { cache: "no-store" })).headers.get("date") ?? "");
      if (!(Math.min(Date.now(), theirs) >= Number(ends + SETTLED) * 1000)) throw new Error(TOO_SOON);
      // An indexer that's a few blocks behind lacks the last votes, and this browser would be tied to a set nobody else has. Every vote is from before `ends`,
      // so once it knows a block from after that, it knows them all.
      if (!(await newestBlock() > Number(ends) * 1000)) throw new Error(TOO_SOON);
      let total: bigint | undefined;
      await again(async () => {
        const l = await read(); // again every try: another organiser could have just gone first
        // My part opens whatever is in the boxes. The first sealed votes I see are the only ones it's for, or a server could show me one vote at a time.
        // Always looked at, also when the record suddenly has no votes in it: a server showed exactly that to get past here.
        if (!l.boxes.member(id)) throw new Error(l.results.member(id) ? "This vote is already counted" : BENT);
        const number = toCompare(id, address, l), mark = votesMark(l, id), first = state.sealed?.[hexOf(id)];
        if (number === undefined) throw new Error(BENT);
        if (first !== undefined && first !== mark) throw new Error(SWAPPED);
        if (!onlyNumber(compared, number)) throw new Error(OTHER_VOTES);
        if (myVote(state, id, address, l) === "missing" && (state.cast![hexOf(id)]!.landed || !withoutMine)) throw new Error(NOT_IN);
        state = await change((old) => ({ ...old, sealed: { [hexOf(id)]: mark, ...old.sealed } })); if (state.sealed![hexOf(id)] !== mark) throw new Error(SWAPPED);
        // Never taken back, not even when nothing left: another tab may have given its part already.
        total = findTotal(l, id, seat, secret);
        // The votes are the same ones, so their total is too. Another one means that somebody bent the first organiser's part, now or the time before. The next press may go on, or one lie would block the count for good.
        const had = state.totals?.[hexOf(id)];
        if (total !== undefined) { const mine = String(total); state = await change((old) => ({ ...old, totals: { ...old.totals, [hexOf(id)]: mine } })); if (had !== undefined && had !== mine) throw new Error(TWO_TOTALS); }
        await call("helpCount", id, BigInt(seat), total ?? 0n);
      }, 6, 7_000, [REFUSED, BUSY, "Voting is still open"]); // the chain's clock runs a few seconds behind ours
      return total !== undefined;
    },
    /** The page saw this browser's own organiser secret on the record. */
    seenAsOrganiser: async () => { if (!state.wasOrganiser) state = await change((old) => ({ ...old, wasOrganiser: true })); },
    /** Before an invite is asked for, so its link is never lost. */
    keepInvite: async (code: Uint8Array) => { state = await change((old) => ({ ...old, madeInvites: [...(old.madeInvites ?? []), code] })); },
    /** All three say true if this was the second yes. With `from` it's only ever a second yes to that organiser, never a new request. */
    invite: async (hash: Uint8Array, from?: Uint8Array) => {
      await request(from, "invite", hash);
      return (await readAfter()).invites.member(hash);
    },
    remove: async (invite: Uint8Array, from?: Uint8Array) => {
      await request(from, "remove", invite);
      return !(await readAfter()).seats.member(invite);
    },
    swapOrganiser: async (leaving: Uint8Array, coming: Uint8Array, from?: Uint8Array) => {
      await request(from, "swapOrganiser", leaving, coming);
      return (await readAfter()).organisers.member(coming);
    },
  };
}
export type Pass = Awaited<ReturnType<typeof openPass>>;
