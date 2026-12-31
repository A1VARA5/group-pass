# Group Pass

Check in and vote without saying who you are. The contract is called `member-pass`.

People prove they belong to a group and check in to its events, without saying who they are.

## Who does what

| Who | Can | Can't |
|---|---|---|
| One organiser | open and close events, open votes, ask for an invite, a removal or a replacement | invite, remove or replace anyone alone, count or open a vote alone, see which member checked in, end a vote early, join someone without an invite, undo a check in |
| Two of the three organisers | invite somebody, count a vote, remove a member, replace the third organiser. Outside the app: open a single vote, or see the score early | see who came, or whose vote it was from the vote itself |
| Two of the three key holders | change the contract's rules, replace the third key | do it without everyone seeing it on the chain |
| Member | join once per invite, check in once per event, vote once per vote | check in twice, vote twice, change a vote, pass one check in off as another |
| Our server | pay the fee, refuse to pay, show a false record | change a finished call, see secrets, open a vote made from the vote link. It can leave votes out of a count, see below |
| Anyone | read the public record | tell which member a stamp belongs to |

## Who could cheat, and what stops them

| Attack | Stopped by | Tried in |
|---|---|---|
| Stranger joins with a made up invite | `join` checks the invite list | sim, real chain |
| Invite used twice | `join` removes it | sim |
| Stranger acts as organiser | `anOrganiser` | sim, real chain |
| One stolen organiser link removes people or takes the group | a different organiser has to agree | sim, real chain |
| One organiser invites fake friends and votes as all of them | an invite needs a different organiser to agree | sim, real chain |
| A request for an invite passes for a request to remove, or the other way round | `invite` wants an invite nobody used, `remove` wants a used one | sim |
| Thief asks for something, gets replaced, and their request waits for one more yes | requests of someone who is no longer an organiser don't count | sim |
| Thief bends a yes to one new organiser into a yes to another | the request names both, who leaves and who comes | sim |
| Our server puts another organiser's name on a request, so that the wrong one gets the phone call | the name has to be the same on the record the call is made from (`lookFirst`) | `real-page` tests |
| Our server shows a request nobody made, so that agreeing to it becomes the first yes | agreeing sends an end that's long over, and the contract only takes that when a request really waits | `real-page` tests |
| Our server puts a 17th box in the record, so the sum looks right while the contract opens something else | the page adds up the same 16 boxes and refuses any other number of them (`boxesOf`) | `real-page` tests |
| Our server changes the votes after everybody compared | an organiser puts in the number another organiser sent, and the page checks it against the record the call is made from | `real-page` tests, site |
| One organiser makes a code that starts like the new organiser's code and asks for that one | whoever agrees pastes the whole code they got from the new organiser, and the page compares all of it (`sameCode`) | page tests, site |
| Thief waits for months for a second yes | requests run out after a week at most | sim |
| Thief uses a call they made before they were replaced | the chain checks the list again | real chain |
| Non member borrows a member's path | `path.leaf == envelope` | sim |
| Non member makes up a path | `checkRoot` | sim, real chain |
| Removed member checks in, with an old path or an old finished proof | the seat is emptied, then `resetHistory` | sim, real chain |
| Organiser's page points at the wrong seat | the seat is worked out from the checked path, not from the page | sim |
| Used invite made again, to hide the first person from `remove` | `invite` checks `seats` | sim |
| Member's own check in gives them away | nothing in it but the event, the stamp and the list version | sim, `transactions.sim.test.ts` |
| Voting twice, or with the other answer | one mark per member per vote | sim, real chain |
| An organiser proves one secret and counts with another, one everybody knows | `getReady` asks for the secret once and uses it for both | sim |
| One organiser looks at the score early, or counts alone | every answer is sealed to pairs of organisers, `helpCount` waits for the end and wants two different ones | sim, real chain |
| One organiser adds and subtracts the locks until a vote falls out | every pair has its own randomness and its own lock, made by the voter's own app. `cast` also refuses the same one twice, which catches a broken app. A voter who wants their own vote to be read can always manage that | sim, every combination up to twice each |
| Somebody works out the total after only one organiser helped | their part is no use without a second organiser's secret | sim |
| A key holder sends a file with three keys of their own and says "it's only my new one" | `oneSwap` allows one key per file, and nothing is signed before you say yes | sim, real chain |
| Voting after the end, also with a proof made before it | `blockTimeLt`, decided by the chain | sim, real chain |
| Saying a wrong total | it has to fit both parts and all the sealed votes added up | sim, real chain |
| Giving a made up part, or somebody else's | the proof shows it was made with the secret behind that counting key | sim |
| Picking a counting key that cancels out the others | `getReady` proves you know the secret behind yours | sim |
| Voting for more than one, like 5 yes votes | the answer is a yes or a no inside the proof, nothing else fits | sim |
| Sending a vote that isn't sealed | the randomness can't be zero | sim |
| Checking in to a closed event, also with a proof made before | its stamp list is gone | sim, real chain |
| Matching one person's votes or check ins between groups | the contract's address is part of every mark and every stamp, the way MIP-0021 asks | sim |
| Two organisers opening the total of one or two votes, which says who said what | `helpCount` wants at least 3 votes before anybody gives a part | sim |
| Changing any one value in a finished call | the proof holds the call together, and the chain runs it again to check what was read | sim, `tampered.sim.test.ts`, 1,768 changes |
| Two check ins at once by one member | `stamps`, decided by the chain | sim, real chain |
| Using our server to pay for other things | `mustBeOurs`: one call, our contract, our ten actions, no tokens, small fee | server, real chain |
| Making our server pay for calls that fail | `tryout.ts` applies the call to a copy of the chain, right before the fee | server, real chain |
| Locking up our fee money by repeating calls | `Seen`, five minute fee time limit | server, real chain |
| Our server or the indexer shows counting keys of its own, to read the votes made with them | the vote link carries a fingerprint of the real keys. The page checks it on the very record the vote is made from, the first link wins, and without one nobody votes | sim, `lying-server.sim.test.ts`, page tests, site |
| Our server puts a key of its own next to two real ones, picked so it cancels one of them out | every counting key has a proof next to it that somebody knows its secret, made for this group and this key. `getReady` checks it, and the pages check it again: before an organiser gives out a link, when a link is opened, and on the very record a vote or a count is made from (`keysReal`) | sim, `lying-server.sim.test.ts`, page tests |
| Our server shows a vote on the old keys of organisers who moved to a new secret, because somebody has those | making a new code is enough for a page to stop trusting the secret before it. That one only counts votes whose link this browser already held (`secretBehind`), so the page says "Your counting key is not in this vote" | page tests |
| Our server is a few blocks behind, or acts like it, and an organiser agrees to a set without the last votes | the page waits until the newest block it can see is from after the end (`contract/block-time.ts`). A server that lies about that too can still spoil a count | page tests |
| Our server shows an event early to one person, to know their stamp when it really opens | a new event has 8 random bytes in it, so nobody knows it before the organiser's call is made | page tests |
| Our server answers with a text that makes the page say something else, like "you said no in your wallet" | the page only knows the texts our server really has, whole. An error from the network is always the same sentence (`ui/src/midnight/quiet.ts`), and a call that failed in a block never brings words of the record with it (`contract/roomy.ts`). Once a call has left, the page says that it can still go through, whatever comes after it | page tests |
| Our server keeps a vote back and sends it after the person picked something else | the page keeps the locks of every try and says that the one in there is from an earlier try. The first one counts, that can't be undone | page tests |
| Somebody opens a second vote or event that looks the same, with bytes behind the name that nobody sees | the page would never make that name, so it says "not made by this page". Two events with the same name get a number. Letters from other alphabets that look the same are not caught | page tests |
| One organiser and our server put a key of their own in the third seat, with a real proof | the third organiser looks at the link too, and their page says their key is missing. If the record leaves that organiser out as well, a page that has seen them on it before gives an alarm for that. Only a warning: see the known limits | page tests, site |
| Our server makes up a question and asks organisers to count it | an organiser's browser only counts votes whose link was opened there | page tests |
| An organiser link replaces the secret somebody already has | the page asks first and keeps the old one until there's a yes | page tests |
| Our server shows the organisers false boxes with every vote in them, weighed 1, 2, 4, 8, so one total is everybody's answer | every vote comes with a proof that only somebody who knows all three locks can make, for this group, question and mark. `cast` checks it, and an organiser's browser checks that the boxes hold exactly the sum of the votes on the list, each one once (`votesReal`), on the record the call is made from | `crooked-count` sim, `real-page` tests |
| Our server shows an old record for one look, so that the checks have nothing to look at | the organiser's secret comes out only for a question whose link this browser holds and for the set of votes it agreed to. Anything missing is a no (`countingSecret` in `contract/witnesses.ts`) | `lying-server` sim, `real-page` tests |
| Our server puts one real lock of a vote next to two of its own, so that every pair of organisers opens another sum | one proof stands for all three locks, each with a weight that comes out of all three (`voteMark`, `lockWeight`) | `real-page` tests |
| Our server shows an earlier end and has the votes so far counted | the end is in the vote link, and whoever opened the vote gives out no link with an end they didn't ask for, whatever the server said about their call | page tests |
| An organiser's clock runs ahead, so they agree to the votes before the last one is in and can't count any more | the page also asks the server for the time and waits until both say it's over | page tests |
| Our server hides a vote that landed, so that nobody gets to the comparing | whoever's page was told that their vote landed gets an alarm at every stage before the result (`HIDDEN`), from 90 seconds after it landed. Also when another vote of theirs is in there, or when the server hides the member or the whole question with it. Nothing warns somebody who never opens the page again | page tests |
| Our server shows a result while people still vote, so the page thinks it's over | the contract takes no total before the end, so the page shows a warning and no result, and nobody can vote on that record. A clock may be five minutes slow, so in the last five minutes this isn't caught | page tests |
| Our server shows a total that isn't it | the chain only takes the right one, but the page shows what our server says. The organiser who came second keeps the total from their own press and gets an alarm when the record says something else, or when two tries give two totals. That alarm doesn't depend on what the record says about them. That catches a simple lie, not a careful one: see the known limits | page tests |
| Our server leaves votes out and puts its own in, so the total says something about the few that are left | the page shows organisers and voters a number over all the sealed votes, and looks for the voter's own vote with the very locks that left this browser. An organiser whose own vote is missing gives no part, unless they press "Count without my vote", which is only there when nobody told their page that it landed. The rest is up to people: they have to compare | page tests, site |
| Our server shows the organisers one set of votes after the other | `sealed` in `contract/witnesses.ts`: a browser gives its part for one set only, also with two tabs open. Once agreed it's never taken back, not even when the call goes wrong | `crooked-count` sim, page tests |
| One member sends a vote with a broken proof, so that nobody can count | `cast` checks the proofs too | sim |
| Changing someone's call on the way | the member's signature and proof | real chain |
| A setting sends secrets to somebody else's proof server | `onThisPc` in `src/config.ts`, and the page may only talk to this computer | sim, server |
| Whoever deployed it, or one key holder, replaces the contract's rules | the deploy hands that power to three keys and any two have to sign (`src/change-keys.ts`). Anyone can read the three on the chain | sim, real chain |
| A repair reads the old data wrongly because two fields swapped places | `contract/live-layout.json` against the new build, for the one who asks and the one who agrees (`mustFitOldData`) | sim, real chain |
| Flooding | per visitor and per day limits, a queue of 50, size limit, junk doesn't count for the daily limit | server |
| Stealing the invite from server logs | it sits after the `#`, which browsers don't send, and leaves the address bar once saved | site |
| Injected scripts on the page | strict content security policy, no outside files | server, site |

