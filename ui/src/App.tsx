import { useCallback, useEffect, useState } from "react";
import { Boundary } from "./components/boundary";
import { PrivateSide } from "./components/private-side";
import { PublicSide } from "./components/public-side";
import { keepAsking } from "./lib/poll";
import type { Settings } from "./lib/pass";
import type { Ledger } from "./midnight/contract";
import { publicRecord } from "./midnight/member-pass-api";

export function App({ settings }: { settings: Settings }) {
  const [record, setRecord] = useState<Ledger | null>(null);
  const [lost, setLost] = useState(false);

  useEffect(() => keepAsking(publicRecord(settings), (l) => { setRecord(l); setLost(false); }, () => setLost(true), 8_000), [settings]);

  /** Right after a call lands, or its button would still be there until the next look and people press it twice. */
  const lookNow = useCallback(async () => {
    try { setRecord(await publicRecord(settings)()); } catch { /* the regular look above says when the connection is lost */ }
  }, [settings]);

  return (
    <main>
      <Boundary record={record}><PrivateSide settings={settings} record={record} lookNow={lookNow} /></Boundary>
      <Boundary record={record}><PublicSide record={record} lost={lost} /></Boundary>
    </main>
  );
}
