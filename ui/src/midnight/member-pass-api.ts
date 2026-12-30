// Everything the page can do with the contract.
import { findDeployedContract } from "@midnightntwrk/midnight-js-contracts";
import { indexerPublicDataProvider } from "@midnightntwrk/midnight-js-indexer-public-data-provider";
import type { ContractAddress } from "@midnightntwrk/midnight-js-protocol/v9/compact-runtime";
import { again, BUSY, REFUSED } from "@/lib/again";
import { indexerAt, type Settings } from "@/lib/pass";
import {
  activeOrganiserSecret, anyBox, askUntil, CompiledMemberPassContract, createInitialPrivateState, findTotal, ledger, PRIVATE_STATE_ID, pureCircuits, randomSecret, secretBehind,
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

export async function openPass(providers: MemberPassProviders, address: string, link: Partial<MemberPassPrivateState>) {
  const store = providers.privateStateProvider.forContract(address as ContractAddress);
  // One tab at a time, or two tabs could each make a secret and one would be lost.
  let state = await navigator.locks.request(`member-pass-${address}`, async (): Promise<MemberPassPrivateState> => {
    const old = await store.get(PRIVATE_STATE_ID);
    // Never replace an existing secret: it is the membership.
    const next = old ? { ...old, ...link } : createInitialPrivateState(link);
    await store.set(PRIVATE_STATE_ID, next);
    return next;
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
  return {
    get state() { return state; },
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
    cast: (id: Uint8Array, answer: boolean) => again(() => call("cast", id, answer, anyBox())), // another box every try
    /** Gives this organiser's part. Says true if that finished the vote. */
    helpCount: async (id: Uint8Array, seat: number) => {
      const secret = secretBehind(state, (await read()).votes.lookup(id).keys[seat]!);
      if (!secret) throw new Error("Only an organiser from when this vote was opened can do this");
      let total: bigint | undefined;
      await again(async () => {
        total = findTotal(await read(), id, seat, secret); // again every try: another organiser could have just gone first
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
