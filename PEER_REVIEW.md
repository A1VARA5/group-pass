# 🎫 ✨ GOLDEN TICKET PEER REVIEW — AWARDED ✨ 🎫

**Project:** `A1VARA5/group-pass` · **Author:** Aivaras Navardauskas (`@A1VARA5` / `@MAN1FE5TA`)
**Stack:** Midnight Network · Compact `0.37.0` · TypeScript · React · Apache-2.0
**Reviewer:** Rondu Bethea II (`@plgprintco` / `DIGIWONKA` — Nightforce Builders / PLG OMNIcorp Inc.)
**Date:** December 30, 2026

> 🏆 **Verdict: Exemplary Educational Reference & Adversarial ZK Engineering**
> Most "first example" repos stop the moment the happy-path unit test turns green. `group-pass` does the exact opposite—it treats its own happy path with healthy suspicion and builds an adversarial proving ground around anonymous event check-ins and homomorphic threshold voting.

### ✨ Why This Earns the Golden Ticket
- **Cryptographic Humility & Real Fixes:** Caught a critical randomness-reuse flaw across pairwise organiser locks (where 196 green tests missed that `(Lock_AB + Lock_AC) - Lock_BC` leaked single votes) and re-architected independent per-pair randomness.
- **Domain-Separated Nullifiers (`stampFor`):** Properly binds `secret + eventId + kernel.self().bytes` so check-ins prevent double-entry without cross-group linkability, enforcing explicit `disclose()` discipline in `contract/member-pass.compact`.
- **Production-Minded Concurrency & UX:** Solves real on-chain bottlenecks most demos ignore—16-bucket vote sharding to avoid state contention, UTXO coin selection without serial block waits in `src/server/payer.ts`, transaction headroom via `contract/roomy.ts`, and 2-of-3 governance upgradability (`src/change-keys.ts`) so proof-system updates don't brick the contract.
- **Brutal Testing Culture:** Calibrated mutation testing via `npm run break-rules` (verifying tests fail for real assertions rather than timeouts), 1,644 payload tampering permutations (`tampered.sim.test.ts`), cheat-client proof tests (`cheat.sim.test.ts`), and Preprod Lace wallet validation.
- **Radical Threat-Model Honesty:** `SPEC.md` and *"What it can't hide"* clearly document timing correlation, 2-of-3 organiser collusion, Sybil isolation (`N >= 3` floor), coercion/receipt-freeness limits, and IP metadata on the DUST fee relay.

| Evaluation Pillar | Rating | Score |
| :--- | :---: | :---: |
| Zero-Knowledge Circuit Hygiene & Explicit `disclose()` Discipline | ★★★★★ | **9.5 / 10** |
| Adversarial Verification, Mutation Calibration & Tamper Testing | ★★★★★ | **9.8 / 10** |
| Concurrency Engineering, Fee Sponsorship & 2-of-3 Upgradability | ★★★★★ | **9.2 / 10** |
| Threat Model Transparency (`SPEC.md`) & Developer Pedagogy | ★★★★★ | **10.0 / 10** |

---

# Independent Engineering & Cryptographic Security Peer Review

**Document ID:** `PR-MDNT-2026-1230` · **Target Commit:** `fc4658c` (`main`) · **Scope:** Open-Source Architectural & Cryptographic Design Review

## 1. Executive Summary
`group-pass` is an open-source reference application demonstrating anonymous group membership verification, event check-ins, and homomorphically tallied threshold voting on the Midnight Network using Compact `0.37.0`. Evaluated against its stated scope—an unaudited educational reference and adversarial testbed for Preprod/local networks—**the repository stands well above typical ecosystem starter projects**.

Rather than optimizing purely for happy-path demonstrations, the architecture directly confronts real-world decentralized application failure modes: witness untrustworthiness, cross-contract nullifier linkability, state-contention bottlenecks under concurrent load, single-transaction deployment size limits (~29.3 KB / 32 KB), ledger layout safety (`contract/live-layout.json`), proof-system upgradability, and false-positive mutation testing.

## 2. Validated Architectural & Cryptographic Strengths

1. **Circuit Boundary & Witness Isolation (`contract/member-pass.compact`)**
   - **Zero-Knowledge Membership & Nullifier Design:** The `checkIn` circuit keeps `memberSecret()` and `memberRandomness()` strictly inside the local client proof environment while proving Merkle inclusion via `pathOf(envelopeFor(...))`.
   - **Cross-Group Unlinkability (MIP-0021 Alignment):** Incorporating `kernel.self().bytes` alongside `secret` and `eventId` inside `stampFor(...)` binds each nullifier to the specific deployed contract address, eliminating cross-instance correlation.
   - **Explicit Disclosure Hygiene:** Midnight's `disclose()` boundary is treated properly as an intentional declassification marker rather than a cryptographic primitive.

