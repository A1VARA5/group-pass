// Sends a call with some work budget to spare.
//
// Midnight.js gives a call exactly the budget it needs right now. If somebody else's call lands first, the
// lists are a bit longer, ours needs a bit more, and the chain refuses it (error 104, "ran out of gas budget").
// With 20 people in the same minute most of them were refused. The numbers below come from
// src/test/room.sim.test.ts, which lets 20 others go first. They only make the fee a little higher.
import { createUnprovenCallTx, submitTx } from '@midnightntwrk/midnight-js-contracts';
import { communicationCommitmentRandomness, ContractCallPrototype, ContractState, Intent, Transaction, type RunningCost, type Transcript } from '@midnightntwrk/midnight-js-protocol/v9';
import { encodeContractKeyLocation, hashVerifierKey, LedgerTransaction, SucceedEntirely } from '@midnightntwrk/midnight-js-types';

// Deleted bytes are money back, not a cost. Claim more than the call really frees and the chain refuses it, so this one goes down.
export const ROOM: RunningCost = { readTime: 600_000_000n, computeTime: 800_000_000n, bytesWritten: 5_000n, bytesDeleted: -3_000n };

// Midnight.js wants a number too, for the things it sends by itself, like a deploy.
export const TTL_SECONDS = 1800;
/**
 * When a call runs out: a full ten minutes, at least twenty from now. The chain takes an hour at most, by its own clock, so there's room for a phone that runs fast.
 * "Thirty minutes from this second" would stand on the chain to the second. Next to the fee's own time it shows how fast this phone is
 * and how wrong its clock goes, and that is enough to recognise people from one visit to the next.
 */
export const expiry = (now: number): Date => new Date(Math.ceil((now + 1_200_000) / 600_000) * 600_000);

/** A block comes every few seconds, so after this long something is wrong. */
export const LONGEST_WAIT_MS = 180_000;
/** Nobody knows if it landed. Never tried again by itself, because the first one may still count. */
export const LOST = "We lost the connection halfway. It may still have worked, so wait a minute and look at this page again before you retry.";

const atLeast0 = (n: bigint) => (n < 0n ? 0n : n);
type Part = { gas: RunningCost };
export const withRoom = <T extends Part>(part: T, room: RunningCost = ROOM): T => ({
  ...part,
  gas: {
    readTime: part.gas.readTime + room.readTime, computeTime: part.gas.computeTime + room.computeTime,
    bytesWritten: part.gas.bytesWritten + room.bytesWritten, bytesDeleted: atLeast0(part.gas.bytesDeleted + room.bytesDeleted),
  },
});

export type RoomyOptions = { compiledContract: unknown; contractAddress: string; privateStateId: string; circuitId: string; args: readonly unknown[]; /** Runs when the call is made and nothing has left yet. */ beforeSend?: () => Promise<void> };

/** The call, not proven yet. Only for a contract that moves no coins, like ours: those would need more than this. */
export async function roomyTx(providers: any, options: RoomyOptions) {
  const { contractAddress, circuitId } = options, { networkId } = providers.config;
  const { calls } = await createUnprovenCallTx(providers, options as never) as unknown as { calls: any[] };
  const [call] = calls;
  if (calls.length !== 1 || !call) throw new Error('This only knows calls to one contract');
  const found = await providers.publicDataProvider.queryContractState(contractAddress);
  const op = found?.contractState.deserialize({ v9: ContractState }).operation(circuitId);
  if (!op) throw new Error(`Operation '${circuitId}' is undefined for contract '${contractAddress}'`);
  const [first, second] = call.public.partitionedTranscript as [Transcript<any> | undefined, Transcript<any> | undefined];
  const intent = Intent.new(expiry(Date.now())).addCall(new ContractCallPrototype(
    contractAddress, circuitId, op, first && withRoom(first), second && withRoom(second),
    call.private.privateTranscriptOutputs, call.private.input, call.private.output, communicationCommitmentRandomness(),
    encodeContractKeyLocation({ contractAddress, circuitId, verifierKeyHash: hashVerifierKey(op.verifierKey) }),
  ));
  const tx = Transaction.fromPartsRandomized(networkId, undefined, undefined, intent);
  return LedgerTransaction.seal('v9', 'Unproven' as never, tx);
}

/** The same as submitCallTx, for a contract that never changes its private state in a call, like ours. */
export async function roomyCall(providers: any, options: RoomyOptions) {
  const { circuitId } = options;
  const { beforeSend, ...rest } = options, unprovenTx = await roomyTx(providers, rest);
  await beforeSend?.();
  // Once it's paid, an error only means that we didn't see what happened. The page has to say that, and not that it failed.
  let paid = false;
  const midnightProvider = Object.create(providers.midnightProvider ?? null, { submitTx: { value: async (tx: unknown) => { const id = await providers.midnightProvider.submitTx(tx); paid = true; return id; } } });
  // Without an end it waits for a call that never shows up until somebody closes the page.
  const publicDataProvider = Object.create(providers.publicDataProvider ?? null, { watchForTxData: { value: (id: unknown) => providers.publicDataProvider.watchForTxData(id, { maxWaitMs: LONGEST_WAIT_MS }) } });
  const record = await submitTx({ ...providers, midnightProvider, publicDataProvider }, { unprovenTx: unprovenTx as never, circuitId: circuitId as never }).catch((cause: unknown) => { throw paid ? new Error(LOST, { cause }) : cause; });
  // Not Midnight.js's own error: that one has the record in its message, so an indexer could answer with "You already voted" as the hash and the page would say so.
  if (record.status !== SucceedEntirely) throw Object.assign(new Error('The call is in a block and failed there'), { code: 'MIDNIGHT_JS_C_TX_FAILED' });
  return { public: record };
}