Three things keep that table honest.

`npm run break-rules` removes each rule in turn, then makes them slightly wrong, and fails if no test notices.

`src/test/cheat.sim.test.ts` is a cheater who rewrote their app. It takes every check out of the code on their side, so nothing stops them there, and then asks the real circuit if their proof would hold. An honest call goes through the same way first, because if that one failed too, a refusal would prove nothing.

`src/test/tampered.sim.test.ts` takes one finished call of every kind and changes every value in it, one at a time. The compiled circuit has to refuse the ones the proof covers, and the chain's own replay has to refuse a lie about what was read. Four changes get through, and the test names them: the end date on a second yes, three times, and the total from the organiser who goes first. The contract doesn't use those. This is about changing a call that already exists. Building a new lying one is what the cheater above does.

## One attacker at a time

- **Someone reading the chain** has every transaction ever made. They learn the lists below and nothing about who came. They can't test guesses, because every secret is 32 random bytes.
- **A member who rewrites their own app** can lie in every witness. They can throw away their own membership. They can't check in twice, use somebody else's path, or come back after being removed without a new invite. One person with two invites counts as two members: the contract can't know.
- **One organiser, or a thief with one link** can open events and votes, and ask for things. They can't invite or remove anyone, or replace an organiser. They can ask the others to invite a "friend" who is really them, so ask who an invite is for. They can also use a link they asked for themselves instead of sending it. The other two can replace them, and after that nothing they asked for works. New votes don't use their key, and if our server shows one that does, the organiser who moved is warned by their own page. The others can't see it. In votes that were already open they keep their counting seat, so together with one other organiser they can still open those. Fake people who got in that way can vote, and stay in until two organisers remove them. They can close an event early, and a closed one can't be opened again.
- **Two organisers together** can do everything. They can invite made up people. They can remove members until one is left. Then a check in is that person. The contract can't stop this, but it shows on the public record. They can also open a single sealed vote, or the score before the end, with a program of their own. It gives them an answer and a moment, not a name. Members have to trust two of the three with who is in and with their answers, not with who came.
- **Whoever sets the app up** makes all three organiser secrets and all three change keys. So they are everybody, until the others move to a secret and a key only they know. Votes opened before that can be read by them forever. The page swaps secrets with one button and a yes from two organisers, `npm run change-key` does the same for the keys.
- **Two key holders together** can replace any rule, so they can do anything, including to old votes that aren't counted yet. It shows on the chain. Give the keys to people who don't answer to each other.
- **Whoever put the contract online** also chose what it started with. Nobody proves that part. If you join a group you don't trust, compare the contract's keys with the ones you build from this repo, and look at the first state.
- **Our server** sees an internet address and a finished call. It can refuse to pay, and it can't change a finished call. The page also reads the chain through it, so it can show a false record. With false counting keys it could have read votes, that's what the vote link stops. At the count it can leave votes out and put its own in, and so learn how the ones it left in add up. That's once for each question, and twice if one organiser helps it. If it leaves in only one real vote, that's one person's answer. Each organiser puts in the number another one sent, and the page refuses a message with a second number in it, also one that's written another way or cut off, if 16 digits or more are left over with no letter between them. So two honest organisers can only count the same votes. Whoever compares the number and finds their own vote is always in that sum, so the more people compare, the less it says. If nobody compares, nothing stops it. Organisers who don't trust the server can also count from their own copy of it. With a wrong member list it can still find out which calls are somebody's. Leave one person out, and only their page says "you are not a member" and only their call doesn't come. Or show a list where only one place is real: if a call comes, it's that member's. The server says no to it, the page tries again on the true list, and that person notices nothing. A true but old list works too: one from before the newest member joined leaves only them out, and one from when a single person was in fits only that one. On 31 December 2026 I tried to let the browser remember the longest list it had seen. A false list of the same length got around it, and one false look locked a member out for good, so it's gone again. Not fixed. That needs a second place to read the chain from. A member who minds the address being seen should use a VPN or pay their own fee.
- **Whoever gives us the page** could give out a bad one that sends secrets away. Same as for any website. We send it with a strict security policy, but nobody else has checked it.
- **The indexer** can hide news, show old news or show a false record, the same as our server above. It can't make a false check in count: the chain checks again.

