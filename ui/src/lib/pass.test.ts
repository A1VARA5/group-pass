import { describe, expect, it } from "vitest";
import { eventId, eventName, inviteFrom, inviteLink, plainReason, readLink } from "./pass";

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
});
