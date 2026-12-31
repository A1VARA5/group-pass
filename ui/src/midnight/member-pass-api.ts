// Everything the page can do with the contract.
import { findDeployedContract } from "@midnightntwrk/midnight-js-contracts";
import { indexerPublicDataProvider } from "@midnightntwrk/midnight-js-indexer-public-data-provider";
import type { ContractAddress } from "@midnightntwrk/midnight-js-protocol/v9/compact-runtime";
import { again, BUSY, REFUSED } from "@/lib/again";
import { indexerAt, NEEDS_LINK, type Link, type Settings } from "@/lib/pass";
import {
  activeOrganiserSecret, anyBox, askUntil, boxesMark, CompiledMemberPassContract, createInitialPrivateState, findTotal, keysFit, ledger, PRIVATE_STATE_ID, pureCircuits, randomSecret, secretBehind, SWAPPED,
  type Ledger, type MemberPassCircuits, type MemberPassPrivateState,
} from "./contract";
import { roomyCall } from "../../../contract/roomy.js";
import { contractStateData, type MemberPassProviders } from "./providers";

/** Reads the public record. Needs no wallet. */
export function publicRecord(s: Settings): () => Promise<Ledger> {
  const { http, ws } = indexerAt(window.location.origin);
  const reader = indexerPublicDataProvider(
    http, ws, window.WebSocket as unknown as Parameters<typeof indexerPublicDataProvider>[2],
  );
  return async () => {
    const found = await reader.queryContractState(s.contractAddress as ContractAddress);
    if (!found) throw new Error("The contract is not on the chain yet");
    return ledger(contractStateData(found));
  };
}

/** A block or two after the end, so the last vote is in the record before an organiser settles on it. */
const SETTLED = 45n;
const hexOf = (id: Uint8Array) => Array.from(id, (b) => b.toString(16).padStart(2, "0")).join("");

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
    const mine = [old.organiserSecret, old.nextOrganiserSecret].filter((s) => s !== undefined);
    asks = organiserSecret !== undefined && mine.length > 0 && !mine.some((s) => s.join() === organiserSecret.join());
    return { ...old, ...link, ...(organiserSecret && mine.length === 0 && { organiserSecret }) };
  });
  // Also checks that the contract at this address is really ours, by its verifier keys.
  await findDeployedContract(providers, {
    compiledContract: CompiledMemberPassContract, contractAddress: address as ContractAddress, privateStateId: PRIVATE_STATE_ID,
  });
  const call = (circuitId: MemberPassCircuits, ...args: unknown[]) =>
    roomyCall(providers, { compiledContract: CompiledMemberPassContract, contractAddress: address, privateStateId: PRIVATE_STATE_ID, circuitId, args });
  const read = async () => {
    const found = await providers.publicDataProvider.queryContractState(address as ContractAddress);
    if (!found) throw new Error("The contract is not on the chain");
    return ledger(contractStateData(found));
  };
  const keep = async (id: Uint8Array, mark: string) => { state = await change((old) => ({ ...old, voteKeys: { [hexOf(id)]: mark, ...old.voteKeys } })); }; // the first link wins
  // Only kept when it fits what we see. A link that doesn't is either a bad link or a server that lies, and this page can't tell which.
  let voteNews: "fits" | "changed" | "unknown" | undefined;
  if (vote) {
    const l = await read();
    const known = state.voteKeys?.[hexOf(vote.id)];
    voteNews = !l.votes.member(vote.id) ? "unknown" : (known ?? vote.mark) === vote.mark && keysFit(l, vote.id, vote.mark) ? "fits" : "changed";
    if (voteNews === "fits") await keep(vote.id, vote.mark);
  }
  return {
    get state() { return state; },
    voteNews,
    /** The link has another organiser secret than the one in this browser. Nothing happens before a yes. */
    asksToReplace: asks,
    replaceOrganiser: async () => { state = await change((old) => ({ ...old, organiserSecret: organiserSecret! })); },
    /** An organiser who sees their own counting key in the vote can stand behind its link. */
    standBehind: (id: Uint8Array, mark: string) => keep(id, mark),
    /** Makes a new organiser secret here and gives back its public code. The secret never leaves this browser. */
    organiserCode: async (l: Ledger): Promise<Uint8Array> => await navigator.locks.request(`member-pass-${address}`, async () => {
      const old = (await store.get(PRIVATE_STATE_ID)) ?? state;
      const active = activeOrganiserSecret(old, l), waiting = old.nextOrganiserSecret;
      // Still waiting to be let in? Then show the same code again, or the first one would be worthless.
      const next = waiting && waiting !== active ? waiting : randomSecret();
      const now = { ...old, ...(active && { organiserSecret: active }), nextOrganiserSecret: next };
      await store.set(PRIVATE_STATE_ID, now);
      state = now;
      return pureCircuits.organiserKey(next);
    }),
    join: () => again(() => call("join")),
    checkIn: (id: Uint8Array) => again(() => call("checkIn", id)),
    openEvent: (id: Uint8Array) => again(() => call("setEvent", id, true)),
    closeEvent: (id: Uint8Array) => again(() => call("setEvent", id, false)),
    getReady: () => again(() => call("getReady")),
    openVote: (id: Uint8Array, ends: bigint, l: Ledger) => again(() => call("openVote", id, ends, [...l.organisers])),
    cast: async (id: Uint8Array, answer: boolean) => { if (!state.voteKeys?.[hexOf(id)]) throw new Error(NEEDS_LINK); return again(() => call("cast", id, answer, anyBox())); }, // another box every try
    /** Gives this organiser's part. Says true if that finished the vote. */
    helpCount: async (id: Uint8Array, seat: number) => {
      const { keys, ends } = (await read()).votes.lookup(id), secret = secretBehind(state, keys[seat]!);
      if (!secret) throw new Error("Only an organiser from when this vote was opened can do this");
      const early = ends + SETTLED - BigInt(Math.floor(Date.now() / 1000));
      if (early > 0n) await new Promise((r) => setTimeout(r, 1000 * Number(early < SETTLED ? early : SETTLED)));
      let total: bigint | undefined;
      await again(async () => {
        const l = await read(); // again every try: another organiser could have just gone first
        // My part opens whatever is in the boxes. The first sealed votes I see are the only ones it's for, or a server could show me one vote at a time.
        if (l.boxes.member(id)) { const mark = boxesMark(l, id); state = await change((old) => ({ ...old, sealed: { [hexOf(id)]: mark, ...old.sealed } })); if (state.sealed![hexOf(id)] !== mark) throw new Error(SWAPPED); }
        total = findTotal(l, id, seat, secret);
        await call("helpCount", id, BigInt(seat), total ?? 0n);
      }, 6, 7_000, [REFUSED, BUSY, "Voting is still open"]); // the chain's clock runs a few seconds behind ours
      return total !== undefined;
    },
    /** All three say true if this was the second yes. */
    invite: async (hash: Uint8Array) => {
      await again(() => call("invite", hash, askUntil()));
      return (await read()).invites.member(hash);
    },
    remove: async (invite: Uint8Array) => {
      await again(() => call("remove", invite, askUntil()));
      return !(await read()).seats.member(invite);
    },
    swapOrganiser: async (leaving: Uint8Array, coming: Uint8Array) => {
      await again(() => call("swapOrganiser", leaving, coming, askUntil()));
      return (await read()).organisers.member(coming);
    },
  };
}
export type Pass = Awaited<ReturnType<typeof openPass>>;
