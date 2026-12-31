import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { validatePassword } from "@midnightntwrk/midnight-js-utils";
import { Envelope, Stamp } from "@/components/drawings";
import { useWallet } from "@/hooks/use-wallet";
import { checkedIn, endsAfter, eventId, events, inviteFrom, inviteLink, inviteNews, iVoted, keyFrom, linkState, LOST, keyText, mySeat, plainReason, readLink, requests, sameKey, shortKey, voteLink, votes, when, whoAmI, type Request, type Settings } from "@/lib/pass";
import { CHANGED, keysMark, pureCircuits, type Ledger } from "@/midnight/contract";
import { openPass, type Pass } from "@/midnight/member-pass-api";
import { useMidnightProviders } from "@/providers/midnight-providers";

export function PrivateSide({ settings, record, lookNow }: { settings: Settings; record: Ledger | null; lookNow: () => Promise<void> }) {
  const wallet = useWallet();
  const { providers, locked, error } = useMidnightProviders();
  const [pass, setPass] = useState<Pass | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [link, setLink] = useState(() => readLink(window.location.hash));

  // Opening an invite while the page is already open only changes the part after the #.
  useEffect(() => {
    const look = () => { const next = readLink(window.location.hash); if (next.inviteCode || next.organiserSecret || next.vote) setLink(next); };
    window.addEventListener("hashchange", look);
    return () => window.removeEventListener("hashchange", look);
  }, []);

  useEffect(() => {
    setPass(null);
    if (!providers) return;
    let gone = false;
    openPass(providers, settings.contractAddress, link).then((p) => {
      if (gone) return;
      setPass(p);
      setProblem(null);
      // Safely stored, so take the secret out of the address bar and history.
      if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
    }, (e: unknown) => { if (!gone) setProblem(plainReason(e)); });
    return () => { gone = true; };
  }, [providers, settings.contractAddress, link]);

  let body: ReactNode;
  if (wallet.status !== "connected") body = <Connect invited={link.inviteCode !== undefined} />;
  else if (locked) body = <Unlock account={wallet.shieldedAddress ?? "wallet"} />;
  else if (problem ?? error) body = <p role="alert">{problem ?? plainReason(error)}</p>;
  else if (!pass || !record) body = <p role="status">Opening your pass.</p>;
  else body = <Actions lookNow={lookNow} pass={pass} record={record} address={settings.contractAddress} />;

  return (
    <section className={wallet.status === "connected" ? "private inside" : "private"} aria-labelledby="title">
      <h1 id="title">Check in without saying who you are</h1>
      <p className="lead">This side stays on your computer. The other side is what goes on the public record.</p>
      {body}
      {wallet.status === "connected" && <Proving />}
    </section>
  );
}

function Connect({ invited }: { invited: boolean }) {
  const { wallets, selectedWalletKey, setSelectedWalletKey, connect, status, error, requestedNetworkId } = useWallet();
  return (
    <div className="step">
      <h2>{invited ? "You have been invited" : "Open your pass"}</h2>
      <p>You need a Midnight wallet. It can be empty: we pay the network fees. Our server sees your internet address while it pays, and does not save it.</p>
      <p>New wallet? Set it up at home, before the event. It has to read the whole network once, and that can take from 15 minutes to a few hours.</p>
      {wallets.length > 1 && (
        <label>Wallet
          <select value={selectedWalletKey ?? ""} onChange={(e) => setSelectedWalletKey(e.target.value)}>
            {wallets.map((w) => <option key={w.key} value={w.key}>{w.name}</option>)}
          </select>
        </label>
      )}
      <button onClick={() => void connect()} disabled={status === "connecting"}>{status === "connecting" ? "Waiting for your wallet" : "Connect wallet"}</button>
      {error && <p role="alert">{wallets.length === 0 ? "No Midnight wallet found in this browser. Install one, then reload this page." : plainReason(error, requestedNetworkId)}</p>}
    </div>
  );
}

