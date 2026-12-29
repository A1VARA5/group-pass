// Everything the page can do with the contract.
import { findDeployedContract } from "@midnightntwrk/midnight-js-contracts";
import { indexerPublicDataProvider } from "@midnightntwrk/midnight-js-indexer-public-data-provider";
import type { ContractAddress } from "@midnightntwrk/midnight-js-protocol/v9/compact-runtime";
import { again } from "@/lib/again";
import { indexerAt, type Settings } from "@/lib/pass";
import {
  activeOrganiserSecret, CompiledMemberPassContract, createInitialPrivateState, ledger, PRIVATE_STATE_ID, pureCircuits, randomSecret,
  type Ledger, type MemberPassPrivateState,
} from "./contract";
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
  const contract = await findDeployedContract(providers, {
    compiledContract: CompiledMemberPassContract, contractAddress: address as ContractAddress, privateStateId: PRIVATE_STATE_ID,
  });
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
    join: () => again(() => contract.callTx.join()),
    checkIn: (id: Uint8Array) => again(() => contract.callTx.checkIn(id)),
    openEvent: (id: Uint8Array) => again(() => contract.callTx.openEvent(id)),
    openVote: (id: Uint8Array, ends: bigint) => again(() => contract.callTx.openVote(id, ends)),
    cast: (id: Uint8Array, answer: boolean) => again(() => contract.callTx.cast(id, answer)),
    count: (id: Uint8Array, answer: boolean) => again(() => contract.callTx.count(id, answer)),
    invite: (code: Uint8Array) => again(() => contract.callTx.invite(pureCircuits.inviteHash(code))),
    remove: (invite: Uint8Array) => again(() => contract.callTx.remove(invite)),
    swapOrganiser: (leaving: Uint8Array, coming: Uint8Array) => again(() => contract.callTx.swapOrganiser(leaving, coming)),
  };
}
export type Pass = Awaited<ReturnType<typeof openPass>>;
