// The proof server sees every secret, so a setting must never be able to move it to another computer.
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
const proofServer = async (network: string, url?: string) => {
  vi.stubEnv('MIDNIGHT_NETWORK', network);
  vi.stubEnv('BLOCKFROST_PROJECT_ID', 'preprod' + 'x'.repeat(8));
  vi.stubEnv('MIDNIGHT_PROOF_SERVER', url);
  return (await import('../config.js')).getConfig().proofServer;
};

for (const network of ['local', 'preview', 'preprod']) {
  it(`${network}: this computer is fine, any other is refused, with https too`, async () => {
    expect(await proofServer(network)).toBe('http://127.0.0.1:6300');
    for (const ok of ['http://localhost:6301', 'http://[::1]:6300', 'http://proof:6300']) { vi.resetModules(); expect(await proofServer(network, ok)).toBe(ok); }
    for (const bad of ['http://prove.example.com', 'https://prove.example.com', 'http://192.168.1.5:6300', 'http://127.0.0.1.example.com:6300', 'http://localhost@example.com', 'file:///x', 'nonsense']) {
      vi.resetModules();
      await expect(proofServer(network, bad), bad).rejects.toThrow('The proof server has to run on this computer');
    }
  });
}
