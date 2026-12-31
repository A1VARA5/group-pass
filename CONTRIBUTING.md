# Want to change something?

Go for it. Small fix, big fix, "this explanation makes no sense", all fine. If it's something big, open an issue first so you don't spend a weekend on something I'm already doing.

## The one rule

**Bring a test that fails without your fix.**

Because this happened to me:

![A dropdown in Safari's engine: a white box with nearly white text in it](docs/fail-white-box.png)

That's a dropdown. It says "Who leaves". Every test was green. I shipped that shit and felt great about it.

So "works on my machine" gets closed. Show me.

## Before you send it

```bash
npm ci
npm run compile
npm run typecheck && npm run test:sim
npm run test:unit --workspace ui
```

If you touched the contract or the server, run `npm run break-rules` too. It breaks my safety rules one by one and checks that a test notices. Takes ages.

New rule in the contract? Then I want to see someone trying to break it in the tests. And if you changed something on the page, open it on a phone size as well.

## AI is fine

Use whatever you want. But read what it gave you and run it. If I ask why a line is there and you say "the AI put it there", I'm closing it. 900 lines you never read is not a contribution, it's homework for me.

## The boring bit

What you send stays yours. By sending it you let me use it, change it and publish it as part of this project, also if I change the [licence](LICENSE) one day. Only send what you wrote yourself, or say where it's from. Never put a real seed phrase or key in here, not even "just for a test".

Found a way to cheat? Not here, go to [SECURITY.md](SECURITY.md).
