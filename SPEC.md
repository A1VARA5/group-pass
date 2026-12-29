# Group Pass

Member Pass with secret votes. The contract and the code still use the old name.

People prove they belong to a group and check in to its events, without saying who they are.

## Who does what

| Who | Can | Can't |
|---|---|---|
| One organiser | hand out invites, open events and votes, ask for a removal or a replacement | remove or replace anyone alone, see which member checked in or what they voted, end a vote early, join someone without an invite, undo a check in |
| Two of the three organisers | remove a member, replace the third organiser | see who came or who voted what |
| Member | join once per invite, check in once per event, vote once per vote | check in twice, vote twice, change a vote, pass one check in off as another |
| Our server | pay the fee, refuse to pay | change a transaction, see secrets |
| Anyone | read the public record | tell which member a stamp belongs to |

## Who could cheat, and what stops them

| Attack | Stopped by | Tried in |
|---|---|---|
| Stranger joins with a made up invite | `join` checks the invite list | sim, real chain |
| Invite used twice | `join` removes it | sim |
| Stranger acts as organiser | `anOrganiser` | sim, real chain |
| One stolen organiser link removes people or takes the group | a different organiser has to agree | sim, real chain |
| Thief asks for something, gets replaced, and their request waits for one more yes | requests of someone who is no longer an organiser don't count | sim |
| Thief bends a yes to one new organiser into a yes to another | the request names both, who leaves and who comes | sim |
| Thief uses a call they made before they were replaced | the chain checks the list again | real chain |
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
| Using our server to pay for other things | `mustBeOurs`: one call, our contract, our nine actions, no tokens, small fee | server, real chain |
| Locking up our fee money by repeating calls | `Seen`, five minute fee time limit | server, real chain |
| Changing someone's call on the way | the member's signature and proof | real chain |
| A setting sends secrets to somebody else's proof server | `onThisPc` in `src/config.ts`, and the page may only talk to this computer | sim, server |
| Flooding | per visitor and per day limits, a queue of 20, size limit | server |
| Stealing the invite from server logs | it sits after the `#`, which browsers don't send, and leaves the address bar once saved | site |
| Injected scripts on the page | strict content security policy, no outside files | server, site |

A script of mine, not in this repo yet, removes each of these rules in turn, then makes them slightly wrong, and fails if no test notices.

## One attacker at a time

- **Someone reading the chain** has every transaction ever made. They learn the lists below and nothing about who came. They can't test guesses, because every secret is 32 random bytes.
- **A member who rewrites their own app** can lie in every witness. They can throw away their own membership. They can't check in twice, use somebody else's path, or come back after being removed without a new invite. One person with two invites counts as two members: the contract can't know.
- **One organiser, or a thief with one link** can invite made up people, and open events and votes. Made up people can vote. They can't remove anyone or replace an organiser. The other two can replace them, and after that nothing they asked for or had ready works. The people they invited stay in until two organisers remove them.
- **Two organisers together** can do everything. They can remove members until one is left. Then a check in is that person. The contract can't stop this, but it shows on the public record. Members have to trust two of the three with who is in, not with who came.
- **Whoever sets the app up** makes all three secrets at first, so they are all three organisers until the others move to their own secret. The page does that with one button and a yes from two organisers.
- **Our server** sees an internet address and a finished call. It can refuse to pay. It can't read or change the call. A member who minds the address being seen should use a VPN or pay their own fee.
- **Whoever gives us the page** could give out a bad one that sends secrets away. Same as for any website. We send it with a strict security policy, but nobody else has checked it.
- **The indexer** can hide news or show old news. It can't make a false check in count: the chain checks again.

## How a vote works

1. An organiser opens a yes or no question with an end time.
2. A member sends a sealed answer. Everyone sees that one more person voted, and nothing else.
3. After the end, each member opens their own ballot within two days. The answer becomes public, the person doesn't.

## What still leaks, on purpose

- A vote that nobody comes back to count shows as sealed but not counted. A member who dislikes the score so far can stay away.
- When a ballot is opened, everyone can see when it was sent. If people know when you voted, they know your answer.
- Our server sees an internet address and the opened answer together. It could match them. The page says so.
- A member can prove to somebody else what they voted, so this does not stop vote buying.
- Event names, how many members, how many invites are open, how many came and when, and which invite was removed when.
- Each check in shows which version of the member list it was made against.
- Which of the three organisers did what, as a code and not a name.
- An organiser can match an invite to the moment someone joined. Not to a check in.
- With few members, or if someone joins and checks in straight after, people can guess. The page says so.
- Our server sees internet addresses while it pays. It keeps counts in memory for an hour and saves nothing.
- Whoever makes the proof sees the member's secret. So: their wallet, or their own computer. Never a hosted proof server.

## Known limits

- A lost browser profile or passphrase is a lost membership. Two organisers remove the old one and one sends a new invite.
- An organiser needs the invite link to ask for a removal, so they have to keep a copy.
- A request can't be taken back and doesn't run out. It waits until a second organiser agrees.
- If two organisers lose their secrets, nobody can be removed or replaced any more.
- Removing someone makes check ins that are on their way fail once. The page makes a new proof by itself.
- Questions are 32 letters at most. An organiser can pick a very short voting time. It shows.
- Someone removed after voting still counts.
- A removed member's seat stays empty, and earlier check ins stay counted. Events can't be closed.
- The public side is up to 8 seconds behind. An open page asks about 450 times an hour, only while someone looks at it.
- 65,536 joins at most, ever. Limits are per server process, so run one.
- A flood from many addresses can use up the daily free limit. Members can then wait or pay their own fee in another client.
- Not audited. Test networks only.
