# Putting it on a test network

Never use a wallet with real money in it.

Preview works with wallets made by the scripts. Lace couldn't sync there when I tried on 29 December 2026, so if real people with Lace should use it, pick Preprod.

1. Make a file called `.env.preview` with `MIDNIGHT_PREVIEW_ALICE_SEED` (puts the contract up), `MIDNIGHT_PREVIEW_BOB_SEED` (pays the fees) and `MIDNIGHT_PRIVATE_STATE_PASSWORD` (16 characters or more). Use new wallets. Both need test NIGHT from the faucet, the scripts turn it into DUST. If many people will use it at the same time, send the NIGHT to the fee wallet in several smaller payments and not one big one. Every piece of NIGHT makes its own DUST coin, and paying a fee locks a coin until the next block
2. `npx mnkit deploy --network preview`. The first run makes three organiser secrets and three change keys in `.secrets/`. Back them up. The address goes in `deployments/preview.json`.
3. `npm run site`, then `MIDNIGHT_NETWORK=preview npm start`
4. `MIDNIGHT_NETWORK=preview npm run organiser-link https://your.site` saves three organiser links in `.secrets/`. Keep one, give the other two to two people you trust
5. Now all three of you open the page, press "Make my organiser code" and swap the old codes for the new ones. Before that you have all three secrets on your computer, so it isn't really two out of three yet. Do it before the first vote, because whoever had the secrets when a vote was opened can read it forever
6. Then all three press "Get ready to count". Without that nobody can open a vote

The change keys are the ones that can repair the contract later, two out of three. Give them to three people too. Each of them runs `MIDNIGHT_NETWORK=preview npm run change-key mine` on their own computer and sends you the line it prints, that part isn't secret. Then you put it in place of one of yours:

```bash
export MIDNIGHT_NETWORK=preview
CHANGE_KEY=1 npm run change-key swap <the old line> <their line>
CHANGE_KEY=2 npm run change-key agree swap-key-preview.json
CHANGE_KEY=2 npm run change-key agree swap-key-preview.json yes
```

The first `agree` only shows who goes out and who comes in. Call both of them and compare before you say `yes`. A file that swaps more than one key is refused, because three new keys in one file means somebody is taking over. `CHANGE_KEY=1 npm run change-key who` shows the three that are on the chain right now.

If a rule ever has to be replaced, for example because Midnight changed its proof system, build the new one with `npm run compile` and then two of the three do this:

```bash
CHANGE_KEY=1 npm run change-key repair checkIn
CHANGE_KEY=2 npm run change-key agree repair-checkIn-preview.json
CHANGE_KEY=2 npm run change-key agree repair-checkIn-preview.json yes
```

`agree` compares the file with the second person's own build and refuses if it isn't the same rule. So both of you need the same code, and both should read it first. The old rule goes out and the new one comes in within one transaction, so there is never a moment without it.

Wait until no vote is open. The mark that stops somebody from voting twice could come out different under new rules.

A group from before the version with the 32 digit number can't be repaired into it, because its list of fields is another one. Start a new contract and invite everybody again.

One thing you can't change like this is the list of fields. The chain keeps data by place and doesn't care about names, so if you swap two `ledger` lines the new rule reads the wrong list, and nothing complains. I tried it on a small contract and the helper became the owner. So `contract/live-layout.json` remembers where everything is, and `repair` and `agree` both refuse when your build doesn't match it. A test tells you even earlier. You want other fields? That's a new contract, put it online as a new group and run `npm run change-key layout` first.

For Preprod do the same with `PREPROD` and `.env.preprod`, plus `BLOCKFROST_PROJECT_ID`. That key is part of the indexer address, so the page never gets the address. It asks our server, which passes on only the page's own questions about our contract (`src/server/indexer.ts`).

Group Pass has been through all of it on Preprod on 30 December 2026, first with wallets run by a script, then by me with Lace. That was before I fixed the votes (it's in the README, first story). The version with that fix has been through inviting, checking in, voting and counting there too, but only with wallets run by a script. The one you're looking at now, with the 32 digit number, has only run on a local chain so far. Lace signs each step, so give a vote at least 5 minutes.

| Setting | Default | |
|---|---|---|
| `PORT`, `HOST` | 8080, 127.0.0.1 | |
| `PER_VISITOR_PER_HOUR` | 100 | calls the server pays for. A room on one Wi-Fi is one visitor, so set it above your number of guests |
| `PER_DAY` | 500 | the same, for everyone together |
| `READS_PER_VISITOR_PER_HOUR` | 15000 | reading the chain through the server |
| `READS_PER_DAY` | 40000 | keep it under your Blockfrost plan. An open page asks about 450 times an hour, so this is around 89 hours of open pages for everyone together. 100 people with the page open use it up in under an hour |
| `BEHIND_PROXY` | false | `true` only behind your own proxy that sets `X-Forwarded-For` |