## How a vote works

1. An organiser opens a yes or no question with an end time. Their page checks that their own counting key is in it and gives them the vote link. They send it to the other two organisers, whose pages check the same for theirs, and then it goes in the group. Every page also checks the proof next to each of the three keys. Post it where our server isn't in between, like the group chat. Two real keys that belong to two honest organisers are enough: whoever holds only the third one can't open a vote.
2. A member opens the link and sends a sealed answer. Everyone sees that one more person voted, when, into which box, and against which version of the member list. Not who, and not what. That's all a member has to do.
3. A minute after the end, organisers and everybody who voted see a 32 digit number over all the sealed votes. The organisers send theirs to the group, and the others say if theirs is the same and their own vote is in it.
4. Then two of the three organisers each paste the number another organiser sent them and press a button. The page checks it on the very record it counts from, so the server can't swap the votes after everybody looked. The first one gives their part, which is two values, one for each organiser who could come second. The second one gives theirs, and the total comes out. The contract checks it against the sealed votes and then deletes them from the current record.

Under that it's ElGamal, a well known way to add up numbers while they're locked. Each answer is a 1 or a 0, locked three times, once for each pair of organisers. Every lock has its own randomness. With the same one in all three, any organiser could cancel out the other two and read the vote alone, and that's how it was until 30 December 2026. The locks add up, so the total can be opened without opening any answer. Each organiser's counting key is made from the secret they already have, and the contract checks that it's the same one, so there's nothing new to lose.

