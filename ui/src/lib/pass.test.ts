import { ProviderFailedError, SubmitRejectionUndiagnosedError } from "@midnightntwrk/midnight-js-contracts";
import { describe, expect, it, vi } from "vitest";
import { LATER, NOT_SENT, REFUSED, ServerSaidNo } from "./again";
import { askToPay } from "../midnight/providers";
import { eventLabel, events, newEvent, numbersIn, onlyNumber, plainName, LOST, endsAfter, eventId, eventName, inviteFrom, inviteLink, plainReason, readLink } from "./pass";

it("gives a vote one spare minute, because signing and landing eat the first one", () => {
  expect(endsAfter(5, 1_000_999)).toBe(1_360n);
});

describe("event names", () => {
  it("survive the trip to the chain and back", () => {
    for (const n of ["Summer meetup", "Šokiai", "日本", "a".repeat(32)]) expect(eventName(eventId(n))).toBe(n);
  });
  it("are refused when empty, too long or sneaky", () => {
    expect(() => eventId("  ")).toThrow("Give the event a name");
    expect(() => eventId("é".repeat(17))).toThrow("too long");
    expect(() => eventId("a\u202Eb")).toThrow("hidden");
  });
  it("from a stranger can't play tricks on the page", () => {
    const id = new Uint8Array(32);
    id.set(new TextEncoder().encode("a\u202E\nb"));
    expect(eventName(id)).toBe("ab");
    expect(eventName(new Uint8Array(32))).toBe("Unnamed event");
  });
});

describe("links", () => {
  const code = Uint8Array.from({ length: 32 }, (_, i) => i);
  it("carry the invite after the #, never in the part sent to a server", () => {
    const link = new URL(inviteLink("https://x.test", code));
    expect(link.pathname + link.search).toBe("/");
    expect(readLink(link.hash)).toEqual({ inviteCode: code });
  });
  it("let the organiser paste an invite back to remove someone, and nothing else", () => {
    expect(inviteFrom(` ${inviteLink("https://x.test", code)}\n`)).toEqual(code);
    for (const bad of ["", "Anna", "https://x.test/", "#invite=zz", `https://x.test/#organiser=${"a".repeat(64)}`]) expect(() => inviteFrom(bad)).toThrow("Paste the whole invite link");
  });
  it("ignore anything else", () => {
    for (const bad of ["", "#invite=", "#invite=zz", "#invite=" + "a".repeat(63), "#invite=" + "a".repeat(65), "#other=" + "a".repeat(64)]) expect(readLink(bad)).toEqual({});
  });
});

describe("error messages", () => {
  it("find the contract's own words, however deep", () => {
    expect(plainReason(new Error("x", { cause: new Error("failed assert: You already checked in to this event") }))).toBe("You already checked in to this event");
  });
  it("never show internals", () => {
    expect(plainReason(new Error("at /srv/app.ts:12 seed=1"))).toBe("That did not work. Check your connection and try again.");
    expect(plainReason({ type: "DAppConnectorAPIError", code: "Rejected", reason: "User rejected" })).toContain("You said no");
    expect(plainReason(undefined)).toContain("did not work");
  });
  // The wallet's own words, from Midnight's browser guide.
  it("say what to do when the wallet is on another network", () => {
    for (const m of ["Network ID mismatch", "Unsupported network ID", "Invalid network ID"])
      expect(plainReason({ type: "DAppConnectorAPIError", code: "InvalidRequest", reason: m }, "preprod")).toBe("Your wallet is on another network. Switch it to preprod, then try again.");
  });
  it("know a no when they see one", () => {
    for (const m of ["Access to wallet api denied", "User rejected transaction", "The user did not approve this"]) expect(plainReason(new Error(m))).toContain("You said no");
  });
  it("tell a busy proof server from a missing one", () => {
    for (const m of ["Failed Proof Server response: Job Queue full", 'Failed Proof Server response: url="http://127.0.0.1:6300/prove", code="429", status="Too Many Requests"'])
      expect(plainReason(new Error(m))).toBe("Too many proofs at once. Wait a few seconds, then try again.");
    expect(plainReason(new Error('Proof Server request failed: url="http://127.0.0.1:6300/check"'))).toContain("The proof could not be made");
  });
  it("don't mistake other words for a proof", () => {
    for (const m of ["Waiting for approval", "improve", "ProviderFailedError"]) expect(plainReason(new Error(m))).toBe("That did not work. Check your connection and try again.");
  });
  it("look inside the wallet's nested failures", () => {
    expect(plainReason({ _id: "FiberFailure", message: "", cause: { _tag: "Fail", failure: { message: "User rejected transaction" } } })).toContain("You said no");
    const loop: { cause?: unknown } = {}; loop.cause = loop;
    expect(plainReason(loop)).toContain("did not work");
  });
});
describe("when our server dies halfway", () => {
  // Both seen on 30 December 2026 after killing the server during a payment. The second one is what comes when the
  // record can't be read either: the reason is in `errors` then, and `cause` is only about the reading.
  const plain = (cause: Error) => new ProviderFailedError("submitTx" as never, "setEvent" as never, cause);
  const blind = (cause: Error) => new SubmitRejectionUndiagnosedError({ kind: "transaction", circuitId: "setEvent", networkVersion: "v9" } as never, plain(cause) as never, { reason: "network-version-read-failed", networkVersionReadFailure: new TypeError("Failed to fetch") } as never);
  it("never says you said no in your wallet", () => {
    for (const wrapped of [plain, blind]) {
      expect(plainReason(wrapped(new TypeError("fetch failed")))).not.toContain("You said no");
      expect(plainReason(wrapped(new Error("User rejected the request")))).toContain("You said no");
    }
  });
  it("says that it may still have worked", () => {
    for (const wrapped of [plain, blind]) expect(plainReason(wrapped(new Error(LOST)))).toBe(LOST);
  });
});

