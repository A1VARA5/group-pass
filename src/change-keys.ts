// Midnight.js gives whoever deploys a contract one key that can replace its rules later, alone. That would beat two of three
// organisers. So right after the deploy it goes to three people, and any two of them have to sign.
// Two can repair the contract when Midnight changes its proof system. One can do nothing.
import { submitTx } from '@midnightntwrk/midnight-js-contracts';
import { ContractMaintenanceAuthority, ContractOperationVersion, ContractOperationVersionedVerifierKey, Intent, MaintenanceUpdate, ReplaceAuthority, signatureVerifyingKey, signData, Transaction, VerifierKeyInsert, VerifierKeyRemove, type Signature, type SignatureVerifyingKey, type SigningKey } from '@midnightntwrk/midnight-js-protocol/v9';
import { ContractState } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import { LedgerTransaction } from '@midnightntwrk/midnight-js-types';
import type { MemberPassProviders } from './providers.js';
import { expiry } from '../contract/roomy.js';

export const NEEDED = 2;
type Rules = Pick<ContractMaintenanceAuthority, 'committee' | 'threshold' | 'counter'>;
type Asked = { address: string; counter: string; signed: [seat: number, signature: Signature][] };
/** Three new key holders, and who signed for them so far. */
export type Swap = Asked & { holders: SignatureVerifyingKey[] };
/** One action of the contract gets a new rule, the way the compiler wrote it (a verifier key, as hex). */
export type Repair = Asked & { action: string; rule: string; replaces: boolean };
/** Safe to send to each other, nothing in it is secret. */
export type Change = Swap | Repair;

const same = (a: SignatureVerifyingKey, b: SignatureVerifyingKey) => a.tag === b.tag && a.value === b.value;

/** Who can change the rules, as the chain has it. Anyone can read this. */
export const whoCanChange = async (providers: Pick<MemberPassProviders, 'publicDataProvider'>, address: string): Promise<ContractMaintenanceAuthority> =>
  (await stateOf(providers, address)).maintenanceAuthority as ContractMaintenanceAuthority;

/** The rule the chain uses for one action, or nothing if the action is switched off. */
export const ruleOf = async (providers: Pick<MemberPassProviders, 'publicDataProvider'>, address: string, action: string): Promise<Uint8Array | undefined> =>
  (await stateOf(providers, address)).operation(action)?.verifierKey;

async function stateOf(providers: Pick<MemberPassProviders, 'publicDataProvider'>, address: string): Promise<ContractState> {
  const read = await providers.publicDataProvider.queryContractState(address as never);
  if (read === null || read.contractState.era !== 'v9') throw new Error('contract state not found');
  return read.contractState.deserialize({ v9: ContractState });
}

function updateOf(change: Change): MaintenanceUpdate {
  const { address, counter } = change;
  if ('rule' in change) {
    const put = new VerifierKeyInsert(change.action, new ContractOperationVersionedVerifierKey('v4', Buffer.from(change.rule, 'hex')));
    // The chain wants the old one gone first. Both are in one step, so there is never a moment without a rule.
    return new MaintenanceUpdate(address, change.replaces ? [new VerifierKeyRemove(change.action, new ContractOperationVersion('v4')), put] : [put], BigInt(counter));
  }
  const { holders } = change;
  if (holders.length !== 3 || holders.some((h, i) => holders.findIndex((x) => same(x, h)) !== i)) throw new Error('It takes three different key holders');
  const now = BigInt(counter);
  return new MaintenanceUpdate(address, [new ReplaceAuthority(new ContractMaintenanceAuthority(holders, NEEDED, now + 1n))], now);
}

/** Puts one new holder in place of an old one. Nobody has signed it yet. */
export function swapHolder(address: string, rules: Rules, leaving: string, coming: string): Swap {
  if (!rules.committee.some((h) => h.value === leaving)) throw new Error('The one who leaves does not hold a key');
  const change: Swap = { address, counter: String(rules.counter), signed: [], holders: rules.committee.map((h) => (h.value === leaving ? { tag: h.tag, value: coming } : h)) };
  updateOf(change);
  return change;
}

