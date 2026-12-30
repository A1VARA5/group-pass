import { expect, it } from 'vitest';
import { randomSecret } from '../../contract/witnesses.js';
import { circuitAgrees } from './circuit.js';
import { group, name } from './group.js';
import { play } from './random-votes.js';

it('the circuit check notices a proof that says something else', async () => {
  const g = await group();
  await g.by(g.bosses[0], 'setEvent', name('Pizza?'), true);
  await circuitAgrees(g.sim, 'setEvent');
  await expect(circuitAgrees(g.sim, 'setEvent', (p) => ({ ...p, privateTranscriptOutputs: [{ ...p.privateTranscriptOutputs[0], value: [randomSecret()] }] }))).rejects.toThrow();
});

play([5, 6, 7, 8]);