Votes go into 16 boxes, and the page picks one at random. With a single box, two people voting in the same second would knock each other out.

## What still leaks, on purpose

- The total. If everyone said yes, that gives the answers away. If three people vote and two of them compare notes, they know the third. One organiser with two made up members could too, and that's why an invite takes two organisers. The minimum of 3 stops the total from being one person's answer, it doesn't stop somebody who controls the other votes.
- When each vote was sent, and into which box. Not what it said. The end time of a call is always a full ten minutes (`expiry` in `contract/roomy.ts`). That hides most of how wrong the clock of a phone is, not all: near a step, a clock that's minutes off ends ten minutes too early or too late. By Beo Halfhand's numbers that shows in about 28 of 100 calls at 187 seconds slow, 11 at 81 and 1 at 20.
- Blockchains don't forget. The sealed votes leave the current record after counting, but old blocks keep them. If two of the three secrets leak in ten years, those votes can be opened then.
- A member can prove to somebody else what they voted, so this does not stop vote buying.
- Event names, how many members, how many invites are open, how many came and when, which invite was removed when, and which organiser asked for an invite.
- Each check in and each vote shows which version of the member list it was made against.
- Which of the three organisers did what, as a code and not a name. Someone who uses the same organiser secret in two groups has the same code in both: the contract gets its organisers before it has an address, so the address can't be part of it.
- An organiser can match an invite to the moment someone joined. Not to a check in.
- Our server gets every call from somebody's internet address, so it can match an address to a check in or a sealed vote. It can also hold an event back for up to an hour while it shows it to one person, and then that person is stamped before it opens for everybody.
- With few members, or if someone joins and checks in straight after, people can guess. The page says so.
- Our server sees internet addresses while it pays. It keeps counts in memory for an hour and saves nothing.
- Whoever makes the proof sees the member's secret. So the page only offers their wallet or their own computer, never a hosted proof server. A wallet follows its own settings, though: Lace can also use a remote server. We can't see or change that, so the page tells people to check.

