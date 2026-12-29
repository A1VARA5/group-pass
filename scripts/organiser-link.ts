// Saves three links, one per organiser. Treat each one like a password: one person, opened once.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { organiserSecretFor } from '../contract/deploy-args.js';

const network = process.env['MIDNIGHT_NETWORK'] ?? 'local';
for (const seat of [1, 2, 3] as const) {
  const file = fileURLToPath(new URL(`../.secrets/organiser-link-${seat}-${network}.txt`, import.meta.url));
  writeFileSync(file, `${process.argv[2] ?? 'http://127.0.0.1:8080'}/#organiser=${Buffer.from(organiserSecretFor(network, seat)).toString('hex')}\n`, { mode: 0o600 });
  console.log(`Saved in ${file}`);
}
