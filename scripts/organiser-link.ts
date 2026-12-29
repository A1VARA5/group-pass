// Saves the link that makes a browser the organiser. Treat it like a password: open it once, never send it.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { organiserSecretFor } from '../contract/deploy-args.js';

const network = process.env['MIDNIGHT_NETWORK'] ?? 'local';
const secret = organiserSecretFor(network);
const file = fileURLToPath(new URL(`../.secrets/organiser-link-${network}.txt`, import.meta.url));
writeFileSync(file, `${process.argv[2] ?? 'http://127.0.0.1:8080'}/#organiser=${Buffer.from(secret).toString('hex')}\n`, { mode: 0o600 });
console.log(`Saved in ${file}`);
