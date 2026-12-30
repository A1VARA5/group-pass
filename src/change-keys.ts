// Midnight.js gives whoever deploys a contract one key that can replace its rules later, alone. That would beat two of three
// organisers. So right after the deploy it goes to three people, and any two of them have to sign.
// Two can repair the contract when Midnight changes its proof system. One can do nothing.
import { submitTx } from '@midnightntwrk/midnight-js-contracts';
import { ContractMaintenanceAuthority, Intent, MaintenanceUpdate, ReplaceAuthority, signatureVerifyingKey, signData, Transaction, type Signature, type SignatureVerifyingKey, type SigningKey } from '@midnightntwrk/midnight-js-protocol/v9';
import { ContractState } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import { LedgerTransaction } from '@midnightntwrk/midnight-js-types';
import type { MemberPassProviders } from './providers.js';

export const NEEDED = 2;
type Rules = Pick<ContractMaintenanceAuthority, 'committee' | 'threshold' | 'counter'>;
/** Three new key holders, and who signed for them so far. Safe to send to each other, nothing in it is secret. */
export type Change = { address: string; counter: string; holders: SignatureVerifyingKey[]; signed: [seat: number, signature: Signature][] };

const same = (a: SignatureVerifyingKey, b: SignatureVerifyingKey) => a.tag === b.tag && a.value === b.value;

/** Who can change the rules, as the chain has it. Anyone can read this. */
export async function whoCanChange(providers: Pick<MemberPassProviders, 'publicDataProvider'>, address: string): Promise<ContractMaintenanceAuthority> {
  const read = await providers.publicDataProvider.queryContractState(address as never);
  if (read === null || read.contractState.era !== 'v9') throw new Error('contract state not found');
  return read.contractState.deserialize({ v9: ContractState }).maintenanceAuthority as ContractMaintenanceAuthority;
}

function updateOf({ address, counter, holders }: Pick<Change, 'address' | 'counter' | 'holders'>): MaintenanceUpdate {
  if (holders.length !== 3 || holders.some((h, i) => holders.findIndex((x) => same(x, h)) !== i)) throw new Error('It takes three different key holders');
  const now = BigInt(counter);
  return new MaintenanceUpdate(address, [new ReplaceAuthority(new ContractMaintenanceAuthority(holders, NEEDED, now + 1n))], now);
}

/** Puts one new holder in place of an old one. Nobody has signed it yet. */
export function swapHolder(address: string, rules: Rules, leaving: string, coming: string): Change {
  if (!rules.committee.some((h) => h.value === leaving)) throw new Error('The one who leaves does not hold a key');
  const change = { address, counter: String(rules.counter), signed: [], holders: rules.committee.map((h) => (h.value === leaving ? { tag: h.tag, value: coming } : h)) };
  updateOf(change);
  return change;
}

export function sign(change: Change, rules: Rules, key: SigningKey): Change {
  if (change.counter !== String(rules.counter)) throw new Error('The key holders changed since this was written. Start again');
  const seat = rules.committee.findIndex((h) => same(h, signatureVerifyingKey(key)));
  if (seat < 0) throw new Error('This key is not one of the three');
  if (change.signed.some(([s]) => s === seat)) throw new Error('You already signed. Another key holder has to agree');
  return { ...change, signed: [...change.signed, [seat, signData(key, updateOf(change).dataToSign)]] };
}

/** Sends any change of the rules. The chain counts the signatures. */
export async function submit(providers: MemberPassProviders, update: MaintenanceUpdate): Promise<void> {
  const intent = Intent.new(new Date(Date.now() + 30 * 60_000)).addMaintenanceUpdate(update);
  const tx = Transaction.fromParts(providers.config.networkId, undefined, undefined, intent);
  await submitTx(providers, { unprovenTx: LedgerTransaction.seal('v9', 'Unproven', tx) as never });
}

export async function sendChange(providers: MemberPassProviders, change: Change): Promise<void> {
  await submit(providers, change.signed.reduce((u, [seat, signature]) => u.addSignature(BigInt(seat), signature), updateOf(change)));
  // Look at the chain, not at our own answer.
  const now = await whoCanChange(providers, change.address);
  if (now.threshold !== NEEDED || now.committee.length !== 3 || !now.committee.every((h, i) => same(h, change.holders[i]!))) throw new Error('The chain does not have these three key holders');
}

/** Right after the deploy: the one key Midnight.js made is spent on handing over to three. */
export async function shareRules(providers: MemberPassProviders, address: string, holders: SignatureVerifyingKey[]): Promise<void> {
  const key = await providers.privateStateProvider.getSigningKey(address as never);
  if (!key) throw new Error('The key that can change this contract is not on this computer');
  const rules = await whoCanChange(providers, address);
  await sendChange(providers, sign({ address, counter: String(rules.counter), holders, signed: [] }, rules, key as SigningKey));
  await providers.privateStateProvider.removeSigningKey(address as never); // worth nothing now
}
