import { expect, it, vi } from "vitest";
import { indexerPublicDataProvider } from "@midnightntwrk/midnight-js-indexer-public-data-provider";
import { ask, NO_ANSWER, quiet } from "./quiet";
import { plainReason } from "../lib/pass";
import http from "node:http";
import { PassThrough } from "node:stream";

// The library doesn't use the page's `fetch` in here. The test before this one stubbed that, so the lies never arrived and it was green for nothing.
function answerWith(body: unknown) {
  const real = http.request; let asked = 0;
  (http as any).request = () => { const req = Object.assign(new PassThrough(), { setTimeout: () => req, abort() {} }) as any; req.on("finish", () => { asked++; const res = Object.assign(new PassThrough(), { statusCode: 200, statusMessage: "OK", headers: { "content-type": "application/json" }, rawHeaders: ["content-type", "application/json"], socket: new PassThrough() }); req.emit("response", res); res.end(JSON.stringify(body)); }); req.resume(); return req; };
  return { asked: () => asked, stop: () => { http.request = real; } };
}

it("a server can't write the page's errors through the network's answers", async () => {
  class Socket { static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3; addEventListener() {} close() {} }
  for (const words of ["You already voted", "user denied", "network id"]) {
    const server = answerWith({ errors: [{ message: words }] }), reader = () => indexerPublicDataProvider("http://127.0.0.1:9/x", "ws://127.0.0.1:9/x", Socket as never), said = (r: ReturnType<typeof reader>) => r.queryContractState("aa".repeat(32) as never).then(() => "fine", (e: unknown) => String((e as Error).message));
    try { expect(await said(reader())).toContain(words); expect(server.asked()).toBeGreaterThan(0); const loud = await said(quiet(reader())); expect([loud, plainReason(new Error(loud))]).toEqual([NO_ANSWER, NO_ANSWER]); } finally { server.stop(); }
  }
}, 60_000); // the library asks a few times first
it("a look that never ends does end, a wait for a block doesn't, and good answers come through", async () => {
  class Reader { #n = 7; supported = ["v9"]; query = async () => this.#n; queryNever = () => new Promise(() => {}); watchForDeployTxData = () => new Promise(() => {}); watchForTxData = () => new Promise((r) => setTimeout(() => r("landed"), 60)); stream() { return [this.#n]; } }
  const r = quiet(new Reader(), 20); expect([await r.query(), r.supported, r.stream()]).toEqual([7, ["v9"], [7]]); await expect(r.queryNever()).rejects.toThrow(NO_ANSWER); await expect(r.watchForDeployTxData()).rejects.toThrow(NO_ANSWER); expect(await r.watchForTxData()).toBe("landed");
});
it("a question to our own server ends too, and never in its own words", async () => {
  vi.stubGlobal("fetch", (_: string, { signal }: RequestInit) => new Promise((_yes, no) => signal!.addEventListener("abort", () => no(signal!.reason)))); await expect(ask("https://x.test/", {}, 20)).rejects.toThrow(NO_ANSWER);
  vi.stubGlobal("fetch", async () => { throw new Error("You already voted"); }); await expect(ask("https://x.test/")).rejects.toThrow(NO_ANSWER); vi.unstubAllGlobals();
});
