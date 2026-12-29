# Group Pass

[![checks](https://github.com/A1VARA5/group-pass/actions/workflows/checks.yml/badge.svg)](https://github.com/A1VARA5/group-pass/actions/workflows/checks.yml)

You turn up to an event and check in. Everyone can see that a member came. Nobody can see it was you, and that includes the person running it.

Voting works the same way. Your answer is sealed until the vote ends, then you open it yourself, and it gets counted without your name on it.

It runs on [Midnight](https://midnight.network), a blockchain where you can prove something is true without showing the thing itself. Test networks only for now, and nobody outside has audited it, so please don't run anything serious on it.

![Left: what only you see, a member who voted yes. Right: what everyone sees, one sealed vote and no names](docs/voted.png)

Purple side is yours and stays on your computer. Green side is all the public gets.

## What it does

- The organiser sends invite links. Each one works once.
- Members join, check in to events and vote yes or no.
- Members need a wallet but no money in it. The app pays the fees.
- The organiser can remove somebody, and their old proofs stop working too.

## What it can't hide

I'd rather you read this here than find out later.

- In a group of three you can guess who came. The page tells you when the group is small.
- If somebody knows the moment you voted, they can work out your answer once votes are opened.
- You have to come back within two days of the vote ending, or yours isn't counted.
- You can prove to somebody how you voted, so it won't stop people buying votes.
- The server that pays the fee sees your internet address. It doesn't save it, but you're taking my word for that.
- There is one organiser with one secret. If that gets stolen, the whole group is gone. That's what I'm fixing next.

The full list, with every attack I could think of and what stops it, is in [SPEC.md](SPEC.md).

## Run it

You need Linux (or Ubuntu on Windows), Node 22 and Midnight's [Compact tools](https://docs.midnight.network).

```bash
compact update 0.37.0
git clone https://github.com/A1VARA5/group-pass
cd group-pass
npm ci
npm run compile
npm run typecheck && npm run test:sim
npm run test:unit --workspace ui
```

Those are the quick tests, no blockchain needed. GitHub runs the same ones on every push.

To put it on a test network there's [docs/test-network.md](docs/test-network.md).

## How it's tested

- 87 quick tests on the contract and the server. Most of them are me trying to cheat.
- 42 on the website code.
- The whole thing on a real local chain, with a real browser: join, check in, vote, get counted, get removed.
- I also have a script that breaks the safety rules one at a time, 86 ways so far, and checks that a test notices. It isn't in this repo yet.

I haven't tested it with the Lace wallet yet. Mine is still syncing.

## Where things are

| | |
|---|---|
| `contract/member-pass.compact` | the rules everyone has to follow, 190 lines, start here |
| `src/server/rules.ts` | what the server agrees to pay for |
| `ui/src/` | the website |
| `src/test/` | `*.sim.test.ts` are the quick ones, the other two need a chain |

It started as a smaller app called Member Pass, so you'll see that name in the code.

## Next

1. Two out of three organisers have to agree before anybody gets removed.
2. A shared pot of test money that only moves if a vote passes.
3. Getting somebody who isn't me to try and break it.

Found a hole? Tell me on [X](https://x.com/MAN1FE5TA) before you post it, please.

## Licence

Apache 2.0. The project skeleton comes from Midnight's own starter kit, mnkit, which has the same licence.
