# Group Pass

Member Pass with secret votes. The contract and the code still use the old name.

People prove they belong to a group and check in to its events, without saying who they are.

## Who does what

| Who | Can | Can't |
|---|---|---|
| Organiser | hand out invites, open events and votes, remove a member | see which member checked in or what they voted, end a vote early, join someone without an invite, undo a check in |
| Member | join once per invite, check in once per event, vote once per vote | check in twice, vote twice, change a vote, pass one check in off as another |
| Our server | pay the fee, refuse to pay | change a transaction, see secrets |
| Anyone | read the public record | tell which member a stamp belongs to |

## Who could cheat, and what stops them

| Attack | Stopped by | Tried in |
|---|---|---|
| Stranger joins with a made up invite | `join` checks the invite list | sim, real chain |
| Invite used twice | `join` removes it | sim |
| Stranger acts as organiser | `onlyOrganiser` | sim, real chain |
| Non member borrows a member's path | `path.leaf == envelope` | sim |
| Non member makes up a path | `checkRoot` | sim, real chain |
| Removed member checks in, with an old path or an old finished proof | the seat is emptied, then `resetHistory` | sim, real chain |
| Organiser's page points at the wrong seat | the seat is worked out from the checked path, not from the page | sim |
| Used invite made again, to hide the first person from `remove` | `invite` checks `seats` | sim |
| Member's own check in gives them away | nothing in it but the event, the stamp and the list version | sim, `transactions.sim.test.ts` |
| Voting twice, or with the other answer | one mark per member per vote | sim, real chain |
| Looking at the score early | answers are sealed, `count` waits for the end | sim, real chain |
| Voting after the end, also with a proof made before it | `blockTimeLt`, decided by the chain | sim, real chain |
| Changing the answer when counting | the opened answer has to match the seal | sim, real chain |
| Being counted twice | `count` removes the ballot | sim |
| Trying both answers against a seal | the salt comes from the member's 32 byte secret | sim |
| Matching one person's ballots between votes or groups | the vote and the contract are part of every mark | sim |
| Two check ins at once by one member | `usedPasses`, decided by the chain | sim, real chain |
| Using our server to pay for other things | `mustBeOurs`: one call, our contract, our eight actions, no tokens, small fee | server, real chain |
| Locking up our fee money by repeating calls | `Seen`, five minute fee time limit | server, real chain |
| Changing someone's call on the way | the member's signature and proof | real chain |
| Flooding | per visitor and per day limits, a queue of 20, size limit | server |
| Stealing the invite from server logs | it sits after the `#`, which browsers don't send, and leaves the address bar once saved | site |
| Injected scripts on the page | strict content security policy, no outside files | server, site |

A script of mine, not in this repo yet, removes each of these rules in turn, then makes them slightly wrong, and fails if no test notices.

## One attacker at a time

- **Someone reading the chain** has every transaction ever made. They learn the lists below and nothing about who came. They can't test guesses, because every secret is 32 random bytes.
- **A member who rewrites their own app** can lie in every witness. They can throw away their own membership. They can't check in twice, use somebody else's path, or come back after being removed without a new invite. One person with two invites counts as two members: the contract can't know.
- **The organiser** can invite made up people, and can remove members until one is left. Then a check in is that person. The contract can't stop this, but both show on the public record. Members have to trust the organiser with who is in, not with who came.
- **Someone with the organiser's secret** can do all of that. There is no way to change the organiser, so a stolen secret means a new contract.
- **Our server** sees an internet address and a finished call. It can refuse to pay. It can't read or change the call. A member who minds the address being seen should use a VPN or pay their own fee.
- **Whoever gives us the page** could give out a bad one that sends secrets away. Same as for any website. We send it with a strict security policy, but nobody else has checked it.
- **The indexer** can hide news or show old news. It can't make a false check in count: the chain checks again.

## How a vote works

1. The organiser opens a yes or no question with an end time.
2. A member sends a sealed answer. Everyone sees that one more person voted, and nothing else.
3. After the end, each member opens their own ballot within two days. The answer becomes public, the person doesn't.

## What still leaks, on purpose

- A vote that nobody comes back to count shows as sealed but not counted. A member who dislikes the score so far can stay away.
- When a ballot is opened, everyone can see when it was sent. If people know when you voted, they know your answer.
- Our server sees an internet address and the opened answer together. It could match them. The page says so.
- A member can prove to somebody else what they voted, so this does not stop vote buying.
- Event names, how many members, how many invites are open, how many came and when, and which invite was removed when.
- Each check in shows which version of the member list it was made against.
- The organiser can match an invite to the moment someone joined. Not to a check in.
- With few members, or if someone joins and checks in straight after, people can guess. The page says so.
- Our server sees internet addresses while it pays. It keeps counts in memory for an hour and saves nothing.
- Whoever makes the proof sees the member's secret. So: their wallet, or their own computer. Never a hosted proof server.

## Known limits

- A lost browser profile or passphrase is a lost membership. The organiser removes the old one and sends a new invite.
- The organiser needs the invite link to remove its member, so they have to keep a copy.
- Removing someone makes check ins that are on their way fail once. The page makes a new proof by itself.
- Questions are 32 letters at most. The organiser can invite made up people who then vote, and can pick a very short voting time. Both show.
- Someone removed after voting still counts.
- A removed member's seat stays empty, and earlier check ins stay counted. Events can't be closed.
- The public side is up to 8 seconds behind. An open page asks about 450 times an hour, only while someone looks at it.
- 65,536 joins at most, ever. Limits are per server process, so run one.
- A flood from many addresses can use up the daily free limit. Members can then wait or pay their own fee in another client.
- Not audited. Test networks only.