/** Who leaves and who comes. A file can hold three new keys while its sender says "it's only my new one", and that would hand them everything. */
export function oneSwap(change: Swap, rules: Pick<Rules, 'committee'>): { leaves: string; comes: string } {
  const now = rules.committee.map((h) => h.value), next = change.holders.map((h) => h.value);
  const leaves = now.filter((h) => !next.includes(h)), comes = next.filter((h) => !now.includes(h));
  if (leaves.length !== 1 || comes.length !== 1 || next.length !== 3) throw new Error('A file may swap exactly one key. Don\'t agree to this one');
  return { leaves: leaves[0]!, comes: comes[0]! };
}

/** Puts the rule from my own build on the chain. Nobody has signed it yet. */
export function repair(address: string, rules: Rules, action: string, now: Uint8Array | undefined, mine: Uint8Array): Repair {
  if (now && Buffer.from(now).equals(mine)) throw new Error(`The chain already has this rule for ${action}`);
  return { address, counter: String(rules.counter), signed: [], action, rule: Buffer.from(mine).toString('hex'), replaces: now !== undefined };
}

/** Before agreeing: a bad rule could let anybody in, and you can't see that by looking at it. So build it yourself. */
export function mustMatchMyBuild(change: Repair, mine: Uint8Array): void {
  if (!Buffer.from(mine).equals(Buffer.from(change.rule, 'hex'))) throw new Error(`Your own build makes another rule for ${change.action}. Don't agree until you both build from the same code`);
}

type Field = { name: string; index: number | number[]; exported?: boolean };
/** Every field of the contract, one line each: its place, its name and what it holds. From the compiler's contract-info.json. */
export const fieldsOf = ({ ledger }: { ledger: Field[] }): string[] =>
  ledger.map(({ name, index, exported: _, ...holds }) => `${[index].flat().join('.')} ${name} ${JSON.stringify(holds)}`);

/** A new rule reads the data that is already there, and the chain keeps that by place, not by name. Swap two lines of the
    contract and the rule reads the wrong list, without an error. Both builds would agree, so comparing rules doesn't show it. */
export function mustFitOldData(live: string[], build: { ledger: Field[] }): void {
  if (!Array.isArray(build.ledger) || !build.ledger.length || !live.length) throw new Error("I can't see where the fields are. Run npm run compile again");
  const mine = fieldsOf(build), wrong = live.length === mine.length ? live.findIndex((f, i) => f !== mine[i]) : Math.min(live.length, mine.length);
  if (wrong >= 0) throw new Error(`Your contract keeps its data in another place than the live one (contract/live-layout.json): "${live[wrong] ?? 'nothing'}" is now "${mine[wrong] ?? 'nothing'}". Don't repair with this, the rule would read the wrong data`);
}

export function sign<C extends Change>(change: C, rules: Rules, key: SigningKey): C {
  if (change.counter !== String(rules.counter)) throw new Error('The key holders changed since this was written. Start again');
  const seat = rules.committee.findIndex((h) => same(h, signatureVerifyingKey(key)));
  if (seat < 0) throw new Error('This key is not one of the three');
  if (change.signed.some(([s]) => s === seat)) throw new Error('You already signed. Another key holder has to agree');
  return { ...change, signed: [...change.signed, [seat, signData(key, updateOf(change).dataToSign)]] };
}

/** Sends any change of the rules. The chain counts the signatures. */
export async function submit(providers: MemberPassProviders, update: MaintenanceUpdate): Promise<void> {
  const intent = Intent.new(expiry(Date.now())).addMaintenanceUpdate(update);
  const tx = Transaction.fromParts(providers.config.networkId, undefined, undefined, intent);
  await submitTx(providers, { unprovenTx: LedgerTransaction.seal('v9', 'Unproven', tx) as never });
}

export async function sendChange(providers: MemberPassProviders, change: Change): Promise<void> {
  await submit(providers, change.signed.reduce((u, [seat, signature]) => u.addSignature(BigInt(seat), signature), updateOf(change)));
  // Look at the chain, not at our own answer.
  if ('rule' in change) {
    const rule = await ruleOf(providers, change.address, change.action);
    if (!rule || !Buffer.from(rule).equals(Buffer.from(change.rule, 'hex'))) throw new Error('The chain does not have the new rule');
    return;
  }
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