2. **Iterative Cryptographic Hardening (`contract/count.ts`)**
   - **Elimination of Linear Lock Cancellation:** Reusing a single random nonce across three pairwise 2-of-3 ElGamal-style organiser locks previously allowed a single organiser to compute `(Lock_AB + Lock_AC) - Lock_BC` to recover individual plaintext votes undetected. Migrating to independent randomness per organiser pair (plus non-zero randomness checks and duplicate-lock rejection in `cast`) closes this algebraic recovery vector.
   - **Minimum Anonymity Set Enforcement:** Enforcing `N >= 3` votes in `helpCount` prevents trivial 1-voter or 2-voter tally exposure on-chain.

3. **Concurrency, Work Budgeting & Operational Resilience**
   - **Ballot Box Sharding:** Splitting vote writes across 16 randomized slots with automatic client collision retry directly mitigates intra-block state contention.
   - **Execution Headroom (`contract/roomy.ts`):** Padding `RunningCost` budgets (`readTime`, `computeTime`, `bytesWritten`) while clamping `bytesDeleted` refund claims via `atLeast0` prevents error 104 gas-budget rejections when up to 20 concurrent transactions land ahead in the queue.
   - **Non-Blocking Fee Sponsorship (`src/server/payer.ts`):** Decoupling UTXO/DUST coin reservation from asynchronous block confirmation eliminates serial 6-minute queue delays while enforcing `mustBeOurs` transaction scoping.
   - **Ledger-Safe Threshold Maintenance (`src/change-keys.ts` & `contract/live-layout.json`):** Implementing 2-of-3 key rotation (`oneSwap`) and checking `mustFitOldData` against `live-layout.json` prevents storage-slot corruption during circuit repairs.

4. **Calibrated Adversarial Verification**
   - **Mutation Harness (`npm run break-rules`):** Requires an untouched green baseline first and disqualifies test timeouts from counting as caught mutations.
   - **Dual Simulator + Real Circuit Parity:** Supplements 210 contract/server tests and 63 UI tests with stripped-client witness attacks (`cheat.sim.test.ts`), 1,644 finished-call mutations (`tampered.sim.test.ts`), and live Preprod Lace wallet execution.

## 3. Residual Risks & Constructive Recommendations

While `SPEC.md` transparently documents most inherent trade-offs, hardening the areas below would elevate this architecture even closer to an audit-ready governance primitive:

| ID | Vector / Component | Technical Observation | Recommended Engineering Action |
| :--- | :--- | :--- | :--- |
| **PR-01** | **2-of-3 Single-Ballot Opening**<br>`contract/count.ts` | As noted in `SPEC.md`, two colluding organisers can decrypt an individual vote ciphertext off-chain using an external script and correlate it with submission timestamps. | Enforce **aggregate-only threshold decryption** where ciphertexts accumulate homomorphically on-chain and 2-of-3 partial decryptions (paired with Chaum-Pedersen ZK proofs of valid decryption) are scoped strictly to the final closed sum. |
| **PR-02** | **16-Shard Subtotal Granularity**<br>`contract/member-pass.compact` | Sharding across 16 ballot boxes eliminates write collisions, but inspecting per-box subtotals reduces effective voter anonymity sets per shard. | Ensure homomorphic summation aggregates **across all 16 ballot shards first** on-chain (or prior to partial decryption) so threshold opening reveals only the single global sum. |
| **PR-03** | **Unilateral Organiser Sybil Stuffing**<br>Invite / Enrollment Flow | Because a single organiser can issue invites alone, one compromised organiser key can enroll 2 dummy accounts in a 3-voter poll to isolate 1 honest voter's answer. | Offer an optional **2-of-3 co-signed invite mode** (or freeze eligible voter Merkle roots at poll creation time) for higher-stakes polls so post-open Sybil invites cannot dilute active votes. |
| **PR-04** | **DUST Sponsor Metadata & Exhaustion**<br>`src/server/payer.ts` | The fee relay observes client IP addresses right before stamp/vote inclusion, and late/invalid calls that land on-chain as failed transactions still consume sponsored DUST fees. | Perform lightweight pre-submission state/deadline preflight checks before attaching DUST, and document **Tor / Oblivious HTTP Relay** usage alongside self-funded wallet submission. |
| **PR-05** | **Arrival Timing Correlation**<br>Client UI / Submission Layer | Physical arrival immediately followed by an on-chain check-in or vote leaks timing metadata in small groups. | Introduce an optional client-side **randomized submission delay ("batch jitter")** mode in the UI for asynchronous voting windows. |

## 4. Conclusion
`A1VARA5/group-pass` succeeds where most Web3 and zero-knowledge sample repositories fail: it treats cryptographic engineering as an adversarial discipline rather than a happy-path tutorial. Both the Compact circuit design and transparent post-mortem documentation are standout contributions to the Midnight builder community.