## Known limits

- The page can't prove a total. The chain never takes a wrong one, but our server can show one. The second organiser's browser works the total out from the first organiser's part, and that part comes through our server without a proof. If it's bent from the first look, that browser finds a wrong total and has no warning. Closing this needs a proof next to the part, or a second place to read the chain from.
- If our server tells an organiser that their vote landed when it didn't, that organiser can't help count that vote, also later. The other two can. Done to two of them, the vote has no result.
- Nobody can force the organisers to look at the vote link. If one organiser and our server work together, they can put a key of their own in the third seat, and then they read every vote. Only the third organiser's page can see that, so wait for all three before the link goes in the group.
- The proofs next to the keys use a hash that Midnight may change one day. Then the pages refuse votes that were opened before, and the organisers have to get ready again on a repaired contract.
- Whoever only holds the page and not the link sees the vote but can't answer it.
- A lost browser profile or passphrase is a lost membership. Two organisers remove the old one and agree on a new invite.
- An organiser needs the invite link to ask for a removal, so they have to keep a copy.
- Every invite takes two organisers and two calls. That's slow for a big event.
- If opening a vote goes wrong and another organiser opens the same question with another end, the first one can't help count that vote. The other two can.
- An organiser who makes a new code while a vote is open can only count the votes whose link they already have. The same goes for one who takes a new organiser link while their own code is still waiting: until that code is in, their key counts for nothing new. The page says so next to the button.
- A finished call is good for 20 to 30 minutes, and our server has it. So "it didn't work" is only the server's word: it can send the call later. The page says that.
- Someone who joined with two invites is two members. Removing one leaves the other, so remove every invite you gave them.
- Two organisers who both gave their part, with a server that holds both back: then the server knows the total and nobody else does. Not single answers.
- A request can't be taken back. The page asks for six days, the contract allows a week at most.
- If two of the three organisers from when a vote was opened never come back, that vote has no result.
- A vote with fewer than 3 answers stays sealed for good. Its boxes stay on the record too.
- The mark that stops a second vote is made with Midnight's quick hash, because with the permanent one every vote takes a proof twice the size. The quick one may change in a later version of Midnight. So don't change the contract's rules while a vote is open, or somebody could vote twice.
- If two organisers lose their secrets, nobody can be removed or replaced any more.
- Removing someone makes check ins that are on their way fail once. The page makes a new proof by itself.
- Two votes in the same box at the same moment: one fails, and the page makes a new proof by itself.
- A late vote never counts. Inside a block it would fail and still cost the whole fee, so our server tries every call on its own copy of the chain first and pays nothing when it would fail. If the chain changes in the few seconds after that look, for example two votes in one box at the same moment, we can still pay for a failed call. The limits per visitor and per day are what keep that small.
- Questions are 32 plain letters at most, names of events 24. A letter like š takes the room of two. An organiser can pick a very short voting time. It shows.
- Someone removed after voting still counts. If they get a new invite during the same vote, they can vote again with the new membership.
- A removed member's seat stays empty, and earlier check ins stay counted.
- The public side is up to 8 seconds behind. An open page asks about 450 times an hour, only while someone looks at it.
- 65,536 joins at most, ever. Limits are per server process, so run one.
- A flood can use up the daily free limit: calls that cost a fee, or the 40,000 reads a day. About 89 hours of open pages use up the reads too, without anybody attacking. Members can then wait or pay their own fee in another client.
- The server can only pay for as many calls at once as its wallet has DUST coins. With none free the line waits for the next one to come back, and only after about two minutes of that do people read "Very busy, please try again in a minute".
- When a paid call doesn't show up within three minutes, or the network gives no clear answer about it, the page says it may still have worked and never tries again by itself. When the server says no it does try again, up to 6 times, because then our own server really hasn't sent it. A crooked one could send the first try later: for a vote or a check in only one of them can count. The fee money for it stays reserved for five minutes at most.
- A call carries a bigger work budget than it needs, enough for 20 others landing first (`contract/roomy.ts`). If many more than that land between making a proof and sending it, the chain refuses it and the page makes a new one by itself.
- If two of the three change keys get lost, nobody can ever repair the contract. If Midnight then changes its proof system, the group has to start again on a new one.
- There's room for about one more action. A contract has to fit in one block when it goes online, and this one uses 29,448 bytes of the roughly 32,000 one transaction gets.
- Not audited. Test networks only.
