// The quick tests run the contract as JavaScript, which is looser than the real circuit.
// This asks the compiled circuit too: could a proof for this call be made? Idea learned from Codicil.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { proofDataIntoSerializedPreimage } from '@midnightntwrk/onchain-runtime-v4';
import { check, jsonIrToBinary } from '@midnightntwrk/zkir-v3';
import { zkConfigPath } from '../../contract/index.js';

const none = new Uint8Array(0);
const circuits = new Map<string, Uint8Array>();
export async function circuitAgrees(sim: unknown, name: string, change: (proof: any) => any = (p) => p): Promise<void> {
  const last = (sim as any).lastContext?.callProofDataTrace?.at(-1);
  if (!last?.publicTranscript?.length) throw new Error('the last call left nothing to check');
  const p = change(last);
  const ir = circuits.get(name) ?? jsonIrToBinary(readFileSync(join(zkConfigPath, 'zkir', `${name}.zkir`), 'utf8'));
  circuits.set(name, ir);
  await check(proofDataIntoSerializedPreimage(p.input, p.output, p.publicTranscript, p.privateTranscriptOutputs, name), {
    lookupKey: async () => ({ proverKey: none, verifierKey: none, ir }),
    getParams: async () => { throw new Error('this check needs no maths files'); },
  });
}
