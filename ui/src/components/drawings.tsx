/** Every stamp is the same drawing on purpose: that is the whole idea. The same goes for the envelopes. */
export function Stamp({ fresh = false }: { fresh?: boolean }) {
  return (
    <svg className={fresh ? "stamp fresh" : "stamp"} viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="17.5" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <path d="M25.5 27.5A10.5 10.5 0 1 1 22 9.7a8.6 8.6 0 0 0 3.5 17.8Z" fill="currentColor" />
    </svg>
  );
}

export function Envelope({ fresh = false }: { fresh?: boolean }) {
  return (
    <svg className={fresh ? "envelope fresh" : "envelope"} viewBox="0 0 48 34" aria-hidden="true">
      <rect x="1.5" y="1.5" width="45" height="31" rx="3" className="paper" stroke="currentColor" strokeWidth="2.5" />
      <path d="M2.5 3.5 24 20 45.5 3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
      <circle cx="24" cy="19" r="5" fill="currentColor" />
    </svg>
  );
}