it("a new event is one that nobody could have guessed", () => {
  const none = { events: [] } as never, [a, b] = [newEvent("March meetup", none), newEvent("March meetup", none)];
  expect([eventLabel(a!), eventLabel(b!)]).toEqual(["March meetup", "March meetup"]); expect(a).not.toEqual(b); expect(a!.subarray(24).some((x) => x !== 0)).toBe(true);
  expect(eventLabel(newEvent("a".repeat(24), none))).toBe("a".repeat(24)); expect(() => newEvent("a".repeat(25), none)).toThrow("too long");
  expect(() => newEvent("March meetup", { events: [a] } as never)).toThrow("This event already exists");
});
it("finds the number in whatever somebody pasted", () => {
  const n = "7267 2109 7051 8702 5103 4950 0463 3371", plain = n.replace(/ /g, "");
  for (const text of [n, plain, ` ${n}\n`, `Your vote is in there. 3 sealed votes, and this is their number:\n${n}\nSend it`]) expect(onlyNumber(text, n)).toBe(true);
  for (const text of [`Bob, 31.12.2026\n${n}`, `Vote of 2026 ${n}`, `${n} 2026`]) expect(onlyNumber(text, n)).toBe(true);
  for (const twice of [`${n}\n${n}`, `${n} ${n} ${n}`, n.replace(/ /g, "-"), `Mine: ${n}, and again ${n}`]) expect(onlyNumber(twice, n)).toBe(true); expect(onlyNumber(`mine is ${n.replace("7267", "7268").replace(/ /g, "-")}, you sent ${n}`, n)).toBe(false);
  const other = n.replace("7267", "7268"); for (const text of [other, `You sent ${n} but on my page it says ${other}`, `${n}\n${other}`, `${other} ${n}`]) expect(onlyNumber(text, n)).toBe(false);
  // Another number written in a way we don't read is still another number. Chat apps put a date, a time and hidden marks next to the right one, and that's fine.
  const four = other.split(" "); for (const odd of [...[", ", "/", "_", "\u200b", "\u2060", "\u2212"].map((by) => four.join(by)), `${four.slice(0, 5).join(" ")}\n> ${four.slice(5).join(" ")}`, four.slice(0, 7).join(" "), other.replace(/ /g, "").match(/.{1,5}/g)!.join(" "), `+${four.join(", ")}:`]) expect([odd, onlyNumber(`You sent ${n}. No! Mine is ${odd}`, n)]).toEqual([odd, false]);
  expect(onlyNumber(`${n} 5438 1111, 2222, 3333, 4444`, n)).toBe(false);
  for (const text of [`[31/12/2026, 18:45:03] Bob: ${n}`, `\u200e[31.12.2026 18:45] Ann:\n\u2068${n}\u2069\n[31.12.2026 18:46] Bob: same`, n.replace(/ /g, " \u200b"), `[18:45, 31/12/2026] +370 612 34567: ${n}`, `[31/12/2026, 18:45:03] +1 (212) 555-0123: ${n}\n[31/12/2026, 18:46:10] +44 7700 900123: same here`]) expect([text, onlyNumber(text, n), numbersIn(text).length]).toEqual([text, true, 1]);
  for (const text of ["", n.slice(0, -1), `${plain}1`, "3 sealed votes"]) expect([numbersIn(text), onlyNumber(text, n)]).toEqual([[], false]);
});
it("a name that looks the same but isn't gets told apart", () => {
  const pizza = eventId("Pizza?"), twin = pizza.slice(); twin[31] = 1; const wide = new Uint8Array(32); wide.set(new TextEncoder().encode("Pizza  ?"));
  expect(plainName(pizza)).toBe("Pizza?"); expect(eventId("Pizza \t ?")).toEqual(eventId("Pizza ?")); for (const odd of [twin, wide]) expect(plainName(odd)).toContain("not made by this page");
  const two = [1, 2].map((n) => { const id = eventId("Pizza?"); id[30] = n; return id; }), l = { events: two, checkIns: { lookup: () => ({ read: () => 0n }) }, stamps: { member: () => true } } as never;
  expect(events(l).map((e) => e.name)).toEqual(["Pizza? (1 of 2 with this name)", "Pizza? (2 of 2 with this name)"]);
});
it("the server's words never put words in somebody else's mouth", async () => {
  const answer = async (body: string, status: number) => { vi.stubGlobal("fetch", async () => new Response(body, { status })); try { return plainReason(await askToPay(new Uint8Array(1)).catch((e: unknown) => e)); } finally { vi.unstubAllGlobals(); } }, says = (error: unknown) => JSON.stringify({ error });
  for (const lie of ["user cancelled", "network id", "proof server", "You are not a member", "The counting keys or the end of this vote changed. Don't vote, and tell your organisers", `${LOST} ${REFUSED}`, 7, { a: 1 }]) expect(await answer(says(lie), 400)).toBe(`${NOT_SENT}. ${LATER}`);
  for (const nothing of ["null", "", "{}", says("cancel")]) expect(await answer(nothing, 502)).toBe(LOST);
  expect(await answer(says("Too many tries, please wait an hour"), 429)).toBe(`Too many tries, please wait an hour. ${LATER}`); expect(await answer(says(REFUSED), 502)).toBe(`${REFUSED} ${LATER}`); expect(await answer(says(LOST), 502)).toBe(LOST);
  expect(plainReason(new ServerSaidNo(LOST))).toBe(LOST);
});
