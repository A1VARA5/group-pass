/**
 * Asks again and again, one question at a time. We don't wait for live messages:
 * on Preprod Blockfrost never sends a contract's changes (seen 29 December 2026).
 */
export function keepAsking<T>(ask: () => Promise<T>, show: (answer: T) => void, lost: () => void, everyMs: number): () => void {
  let stopped = false, busy = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const turn = async () => {
    if (stopped || busy || document.hidden) return; // coming back to the tab starts it again
    clearTimeout(timer);
    busy = true;
    try {
      const answer = await ask();
      if (!stopped) show(answer);
    } catch {
      if (!stopped) lost();
    }
    busy = false;
    if (!stopped) timer = setTimeout(turn, everyMs);
  };
  const back = () => void turn();
  document.addEventListener("visibilitychange", back);
  void turn();
  return () => { stopped = true; clearTimeout(timer); document.removeEventListener("visibilitychange", back); };
}
