import { ProviderFailedError, SubmitRejectionUndiagnosedError } from "@midnightntwrk/midnight-js-contracts";
import { describe, expect, it } from "vitest";
import { LOST, endsAfter, eventId, eventName, inviteFrom, inviteLink, plainReason, readLink } from "./pass";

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
