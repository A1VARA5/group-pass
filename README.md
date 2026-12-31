# Group Pass

[![checks](https://github.com/A1VARA5/group-pass/actions/workflows/checks.yml/badge.svg)](https://github.com/A1VARA5/group-pass/actions/workflows/checks.yml)
[![licence: look, run, ask before you copy](https://img.shields.io/badge/licence-ask%20before%20you%20copy-d29922)](LICENSE)
[![built on Midnight](https://img.shields.io/badge/built%20on-Midnight-6f42c1)](https://midnight.network)
[![Compact 0.37.0](https://img.shields.io/badge/Compact-0.37.0-6f42c1)](https://docs.midnight.network)
[![a test app, break it](https://img.shields.io/badge/a%20test%20app-break%20it-d29922)](docs/test-network.md)
[![not audited yet](https://img.shields.io/badge/audited-not%20yet-d29922)](SPEC.md)
[![say hi on X](https://img.shields.io/badge/say%20hi-%40MAN1FE5TA-000000?logo=x)](https://x.com/MAN1FE5TA)
[![or on Telegram](https://img.shields.io/badge/or%20here-%40sh1nz0u-26A5E4?logo=telegram&logoColor=white)](https://t.me/sh1nz0u)

This is a test app, not a product. I made it to learn how to build on [Midnight](https://midnight.network), then spent most of my time trying to break it. It's all here so you can read it, run it, learn from it and break it more than I did. If you want to put it in your own thing, [ask me first](LICENSE).

You check in at an event and vote on stuff, and nobody can see it was you. Not even the people running it. There are a few ways to still guess, and they're [all written down](#what-it-cant-hide).

**Test networks only. [Beo Halfhand](https://halfhand.dev) did a peer review, twice, and found real holes both times. Most of them are closed now, some are still open, and both kinds are written down below. Beo hasn't looked at this version yet and it was never a full audit, so please don't run anything serious on it.**

![Left: what only you see, a member who voted. Right: what everyone sees, three sealed votes and no names](docs/voted.png)

Purple is your side. Green is all everyone else gets.

## How Midnight does this

On a normal blockchain everybody sees everything. On Midnight you send a proof instead. It says "I followed the rules", and it doesn't say how or who.

Here's what happens when you check in:

1. Your secret sits in your browser. The chain only has a list of sealed envelopes, one for each member, and one of them was made from your secret.
2. The contract runs on your computer first, with your secret, and that's where the proof comes from. It says "one of these envelopes is mine", and not which one.
3. My server adds the fee. It gets the finished call with the proof, never your secret.
4. The chain checks the proof, adds one stamp and counts one more person.

And this is the actual code, a bit shortened:

```
export circuit checkIn(eventId: Bytes<32>): [] {
  const secret = memberSecret();                       // yours, never sent
  pathOf(envelopeFor(secret, memberRandomness()));     // one of the envelopes is mine

  const stamp = disclose(stampFor(secret, eventId, kernel.self().bytes));
  assert(!stamps.lookup(disclose(eventId)).member(stamp), "You already checked in to this event");
  stamps.lookup(disclose(eventId)).insert(stamp);      // everyone sees this
}
```

The words you'll keep seeing:

- `ledger` is what's on the chain. Everyone can read all of it, forever.
- `witness` is something from the user's computer, like that secret. The user can lie there, so the contract has to check it. This is the one people get wrong.
- `circuit` is a rule you make a proof for.
- `disclose()` means "yes, I know this becomes public". The compiler makes you write it. It hides nothing and protects nothing, it only stops you from leaking something by accident.
- `assert` is where you say no.

**Why the stamp works.** It's a hash of your secret, the event and the group. Come twice and it's the same stamp, so the chain refuses. Go to another event and it's a different one, so nobody can connect the two.

**How votes get counted without opening them.** Every vote is locked with the organisers' keys, and locked votes can be added together while they're still locked. After the end two of the three organisers open the total together. The contract checks it, so they can't make up a number. If those two are crooks they could open single votes too, more about that [below](#what-it-cant-hide).

**Why there's a server.** Fees on Midnight are paid in DUST, which slowly grows from the NIGHT you hold. A new member has none, so mine pays for them.

**Who sees your secret.** Whoever makes the proof. So do it in your wallet or on your own computer, never on a proof server that belongs to somebody else.

## Don't trust AI too much. Or me

Ask any AI if your contract is safe and it'll say yes, very nicely. Tests can lie to you as well. I had 179 of them, all green, and then I put 20 people on it at the same time and 14 couldn't get in. lol

So don't take my word for anything in here either. Run it, change something, see if it falls over.

## Stuff that went wrong, so you can skip it

**One organiser could read every single vote.** This is the worst one. Every vote is locked three times, once for each pair of organisers, and I used the same random number for all three. Add two of the locks, take away the third, and the vote falls out. No second organiser, no trace, nothing.

196 tests were green. Breaking all my rules one by one didn't find it either, because no rule was missing. The idea was wrong. It only came out when the code got attacked from zero, without my notes, and then it took about 3 minutes. My own test had tried every lock alone and never two together.

Now every pair has its own random number and its own lock. If you do any crypto yourself, get somebody who hasn't read your explanation to break it.

**20 people press the button, 6 get in.** Every call has a work budget, and by default you get exactly what you need right now. Someone else lands first, you need a tiny bit more, and the chain says no. So now every call takes some spare, [contract/roomy.ts](contract/roomy.ts) shows how.

**My fix for that was broken too.** Part of the budget is actually a refund. I asked for too much of it and every single call got refused. My test was green the whole time, because it only compared numbers and never asked the real thing.

**Everyone was waiting for everyone.** My server paid one fee, waited for the block, then did the next one. Person 20 waited 6 minutes. You only need to pick the coins one by one, the payments can go together.

**The page lied.** If the server died halfway it said "you said no in your wallet, so nothing happened". Nope, it might have worked. Kill your own server in the middle of a payment and read what your page says. It's painful.

**One voter, one very secret result.** My first version would count a vote with one person in it. Yes 1, no 0. Great secret. Now it needs at least 3.

**Same stamp in two groups.** Checking in leaves a stamp nobody can link to you. But I forgot to put the group in it, so the same secret in two groups gave the same stamp, and anyone could see it's one person. Put the contract's own address in the hash.

**Two people vote in the same second.** Both change the same number, so one fails. Now there are 16 boxes and you land in a random one. If you still bump into someone the page tries again.

**Failed votes still cost money.** A late vote gets into a block, fails in there, and the fee is gone. "The server took it" doesn't mean it worked. Go and read the chain. Now my server tries every call on its own copy of the chain first, and only pays if it would work.

**It got too big to put online.** I had 12 actions and the chain said no, a contract has to fit in one transaction. Now it's 10. Check that early, don't build all 12 first like me.

**I locked the rules forever and felt very clever.** Midnight still changes its proof system, so a contract nobody can update just dies one day. Now two of three people can change it.

**The quick simulator says yes too easily.** It runs your contract as normal JavaScript, the real circuit is stricter. Ask both.

**The thing that checks my tests was lying as well.** It breaks a rule and waits for a test to fail. On a busy computer some slow tests just ran out of time, and it went "yep, a test noticed". Running out of time isn't noticing. Now it has to be a real fail, and an untouched copy has to pass first.

**2 minutes to vote wasn't 2 minutes.** I tried it with my own wallet and missed my own vote. The clock started when I pressed the button, then signing and waiting for the block ate half of it. The robots were quick enough, so no test ever said a word. Now there's a spare minute, and the shortest one on the page is 5.

**One organiser could make up members.** Invite two fake friends, vote with both, wait for one real person, and you know what they said. It was in my list of things I can't hide, and that was lazy, because I could stop it. Now one organiser asks for an invite and a different one says yes. It's slower for a big event, somebody has to press yes for every guest. I'd still take it.

**A phone with a fast clock could never vote.** The chain takes a call that ends within an hour, but it counts from its own clock. I used the full hour, so a phone running a few minutes fast could be refused every single time. Now it ends 20 to 30 minutes from now, so there's room for a wrong clock.

**That same end time could give you away.** Beo pointed at this one as well. It was written down to the second, by your phone's own clock, right next to the time of the server that pays. The gap between the two is a bit different for every phone, so somebody reading the chain could sometimes recognise you from one visit to the next. In my test with 20 made up people it worked far too often. Now every call ends on a full ten minutes, and that hides most of it, not all. If your clock is minutes off, a call can still end ten minutes too early or too late, and no good clock does that. Beo worked it out: with a clock 187 seconds slow it's about 28 calls out of 100. So let your phone set its own time. I don't know how well any of this works on real phones.

**My server could have read your vote.** The page asks my server what's on the chain, and it believed every word. So a crooked server shows you three counting keys of its own, you lock your vote with those, and it reads your answer. Then it says "didn't work", the page tries again with the real keys, and you never notice. My SPEC said the server can't read a vote. It could.

[Beo Halfhand](https://halfhand.dev) found that one in a peer review and proved it 4 times out of 4. Now the organisers post a vote link in the group chat, with a fingerprint of the real keys in it. If my server shows you other ones, your page refuses to vote. So never let the same server tell you something and also be the only one who can confirm it.

**And my fix for that still had a hole.** The vote link only says that everybody got the same three keys. Each organiser looked for their own key in there, found it, all good, and nobody asked about the third one. So a crooked server puts its own key in the third seat, picked so it cancels out one of the real ones, and then it can open every vote with nobody's help. I wrote the attack and it read a yes and a no right, with two honest organisers saying the link is fine.

The contract always checked that somebody knows the secret behind a key. The page just never saw that proof, it only had my server's word for it. Now every key comes with its proof, and your page checks all three before you can vote. And all three organisers look at the link before it goes in the group, because a proof says the key is real, not who it belongs to.

**One wrong link and your organiser secret was gone.** Open somebody else's organiser link and it quietly replaced yours, and yours could be the only copy. Beo found that too. Now the page asks first.

**The counting could open one vote, and nobody had to be a crook except my server.** I found this one while trying to be nastier than Beo. Counting is two organisers unlocking whatever is in the boxes, and their pages ask my server what's in the boxes. So a crooked server shows them boxes with your vote and two empty ones of its own. They press the button like they should, out comes 1, and that's your answer. Then it says "didn't work", and my page was so helpful that it tried again up to 6 times by itself. That's up to 6 people for one press each.

Now an organiser's browser remembers the first set of sealed votes it helped with and never gives its part for another one. The server gets one try for each question instead of all of them, and after that the real count doesn't work in that browser any more, so they notice. I wrote here that it could still read that one vote. That was wrong, it could read all of them.

**One press, and everybody's vote was out.** Put the first vote in the box once, the second one twice, the third one four times, the fourth one eight times. Two organisers count it like always, and the total comes out as one number. Say it's 13. That's 8 and 4 and 1, so number one, three and four said yes. Everybody's answer, in one go, and my "it only gets one try" was worth nothing.

It only came out because I sent in a fresh attacker that didn't believe my own sentence. Now every vote carries a proof that only the voter can make, for this question and for all three of its locks together. Nobody can put a vote in twice, or bend it, or bring it over from another question. And before anybody counts, everybody who voted sees the same 32 digit number and their own vote in it. An organiser has to paste the number another organiser sent, so the server can't swap the votes after everybody looked. If yours is missing, somebody's lying, so tell them to stop.

Beo looked at my first fixes again and found the last two holes too, the made up third key and the 1, 2, 4, 8, without knowing I was already on them. I ran Beo's attacks on this version, and now the page says no to both.

![What a voter sees when the vote is over: your vote is in there, 3 sealed votes, and the 32 digit number to compare](docs/compare.png)

**My own fix opened the next hole.** An organiser who got their secret from somebody else should swap it for a new one. A crooked server could trick my page into throwing the good one away, so I kept all the old ones. Safe, I thought. But then the page also said "your counting key is in this vote" about a key from back then, and an old key is exactly the one somebody else may have. So now making a new code is enough: from then on the old secret only counts the votes you already had the link of.

**"Didn't work" was sometimes a lie.** My server says it's paid, then the connection drops while the page looks for it. The page said it failed and threw your invite link away, but the invite was on the chain. Nobody attacked anything, that's just a train with bad wifi. Now it says that it doesn't know, and you keep the link. My first fix only looked at the sending. The look right after that could fail too, and then it still said "didn't work".

**The right total, says who?** The chain only takes a total that fits the sealed votes. But the page doesn't show you the chain, it shows you what my server says about the chain. So it could just show another number, and under it I had written "the contract checked the total". Now the organiser who finishes the count gets a warning if the record says something else than their own browser worked out. That catches a simple lie. A careful one still gets through, because half of what their browser works with comes from my server too. The page says it can't check that, and so do I.

**The server could switch off my own warnings.** Some of them sat in the votes part of the page, and that part is only there if the record says you belong in it. But the record comes from my server. So it says you're not an organiser any more, that whole part is gone, and the warning about a wrong total goes with it. Or it shows a result while people are still voting, so the page thinks it's all over and stops looking for your vote. Now those warnings show up no matter what the record says about you, and a result from before the end is a warning too.

And one of my tests about what a server can say was green for nothing, because the lies never even arrived. So watch a test fail once before you believe it.

**A space got past my server.** The page reads the chain through my server, and it should only read our own contract. My check looked for `$address`. Write `$ address` and it means the same thing, but the check didn't see it. So anyone could use up my key for their own app. Check the same text you read.

**A box nobody could read.** In Safari's engine it was white with nearly white text. Every test passed. Look at your own screenshots.

![A dropdown in Safari's engine: a white box with nearly white text in it](docs/fail-white-box.png)

It says "Who leaves". Yeah.

## Break it

Easy way in: open `contract/member-pass.compact`, delete one of the `assert` rules, then `npm run compile:fast && npm run test:sim`. Something should scream. If nothing does, you found a hole, tell me.

Or let it do that by itself:

```bash
npm run break-rules
```

It breaks my safety rules one at a time, over a hundred ways, and checks that a test notices. Takes ages, go make a coffee.

What I've thrown at it so far:

- a member who cheats: takes all the checks out of the app and makes a proof anyway
- a finished call with every value changed, one at a time, 1,768 times
- 20 people doing the same thing at the same second
- pulling the plug: indexer gone, node gone, server killed in the middle of a payment
- a stolen organiser link
- Chrome, Firefox and the engine Safari uses, with real proofs on a local chain
- an older version on Midnight's public Preprod test network, first with wallets run by a script, then me with my own Lace wallet: invite, join, check in, vote, count

What I haven't done: this version on Preprod (only on a local chain so far), a room full of real people, and a full audit. All the attacks and what stops them are in [SPEC.md](SPEC.md).

## What it can't hide

- Whoever sent you the invite knows you're a member, and so does the organiser who said yes to it. They just can't see what you do after that.
- Everyone sees when a check in or a vote happened. Walk in alone at 7 and check in at 7:01, and yeah, that was you.
- Tiny group? People can guess it was you. The page warns you.
- 3 people vote and 2 of them talk, so they know the third one. An organiser could do that with two fake members, so every invite needs a second organiser to say yes. If they say yes without asking who it's for, that doesn't help.
- Everyone says yes, so everyone knows what you said. That's just maths.
- Two organisers together can open one vote whenever they want. They get an answer and no name, but if they know when you voted they know it's yours.
- You can prove to somebody how you voted, so it won't stop people buying votes.
- The page still reads the member list only through my server. A crooked one can leave you out of the list it shows you, and then it knows which visitor is you, because your call is the one that doesn't come. It doesn't even have to make one up, an old list from before you joined does the same. If your page suddenly says you're not a member, ask your organisers before you try again. It can also show you a list where only your place is real. Then your call does come, so it knows it's you, and you notice nothing. I tried to stop that one and made it worse: one lie could lock you out for good. So it stays open until the page can read the chain from a second place.
- A crooked server can still leave votes out and put its own in, and then the total says something about the few that are left. That only works if nobody compares: whoever voted sees the number and their own vote in it, and can't have been left out. So send the number around before you count, and wait for more than one person to say yes. If you don't trust whoever runs the server, two organisers can also each run their own copy of this on their own computer and count from there. Then they read the chain themselves.
- The server that pays your fee sees your internet address. It doesn't save it, but you only have my word for that. Run your own.

## Run it

Linux, or Ubuntu on Windows. You need Node 22 and Midnight's [Compact tools](https://docs.midnight.network/getting-started/installation).

```bash
compact update 0.37.0
git clone https://github.com/A1VARA5/group-pass
cd group-pass
npm ci
npm run compile
npm run typecheck && npm run test:sim
npm run test:unit --workspace ui
```

No blockchain needed for that, it's the quick tests: 242 on the contract and server, 154 on the website. For a real test network go to [docs/test-network.md](docs/test-network.md). A wallet can take hours to sync the first time, so start that and go live your life.

Already have a group on the older version? It can't be updated to this one, because what's stored on the chain changed. You need a new contract and have to invite everybody again, sorry.

`npm audit` will complain about 20 things, none of them high. Most come in with Midnight's own wallet packages. Don't run `npm audit fix --force`, it throws out the Midnight tool this runs on and puts in a really old one.

## Where to look

| | |
|---|---|
| `contract/member-pass.compact` | the rules, start here |
| `contract/count.ts` | counts votes without opening them |
| `contract/roomy.ts` | the spare budget, so a crowd fits |
| `src/server/payer.ts` | pays the fee, so members don't need money |
| `src/server/tryout.ts` | tries a call on a copy of the chain before we pay for it |
| `src/change-keys.ts` | two of three people can change the rules |
| `src/test/cheat.sim.test.ts` | the cheater |
| `src/test/tampered.sim.test.ts` | the 1,768 changes |
| `src/test/crooked-count.sim.test.ts` | the server that reads votes during the count |

## Can you use it?

Read it, run it, attack it, learn from it, you don't have to ask for any of that. Copying it into your own project, putting it up somewhere else or handing it in as yours needs my written yes first, so message me and tell me what for. The whole thing is in [LICENSE](LICENSE), it's one page and I wrote it so you can actually read it.

It was Apache 2.0 before, and whoever got it back then keeps that. The parts that came from Midnight's own template stay Apache too, they're in [NOTICE](NOTICE).

Found a way to cheat? [Tell me here](SECURITY.md). Want to change something? [Read this first](CONTRIBUTING.md), it's short. And [don't be a dick](CODE_OF_CONDUCT.md).

MANIFESTA: [@MAN1FE5TA on X](https://x.com/MAN1FE5TA), [@sh1nz0u on Telegram](https://t.me/sh1nz0u), `aivara5` on Discord.
