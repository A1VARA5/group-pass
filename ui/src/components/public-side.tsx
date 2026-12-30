import { useEffect, useRef } from "react";
import { events, votes, when } from "@/lib/pass";
import type { Ledger } from "@/midnight/contract";

const SHOWN = 30;

/** Every stamp is the same drawing on purpose: that is the whole idea. */
function Stamp({ fresh }: { fresh: boolean }) {
  return (
    <svg className={fresh ? "stamp fresh" : "stamp"} viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="17.5" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <path d="M25.5 27.5A10.5 10.5 0 1 1 22 9.7a8.6 8.6 0 0 0 3.5 17.8Z" fill="currentColor" />
    </svg>
  );
}

export function PublicSide({ record, lost }: { record: Ledger | null; lost: boolean }) {
  const before = useRef<Map<string, number> | null>(null);
  const rows = record ? events(record) : [];
  const polls = record ? votes(record) : [];
  const members = record ? Number(record.seats.size()) : 0;
  const old = before.current;
  useEffect(() => {
    if (record) before.current = new Map(events(record).map((e) => [e.key, Number(e.count)]));
  }, [record]);

  return (
    <section className="public" aria-labelledby="public-title">
      <h2 id="public-title">What everyone can see</h2>
      {lost && <p role="status">Lost the connection. Trying again.</p>}
      {!record && !lost && <p role="status">Reading the public record.</p>}
      {record && (
        <>
          {rows.length === 0 && <p>No events yet. An organiser opens the first one.</p>}
          <ul className="events">
            {rows.map((e) => {
              const n = Number(e.count);
              const first = Math.max(0, n - SHOWN);
              return (
                <li key={e.key}>
                  <h3>{e.name}</h3>
                  <p>{n === 0 ? (e.open ? "Nobody has checked in yet" : "Closed. Nobody checked in") : `${n} ${n === 1 ? "member" : "members"} checked in${e.open ? "" : ". Closed"}`}</p>
                  {n > 0 && (
                    <div className="stamps">
                      {Array.from({ length: n - first }, (_, i) => <Stamp key={first + i} fresh={old !== null && first + i >= (old.get(e.key) ?? 0)} />)}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {polls.length > 0 && (
            <ul className="events" aria-label="Votes">
              {polls.map((v) => (
                <li key={v.key}>
                  <h3>{v.question}</h3>
                  {v.phase === "open"
                    ? <p>{Number(v.sealed)} sealed {v.sealed === 1n ? "vote" : "votes"}. Open until {when(v.ends)}.</p>
                    : v.phase === "few"
                      ? <p>Voting is over. Fewer than 3 people voted, so it stays sealed. Counting so few would give them away.</p>
                    : v.phase === "counting"
                      ? <p>Voting is over. {Number(v.sealed)} sealed {v.sealed === 1n ? "vote" : "votes"}, and {v.helped === undefined ? "none" : "one"} of the 2 organisers needed has helped count.</p>
                      : <p>Yes {Number(v.yes)}, no {Number(v.sealed - v.yes!)}. The contract checked the total.</p>}
                </li>
              ))}
            </ul>
          )}
          <dl>
            <div><dt>Members</dt><dd>{members}</dd></div>
            <div><dt>Invites not used yet</dt><dd>{Number(record.invites.size())}</dd></div>
            <div><dt>Organisers</dt><dd>{Number(record.organisers.size())}</dd></div>
            <div><dt>Names</dt><dd>None</dd></div>
          </dl>
          {members > 0 && members < 10 && <p className="note">With only {members} {members === 1 ? "member" : "members"}, people could guess who came or what they voted. The more members, the better this hides you.</p>}
        </>
      )}
    </section>
  );
}