function Unlock({ account }: { account: string }) {
  const { unlock, unlockError } = useMidnightProviders();
  const [value, setValue] = useState("");
  const [weak, setWeak] = useState<string | null>(null);
  function submit(e: FormEvent) {
    e.preventDefault();
    try { validatePassword(value); } catch { setWeak("Use 16 or more characters, with capitals, small letters and numbers, and no runs like 1234 or aaaa."); return; }
    setWeak(null);
    unlock(value);
  }
  return (
    <form className="step" onSubmit={submit}>
      <h2>Your passphrase</h2>
      <p>First time here? Choose one now. It locks your pass in this browser, and nobody can reset it for you.</p>
      <input type="text" name="username" autoComplete="username" value={account} readOnly hidden />
      <label>Passphrase
        <input type="password" autoComplete="current-password" value={value} onChange={(e) => setValue(e.target.value)} aria-describedby="pass-help" />
      </label>
      <p id="pass-help">16 characters or more. Your browser can remember it.</p>
      <button disabled={!value}>Unlock</button>
      {(weak ?? unlockError) && <p role="alert">{weak ?? unlockError}</p>}
    </form>
  );
}

export function Actions({ pass, record, address, lookNow }: { pass: Pass; record: Ledger; address: string; lookNow: () => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ bad: boolean; text: string } | null>(null);
  const [name, setName] = useState("");
  const [invite, setInvite] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [minutes, setMinutes] = useState("1440");
  const [leaving, setLeaving] = useState("");
  const [outgoing, setOutgoing] = useState("");
  const [incoming, setIncoming] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [asked, setAsked] = useState(pass.asksToReplace);
  const me = whoAmI(pass.state, record);
  const waiting = requests(record);
  const ready = Number(record.ready.size());
  const open = events(record).filter((e) => e.open);
  const ASKED = "You asked. Now another organiser has to agree.", INVITED = "The invite works now. It works once.";
  const about = (r: Request): { what: string; yes: () => Promise<boolean>; done: string } =>
    r.kind === "invite" ? { what: `New invite ${shortKey(r.invite)}`, yes: () => pass.invite(r.invite), done: INVITED }
    : r.kind === "remove" ? { what: `Remove the member with invite ${shortKey(r.invite)}`, yes: () => pass.remove(r.invite), done: "They are no longer a member." }
    : { what: `Replace organiser ${shortKey(r.leaving)} with ${shortKey(r.coming)}`, yes: () => pass.swapOrganiser(r.leaving, r.coming), done: "The new organiser is in." };
  const polls = votes(record).map((v) => ({ ...v, voted: iVoted(pass.state, v.id, address, record), seat: mySeat(pass.state, v.id, record), link: linkState(pass.state, v.id, record) }));

  const run = useCallback(async (what: string, job: () => Promise<unknown>, done: string, notYet?: string) => {
    setBusy(what);
    setMessage(null);
    try {
      const finished = await job(); // the chain decides if this was the last yes, not what the page showed a moment ago
      await lookNow();
      setMessage({ bad: false, text: notYet && !finished ? notYet : done });
      return true;
    }
    catch (e) { setMessage({ bad: true, text: plainReason(e) }); return false; }
    finally { setBusy(null); }
  }, [lookNow]);

  async function newInvite() {
    const code = crypto.getRandomValues(new Uint8Array(32));
    setInvite(null);
    setCopied(false);
    const link = inviteLink(window.location.origin, code);
    // If nobody knows whether it landed, show the link anyway. An invite that works and that nobody can see is worse.
    const make = () => pass.invite(pureCircuits.inviteHash(code)).catch((e: unknown) => { if (plainReason(e) === LOST) setInvite(link); throw e; });
    if (await run("invite", make, INVITED, ASKED)) setInvite(link);
  }
  async function openEvent(e: FormEvent) {
    e.preventDefault();
    if (await run("event", async () => pass.openEvent(eventId(name)), `${name.trim()} is open`)) setName("");
  }
  async function openVote(e: FormEvent) {
    e.preventDefault();
    const ends = endsAfter(Number(minutes));
    if (await run("vote", async () => pass.openVote(eventId(question), ends, record), `${question.trim()} is open for votes`)) setQuestion("");
  }
  async function remove(e: FormEvent) {
    e.preventDefault();
    let invite: Uint8Array;
    try { invite = pureCircuits.inviteHash(inviteFrom(leaving)); } catch (e) { setMessage({ bad: true, text: plainReason(e) }); return; }
    if (await run("remove", () => pass.remove(invite), "They are no longer a member.", ASKED)) setLeaving("");
  }
  async function swap(e: FormEvent) {
    e.preventDefault();
    let coming: Uint8Array;
    try { coming = keyFrom(incoming); } catch (e) { setMessage({ bad: true, text: plainReason(e) }); return; }
    const old = [...record.organisers].find((k) => keyText(k) === outgoing);
    if (!old) return;
    if (await run("swap", () => pass.swapOrganiser(old, coming), "The new organiser is in.", ASKED)) { setIncoming(""); setOutgoing(""); }
  }

  return (
    <>
      {asked && (
        <div className="step" role="alert">
          <h2>Replace your organiser secret?</h2>
          <p>The link you opened has another organiser secret than the one in this browser. If you replace yours, it's gone, and with it your part in counting votes that were opened with it. Only do this if you asked for the link.</p>
          <button onClick={() => setAsked(false)}>Keep mine</button>
          <button onClick={() => void run("replace", pass.replaceOrganiser, "Your organiser secret is replaced.").then(() => setAsked(false))}>Replace it</button>
        </div>
      )}
      {pass.voteNews === "changed" && <p role="alert">This vote link doesn't fit the vote this page was shown. Don't vote, and tell your organisers. Either the link is wrong, or somebody is trying to read votes.</p>}
      {pass.voteNews === "unknown" && <p role="status">This vote isn't on the chain yet. Open the link again in a minute.</p>}
      {me.member ? (
        <div className="step pass">
          <h2>You are a member</h2>
          <Stamp />
          <ul className="mine">
            {open.map((e) => {
              const done = checkedIn(pass.state, e.id, address, record);
              return (
                <li key={e.key}>
                  <span>{e.name}</span>
                  {done ? <strong>You are in</strong> : (
                    <button disabled={busy !== null} onClick={() => void run(e.key, () => pass.checkIn(e.id), "The public record got one more stamp, with no name on it.")}>
                      {busy === e.key ? "Making the proof" : `Check in`}<span className="hidden"> to {e.name}</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {open.length === 0 && <p>There is nothing to check in to yet.</p>}
        </div>
      ) : me.inviteWorks ? (
        <div className="step">
          <h2>You have been invited</h2>
          <p>Joining uses up this invite. Your membership is kept in this browser only, so clearing its data deletes it.</p>
          <button disabled={busy !== null} onClick={() => void run("join", pass.join, "Welcome. You are a member now.")}>{busy === "join" ? "Making the proof" : "Join"}</button>
        </div>
      ) : !me.organiser && (
        <div className="step">
          <h2>You are not a member yet</h2>
          <p>{me.inviteWaits ? "Your invite is waiting for a second organiser to agree. Keep this page open, it changes by itself." : pass.state.inviteCode ? "Your invite was already used or is not on the chain yet. Ask an organiser for a new one." : "Ask an organiser for an invite link and open it in this browser."}</p>
        </div>
      )}

      {(me.member || polls.some((v) => v.seat !== undefined)) && polls.length > 0 && (
        <div className="step">
          <h2>Votes</h2>
          <ul className="mine">
            {polls.map((v) => (
              <li key={v.key}>
                <span>{v.question}</span>
                {(v.phase === "open" || v.phase === "counting") && v.voted && <span className="receipt"><Envelope /> Your sealed vote is on the public record</span>}
                {v.phase === "open" && v.voted && <strong>You voted. That is all you have to do.</strong>}
                {v.phase === "open" && v.link === "changed" && <strong role="alert">{CHANGED}.</strong>}
                {v.phase === "open" && !v.voted && me.member && v.link === "none" && v.seat === undefined && <strong>Open the vote link from your group first. It proves that only your organisers can count this vote.</strong>}
                {v.phase === "open" && v.seat !== undefined && v.link === "none" && (
                  <button disabled={busy !== null} onClick={() => void run(`stand-${v.key}`, () => pass.standBehind(v.id, keysMark(v.id, record.votes.lookup(v.id).keys)), "Send the vote link to another organiser first.")}>Get the vote link<span className="hidden"> of {v.question}</span></button>
                )}
                {v.phase === "open" && v.seat !== undefined && v.link === "fits" && (
                  <label>Your counting key is in this vote. Send this link to another organiser first. When their page says the same, post it in the group
                    <input readOnly value={voteLink(window.location.origin, v.id, record)} aria-label={`Vote link of ${v.question}`} onFocus={(e) => e.target.select()} />
                  </label>
                )}
                {v.phase === "open" && !v.voted && me.member && v.link === "fits" && (
                  <span className="answers">
                    {[true, false].map((answer) => (
                      <button key={String(answer)} disabled={busy !== null} onClick={() => void run(v.key, () => pass.cast(v.id, answer), "Your vote is sealed and in the box. It will never be opened, only counted.")}>
                        {answer ? "Yes" : "No"}<span className="hidden"> to {v.question}</span>
                      </button>
                    ))}
                  </span>
                )}
                {v.phase === "open" && !v.voted && !me.member && <strong>Open until {when(v.ends)}</strong>}
                {v.phase === "counting" && (v.seat !== undefined && v.helped !== v.seat ? (
                  <button disabled={busy !== null} onClick={() => void run(v.key, () => pass.helpCount(v.id, v.seat!), "Counted. The total is on the public record.", "Your part is in. Now one more organiser has to do the same.")}>Help count<span className="hidden"> {v.question}</span></button>
                ) : <strong>Waiting for {v.helped === undefined ? "two organisers" : "one more organiser"} to count it</strong>)}
                {v.phase === "few" && <strong>Fewer than 3 people voted, so it stays sealed</strong>}
                {v.phase === "done" && <strong>Yes {Number(v.yes)}, no {Number(v.sealed - v.yes!)}</strong>}
              </li>
            ))}
          </ul>
          <p>Nobody can see what one person voted, only the total, and only if at least 3 people voted. Two organisers who break the rules together could open single votes, and guess whose one is if they know when that person voted. In a small vote, anyone who knows all the other answers knows yours.</p>
        </div>
      )}

      {me.organiser && (
        <div className="step">
          <h2>You are an organiser</h2>
          <p>There are three of you, and you are <code>{shortKey(me.organiser)}</code>. Two have to agree before anyone is invited, removed or replaced. A request runs out after six days.</p>
          {waiting.length > 0 && (
            <ul className="mine" aria-label="Waiting for a second organiser">
              {waiting.map((r) => {
                const { what, yes, done } = about(r);
                return (
                  <li key={what}>
                    <span>{what}. Asked by {sameKey(me.organiser, r.by) ? "you" : shortKey(r.by)}.</span>
                    {sameKey(me.organiser, r.by) ? <strong>Waiting for another organiser</strong> : (
                      <button disabled={busy !== null} onClick={() => void run(what, yes, done, ASKED)}>Agree<span className="hidden"> to: {what}</span></button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {waiting.some((r) => !sameKey(me.organiser, r.by)) && <p>Call the other organiser before you agree, and ask who an invite is for. If their link was stolen, this could be the thief asking. Fake members can vote too.</p>}
          <div className="tools"><h3>Events</h3>
          <form className="row" onSubmit={(e) => void openEvent(e)}>
            <label>New event
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Summer meetup" />
            </label>
            <button disabled={busy !== null || !name.trim()}>{busy === "event" ? "Opening" : "Open event"}</button>
          </form>
          {open.length > 0 && (
            <ul className="mine" aria-label="Open events">
              {open.map((e) => (
                <li key={e.key}>
                  <span>{e.name}</span>
                  <button disabled={busy !== null} onClick={() => void run(`close-${e.key}`, () => pass.closeEvent(e.id), `${e.name} is closed. The number stays.`)}>Close<span className="hidden"> {e.name}</span></button>
                </li>
              ))}
            </ul>
          )}
          </div>
          <div className="tools"><h3>Votes</h3>
          {!record.ready.member(me.organiser) && (
            <div className="row">
              <p>Votes are counted by organisers, two at a time. Do this once, so you can be one of them.</p>
              <button disabled={busy !== null} onClick={() => void run("ready", pass.getReady, "You are ready to count votes.")}>{busy === "ready" ? "Making the proof" : "Get ready to count"}</button>
            </div>
          )}
          {ready < 3 ? <p>You can open a vote once all three organisers are ready to count. {ready} of 3 are.</p> : (
            <form className="row" onSubmit={(e) => void openVote(e)}>
              <label>New yes or no vote
                <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Move to the park?" />
              </label>
              <label>Open for
                <select value={minutes} onChange={(e) => setMinutes(e.target.value)}>
                  <option value="5">5 minutes</option>
                  <option value="15">15 minutes</option>
                  <option value="60">1 hour</option>
                  <option value="1440">1 day</option>
                  <option value="10080">1 week</option>
                </select>
              </label>
              <button disabled={busy !== null || !question.trim()}>{busy === "vote" ? "Opening" : "Open vote"}</button>
            </form>
          )}
          </div>
          <div className="tools"><h3>People</h3>
          <button disabled={busy !== null} onClick={() => void newInvite()}>{busy === "invite" ? "Asking" : "Make an invite"}</button>
          {invite && <p>{inviteNews(invite, record)}</p>}
          {invite && (
            <div className="row">
              <label>Send this to one person, and keep a copy in case you need to remove them
                <input readOnly value={invite} onFocus={(e) => e.target.select()} />
              </label>
              <button onClick={() => void navigator.clipboard.writeText(invite).then(() => setCopied(true), () => setMessage({ bad: true, text: "Copying is blocked here. Select the link and copy it yourself." }))}>{copied ? "Copied" : "Copy link"}</button>
            </div>
          )}
          <form className="row" onSubmit={(e) => void remove(e)}>
            <label>Remove a member
              <input value={leaving} onChange={(e) => setLeaving(e.target.value)} placeholder="The invite link you sent them" autoComplete="off" />
            </label>
            <button disabled={busy !== null || !leaving.trim()}>{busy === "remove" ? "Asking" : "Remove"}</button>
          </form>
          <form className="row" onSubmit={(e) => void swap(e)}>
            <label>Replace an organiser
              <select value={outgoing} onChange={(e) => setOutgoing(e.target.value)}>
                <option value="">Who leaves</option>
                {[...record.organisers].map((k) => <option key={keyText(k)} value={keyText(k)}>{shortKey(k)}{sameKey(me.organiser, k) ? " (you)" : ""}</option>)}
              </select>
            </label>
            <label>Code of the new one
              <input value={incoming} onChange={(e) => setIncoming(e.target.value)} autoComplete="off" />
            </label>
            <button disabled={busy !== null || !outgoing || !incoming.trim()}>{busy === "swap" ? "Asking" : "Replace"}</button>
          </form>
          </div>
        </div>
      )}

      <details>
        <summary>{me.organiser ? "Move to a new organiser secret" : "Asked to become an organiser?"}</summary>
        <p>{me.organiser ? "Do this once if you got your link from someone else, and any time somebody else might have seen it." : "This makes an organiser secret in this browser."} Send the code to an organiser. It is not a secret, and it does nothing until two organisers put it in.</p>
        <button disabled={busy !== null} onClick={() => void run("code", async () => setCode(keyText(await pass.organiserCode(record))), "Your code is ready.")}>Make my organiser code</button>
        {code && <label>Your organiser code<input readOnly value={code} onFocus={(e) => e.target.select()} /></label>}
      </details>

      <div className={message?.bad ? "message bad" : "message"} hidden={!busy && !message}>
        <p role={message?.bad ? "alert" : "status"}>{busy ? "This takes about half a minute. Keep this page open." : message?.text}</p>
        {!busy && <button aria-label="Hide this message" onClick={() => setMessage(null)}>OK</button>}
      </div>
    </>
  );
}

function Proving() {
  const { proving, setProving } = useMidnightProviders();
  return (
    <details>
      <summary>Where proofs are made</summary>
      <p>Whoever makes the proof sees your secret. Your wallet makes it wherever its own settings say, so pick this computer or the wallet itself there, never a server somewhere else.</p>
      <label><input type="radio" name="proving" checked={proving.mode === "wallet"} onChange={() => setProving({ ...proving, mode: "wallet" })} /> In my wallet</label>
      <label><input type="radio" name="proving" checked={proving.mode === "local"} onChange={() => setProving({ ...proving, mode: "local" })} /> A proof server on this computer</label>
    </details>
  );
}
