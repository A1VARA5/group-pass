# Putting it on a test network

Never use a wallet with real money in it.

Preview works with wallets made by the scripts. Lace couldn't sync there when I tried on 29 December 2026, so if real people with Lace should use it, pick Preprod.

1. Make a file called `.env.preview` with `MIDNIGHT_PREVIEW_ALICE_SEED` (puts the contract up), `MIDNIGHT_PREVIEW_BOB_SEED` (pays the fees) and `MIDNIGHT_PRIVATE_STATE_PASSWORD` (16 characters or more). Use new wallets. Both need test NIGHT from the faucet, the scripts turn it into DUST.
2. `npx mnkit deploy --network preview`. The first run makes three organiser secrets in `.secrets/`. Back them up. The address goes in `deployments/preview.json`.
3. `npm run site`, then `MIDNIGHT_NETWORK=preview npm start`
4. `MIDNIGHT_NETWORK=preview npm run organiser-link https://your.site` saves three organiser links in `.secrets/`. Keep one, give the other two to two people you trust
5. Now all three of you open the page, press "Make my organiser code" and swap the old codes for the new ones. Before that you have all three secrets on your computer, so it isn't really two out of three yet

For Preprod do the same with `PREPROD` and `.env.preprod`, plus `BLOCKFROST_PROJECT_ID`. That key is part of the indexer address, so the page never gets the address. It asks our server, which passes on only the page's own questions about our contract (`src/server/indexer.ts`).

I've done the Preprod steps with Member Pass, the smaller app this grew out of. Group Pass itself has only been on a local chain so far.

| Setting | Default | |
|---|---|---|
| `PORT`, `HOST` | 8080, 127.0.0.1 | |
| `PER_VISITOR_PER_HOUR` | 20 | calls the server pays for |
| `PER_DAY` | 500 | the same, for everyone together |
| `READS_PER_VISITOR_PER_HOUR` | 3000 | reading the chain through the server |
| `READS_PER_DAY` | 40000 | keep it under your Blockfrost plan |
| `BEHIND_PROXY` | false | `true` only behind your own proxy that sets `X-Forwarded-For` |
