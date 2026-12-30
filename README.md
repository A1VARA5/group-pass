# Group Pass

[![checks](https://github.com/A1VARA5/group-pass/actions/workflows/checks.yml/badge.svg)](https://github.com/A1VARA5/group-pass/actions/workflows/checks.yml)

You turn up to an event and check in. Everyone can see that a member came. Nobody can see it was you, not even the people running it.

Voting is the fun bit. Your answer gets sealed and nobody opens it, ever. Two organisers get the total out without opening a single vote, and the contract checks they didn't lie. Yes, that sounds made up. No, I didn't invent the maths, it's called ElGamal and it's from 1985.

It runs on [Midnight](https://midnight.network), a blockchain where you can prove something is true without showing the thing itself. I built this to learn it properly, and I'm sharing it because most of what I learned came from breaking it.

**Test networks only, and nobody outside has checked it yet.** Copy from it, learn from it, just don't run your country's election on it.

![Left: what only you see, a member who voted. Right: what everyone sees, three sealed votes and no names](docs/voted.png)

The purple side is yours and stays on your computer. The green side is all the public gets.

## What it does

- Three organisers run it. Any of them can send invite links, and each link works once.
- Members join, check in to events and vote yes or no.
- Members need a wallet but no money in it, the app pays the fees.
- Counting a vote takes two organisers, so one of them can be on holiday.
- Kicking somebody out takes two as well, and their old proofs stop working too.
- If one organiser's link gets stolen, the other two can lock the thief out.
- Changing the rules takes two of three key holders. I can't do it alone either.

## Holes I fell into, so you don't have to

**One voter, one very secret result.** My first count was happy to open a vote with one person in it. Result: yes 1, no 0. Great secret. Now it takes at least 3 votes, and the contract checks that before any organiser gives their part, because a part is public forever.

**The same stamp in two groups.** Your check in leaves a stamp that nobody can link to you. Except mine didn't have the group in it. Use the same secret in two groups that both have an event called "Meetup" and you get the same stamp twice, so anyone can see it's one person. My page makes a new secret for every group, so it never bit anybody, but the contract shouldn't count on that. All my tests passed, by the way. [MIP-0021](https://github.com/midnightntwrk/midnight-improvement-proposals/blob/main/mips/mip-0021-domain-separation.md) says to put the contract's own address in the hash, and now it's in there. So read the boring documents.

**Two people press vote in the same second.** Both change the same number, so one of them fails. Now there are 16 boxes and you land in a random one. If you still clash, the page tries again and you never notice.

**A late vote doesn't count, but I still pay for it.** It gets into a block, fails there, and the fee is gone. So "the server took it" doesn't mean it worked. Read the chain.

**It got too big to put online.** 12 actions, and the chain said no: a contract has to fit in one transaction. Now it's 10. Check that early, not after you've built all 12 like me.

**I locked the rules forever and felt very clever.** Then I read that Midnight still updates its proof system, so a contract nobody can change would just die one day. Now it's two keys out of three.

**The quick simulator says yes too easily.** It runs your contract as normal JavaScript, and that's looser than the real circuit. So my tests ask the compiled circuit as well.

## What it still can't hide

Some of this I can make better. Some of it is just how it is.

| Hole | Can it be fixed? |
|---|---|
| In a tiny group people can guess it was you | Only by having more people. The page warns you |
| If 3 people vote and 2 of them compare notes, they know the third | Same. 3 is the minimum, not a good number |
| Two organisers working together can open a single vote. They see an answer and no name, but if they know when you voted, they know it's yours | It's a trade. Ask for all three and it's safer, until one loses their laptop and the vote is dead |
| If everybody says yes, everybody knows what you said | No, that's what a total is |
| You can prove to somebody how you voted, so it won't stop people buying votes | Not here. It's a hard problem and I haven't solved it |
| Two organisers can kick out or replace whoever they want | It shows on the chain. Pick organisers who don't always agree with each other |
| Two key holders can change the rules | Same, it shows, and I'd rather have that than a dead group |
| The server that pays your fee sees your internet address | Run it yourself, or use a VPN. It saves nothing, but you're taking my word for that |
| Nobody outside has checked any of this | Yes. That's where you come in |

Every attack I could think of, and what stops it, is in [SPEC.md](SPEC.md).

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

## How I try to break it

- 179 quick tests on the contract and the server, 56 on the website. Most of them are me trying to cheat.
- One test takes a finished call of every kind and changes every value in it, one at a time. That's 1,375 changes. Three get through, and those are three numbers the contract doesn't use.
- Another one is a proper cheater: it takes every check out of the app, makes a proof anyway, and sees if the real rules catch it.
- `npm run break-rules` breaks my own safety rules, one at a time, 122 ways. If no test complains, my tests are rubbish. It takes a while, go make a coffee.
- The whole thing on a real local chain with a real browser: join, check in, three people voting at once, count, kick someone out, replace an organiser, replace a key.

I've also used Member Pass, the smaller app this grew out of, with my own Lace wallet on the Preprod test network. It worked. The wallet took hours to sync, so start that first and then go and live your life. I haven't done the voting with Lace yet.

## Where things are

| | |
|---|---|
| `contract/member-pass.compact` | the rules everyone has to follow, start here |
| `contract/count.ts` | how the total is found without opening a vote |
| `src/change-keys.ts` | the two out of three who can change the rules |
| `src/server/rules.ts` | what the server agrees to pay for |
| `ui/src/` | the website |
| `src/test/` | `*.sim.test.ts` are the quick ones, the other two need a chain |

It started as a smaller app called Member Pass, so you'll see that name in the code.

## Next

1. Try the voting with Lace on a public test network.
2. A shared pot of test money that only moves if a vote passes.
3. Somebody who isn't me trying to break it.

Found a hole? Tell me first please, then post it and take the credit, you've earned it.

## Who made this

MANIFESTA. If you use it, learn something from it or break it, tag me, I want to see it: [@MAN1FE5TA on X](https://x.com/MAN1FE5TA), [@a1vara5 on Telegram](https://t.me/a1vara5), or `aivara5` on Discord. My other stuff is on [manifesta.sh](https://www.manifesta.sh/).

Apache 2.0, so use it for whatever you like and keep the licence. The skeleton comes from Midnight's own starter kit, mnkit, same licence. Not made or approved by Midnight.
