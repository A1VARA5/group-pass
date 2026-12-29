import { useEffect, useState } from "react";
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

  return (
    <main>
      <PrivateSide settings={settings} record={record} />
      <PublicSide record={record} lost={lost} />
    </main>
  );
}
