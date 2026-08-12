# High-Level Design -- Kapture Finance Collections Voicebot ("Maya")

**Prepared for:** Kapture AI Delivery Intern take-home assessment (Task 1)
**Scope:** Outbound collections voice agent -- architecture, state design, tools, auth/security, guardrails, edge cases, observability.

> Labeling key used throughout this document: **[REQUIRED BY ASSIGNMENT]**, **[REFERENCE GUIDANCE]**, **[ENGINEERING RECOMMENDATION]**, **[ASSUMPTION]**, **[ENGINEERING TARGET / ASSUMPTION]** (for unmeasured performance figures).

---

## 1. Overview

Maya is an outbound voice agent for Kapture Finance that calls a customer with an overdue personal loan EMI, verifies their identity, discloses the account status, and drives the call toward a resolution -- a promise to pay, a routed edge case (dispute, hardship, already-paid, wrong-person, do-not-call), or an escalation -- while staying inside fair-collection norms and disclosing nothing sensitive before verification. **[REQUIRED BY ASSIGNMENT]**

Demo scenario **[REQUIRED BY ASSIGNMENT]**: Rahul Sharma, personal loan, INR 8,499 overdue EMI, 12 days past due (DPD).

## 2. Problem Statement

Manual outbound collections calling doesn't scale for routine, low-complexity cases. Maya should handle the "routine call" segment -- clear identity, clear amount, no dispute -- end-to-end without a human agent, while cleanly routing anything outside that segment (hardship, dispute, hostility) toward escalation. **[REQUIRED BY ASSIGNMENT]**

## 3. Goals

- Authenticate the caller before disclosing any debt-related information. **[REQUIRED BY ASSIGNMENT]**
- Disclose identity, company, and purpose at call start, before authentication. **[REQUIRED BY ASSIGNMENT]**
- Handle the primary intents: will-pay, cannot-pay/hardship, dispute, already-paid, wrong-person, callback-request, hostile. **[REQUIRED BY ASSIGNMENT]**
- Log a disposition for every call, with no call ending in a silent/unlogged state. **[REQUIRED BY ASSIGNMENT]**
- Make authentication a property of system *state*, not a property of what the LLM chooses to remember from its instructions. **[ENGINEERING RECOMMENDATION]**

## 4. Non-Goals (this build, per the 24-hour assessment window)

- Production-grade telephony compliance (TCPA/DND-registry checks, real calling-hours enforcement against a live schedule) -- represented in the design, not fully implemented. **[ASSUMPTION]**
- A standalone `escalate_to_agent` tool / live human handoff -- represented as a documented production option only; the working demo logs escalation via `mark_disposition`. **[ENGINEERING RECOMMENDATION]** (confirmed decision)
- A persistent database -- the demo backend uses an in-memory/JSON account store. **[ASSUMPTION]**
- Real SMS/WhatsApp delivery for the payment link -- mocked webhook only. **[BONUS -- OPTIONAL]** (assignment allows/invites a mock trigger, but this is a bonus item, not a required deliverable)

## 5. Assumptions

- One deterministic demo account (Rahul Sharma) is sufficient to exercise every required path. **[ASSUMPTION]**
- Verification is performed via `account_id` + `verification_code`, aligned with the reference document and the approved backend implementation (§9.3, §11.1). **[REFERENCE GUIDANCE]**
- The assignment's "1 day / 24 hours" deadline is a hard constraint that should shape every scope decision below. **[REQUIRED BY ASSIGNMENT]**

## 6. Architecture & Pipeline

```mermaid
flowchart TD
    A[Customer] -->|Outbound call| B[Vapi Platform]
    B --> C[STT: Deepgram Nova-3]
    C --> D[LLM Orchestrator: GPT-4.1]
    D -->|tool call| E[Mock Backend / Tool Layer]
    E --> F{verify_customer result}
    F -->|not verified: no sensitive data| D
    F -->|verified: account data released| D
    D --> G[TTS: Vapi Voice - Naina V2]
    G --> A
    E --> H[(In-memory demo account store)]
    E --> I[(Call/tool log)]
```

**[REFERENCE GUIDANCE]** for the platform/vendor baseline; **[ENGINEERING RECOMMENDATION]** for the selected implementation choices and auth-gated tool boundary shown at `F`.

**Selected Vapi implementation baseline:** LLM `GPT-4.1` **[ENGINEERING RECOMMENDATION]** for low-latency, tool-heavy voice turns; STT `Deepgram Nova-3` **[ENGINEERING RECOMMENDATION]**; TTS `Vapi Voice / Naina V2` **[ENGINEERING RECOMMENDATION]** as confirmed in the live dashboard. The selected voice remains a configuration detail, not an assignment requirement.

### Latency budget per hop

| Hop | Target | Status |
|---|---|---|
| STT (audio -> text) | ~200-300ms | **[ENGINEERING TARGET / ASSUMPTION]** -- Vapi/Deepgram-managed |
| LLM turn (reasoning + tool decision) | ~600-900ms typical, up to ~1.5s on tool-call turns | **[ENGINEERING TARGET / ASSUMPTION]** |
| Tool call round-trip (mock webhook) | <300ms | **[ENGINEERING TARGET / ASSUMPTION]** -- in-memory backend, no external I/O |
| TTS (text -> audio) | ~200-400ms | **[ENGINEERING TARGET / ASSUMPTION]** -- Vapi-managed |
| **End-to-end per conversational turn** | **~1.2-2s** | **[ENGINEERING TARGET / ASSUMPTION]** |

These are engineering targets based on typical real-time voice-agent performance, not measurements from this build. Live calls have been executed during validation. These values intentionally remain engineering targets rather than measured SLAs; observed call-level latency evidence is retained separately in the validation evidence package.

## 7. Components

| Component | Role | Source |
|---|---|---|
| Vapi platform | Telephony transport, STT/TTS orchestration around the LLM | **[REQUIRED BY ASSIGNMENT]** |
| LLM orchestrator | Conversation logic, intent extraction, tool-call decisions | **[REQUIRED BY ASSIGNMENT]** |
| Mock backend / tool layer | Executes all four tools; **owns the authentication boundary**; logs every call | **[ENGINEERING RECOMMENDATION]** |
| Demo account store | One deterministic account (Rahul Sharma) with `overdue_amount`, `emi_amount`, and `dpd` fields | **[ASSUMPTION]** |
| Call/tool log | Append-only log of every tool invocation, verification attempt, and final disposition | **[ENGINEERING RECOMMENDATION]** -- feeds Observability (§16) and test evidence |

## 8. End-to-End Call Flow

1. Call connects. Maya greets, discloses identity/company/purpose (§9.1), asks for verification.
2. LLM calls `verify_customer`. **No sensitive data exists in the LLM's context before this point.**
3. **Fail** -> no sensitive data returned; retry within the 3-attempt limit. After exhaustion, use `NO_RESPONSE` unless the caller explicitly indicates wrong person/wrong number.
   **Success** -> account data (amount, EMI, DPD) enters context for this call only.
4. Maya discloses the overdue amount and purpose in full, negotiates.
5. Intent captured (§9 / conversation flow) -> relevant tool(s) called (`log_promise_to_pay`, `send_payment_link`).
6. Every completed call path attempts to record one terminal `mark_disposition`; unexpected disconnect/no-input paths use the corresponding call-end/no-response handling where technically possible.
7. Call ends.

## 9. Authentication & Data Safety

### 9.1 Pre-auth purpose disclosure vs. debt disclosure

The assignment requires mandatory self/company/purpose disclosure at call start, but the purpose stated at that point must not itself constitute debt disclosure. This build draws that line explicitly:

**Purpose disclosure (pre-auth, always spoken):**
> "Hi, this is Maya calling on behalf of Kapture Finance. May I speak with Rahul Sharma? Before I discuss any account information, I need to verify your identity -- could you confirm your account ID and verification code?"

This satisfies: who is calling (Maya), on whose behalf (Kapture Finance), and a general account-related purpose -- without naming a loan product, without stating that the account is overdue, without a rupee figure, and without a DPD count. If a third party answers, they learn only that Kapture Finance is asking to speak with a specific named individual -- not that any account is delinquent, and not even that the call concerns a loan specifically.

**Call-recording disclosure line:** a "this call may be recorded" statement is common IVR/compliance practice, but it is **not specified by the assignment or reference document**. If introduced in a future production configuration, it should be treated as an **[ENGINEERING RECOMMENDATION]** / **[ASSUMPTION]**, not as an assignment requirement.

**Debt disclosure (post-auth only):**
> "Thanks -- I can see your Kapture Finance personal loan has an overdue EMI of INR 8,499, now 12 days past due. I'm calling to help you resolve that today."

This line is only reachable in the conversation graph after `verify_customer` returns `verified: true`. The distinction is enforced structurally, not just by prompt instruction (§9.2).

### 9.2 Structural enforcement -- why the backend is the boundary, not the prompt

**[ENGINEERING RECOMMENDATION]** Sensitive fields (`overdue_amount`, `emi`, `dpd`, loan status) are **not included in the Vapi system prompt or initial context**. They are returned only inside the `verify_customer` tool-call response, and only when verification succeeds.

This matters because the assignment's own evaluation criteria ask *"is auth actually enforced, or can the bot be talked past it?"* -- a question specifically about whether the LLM can be manipulated into leaking data it already has, not just whether the surface conversation looks gated. If debt figures sat in the system prompt, they'd be present in the model's context from turn one; any successful prompt injection, jailbreak, or social-engineering path could potentially extract them, because the model already knows them -- the "don't reveal until verified" instruction is then a behavioral rule layered on top of already-present data, and a single instruction-following failure is a full breach.

By withholding the values until the tool call returns them, a pre-auth extraction attempt has nothing to extract -- the model cannot disclose what isn't in its context. This turns "auth before disclosure" from a rule the LLM must remember into a fact about what data physically exists at that point in the conversation, which is the stronger guarantee the evaluation criteria are actually probing for.

### 9.3 Verification factors

`account_id` + `verification_code`. **[REFERENCE GUIDANCE]** -- aligned with the reference document and the approved backend implementation. `account_id` identifies the target account; `verification_code` is a demo verification value representing the last 4 digits of PAN *or* birth year (an implementation detail of the mock backend, not something the LLM needs to know beyond "ask for the verification code"). Successful verification may return protected account data; failed verification returns none. This interface is used consistently across the HLD, the tool JSON schema, the backend, and Vapi configuration -- see §11.1.

## 10. Conversation State Machine

```mermaid
stateDiagram-v2
    [*] --> GREETING
    GREETING --> IDENTITY_VERIFICATION: purpose disclosed
    IDENTITY_VERIFICATION --> IDENTITY_VERIFICATION: verify_customer fails, attempts < 3
    IDENTITY_VERIFICATION --> DISCLOSURE_AND_NEGOTIATION: verify_customer succeeds
    IDENTITY_VERIFICATION --> VERIFICATION_EXHAUSTED: 3 failed attempts
    VERIFICATION_EXHAUSTED --> WRAP_UP: mark_disposition(NO_RESPONSE)
    DISCLOSURE_AND_NEGOTIATION --> ACTION_EXECUTION: intent captured
    DISCLOSURE_AND_NEGOTIATION --> WRAP_UP: do-not-call requested (immediate exit)
    ACTION_EXECUTION --> WRAP_UP: disposition logged
    WRAP_UP --> [*]
```

`authenticated` is a boolean owned by the backend session, set only by a successful `verify_customer` result -- never inferred by the LLM from conversational cues (e.g. the caller simply asserting "yes, this is Rahul"). **[REQUIRED BY ASSIGNMENT]** -- this is precisely the "state-enforced, not prompt-discretionary" requirement from the brief.

### 10.1 Intents & entities (captured in DISCLOSURE_AND_NEGOTIATION)

| Intent | Entities extracted | Resulting disposition |
|---|---|---|
| will-pay | PTP date, PTP amount | `PTP_AGREED` |
| cannot-pay / hardship | reason (optional) | `HARDSHIP_ESCALATED` |
| dispute | dispute reason | `DISPUTED` |
| already-paid | payment date (optional) | `ALREADY_PAID` |
| wrong-person | -- | `WRONG_PERSON` |
| callback-request | preferred time (optional) | `NO_RESPONSE` + callback note containing the requested time |
| hostile / abusive | -- | `HARDSHIP_ESCALATED` (mapped -- see §11.4) or a `DO_NOT_CALL`-adjacent close, de-escalate and end politely |
| do-not-call | -- | `DO_NOT_CALL`, call ends immediately, no further negotiation |

## 11. Tools / API Contracts

All four tools are served by the mock backend. **[REQUIRED BY ASSIGNMENT: minimum 3; this design uses 4, all from the reference baseline]**

### 11.0 Session/call ID -- LLM-facing parameters vs. backend metadata

**[ENGINEERING RECOMMENDATION]** The authoritative session/call identifier is **backend metadata**, obtained by the mock backend from the Vapi webhook request (the platform includes the call/session ID on every tool-call webhook). The LLM is never responsible for inventing, remembering, or supplying this ID as a tool argument -- doing so would let a prompt-manipulation attempt potentially forge or misdirect it.

- **LLM-facing parameters** (what the model actually supplies in tool calls): `account_id`, `verification_code`, `ptp_date`, `amount`, `channel`, `status`, `notes`.
- **Backend metadata** (never an LLM-supplied argument): the Vapi call/session ID from the webhook request, used by the backend to locate and update authorization state (`authenticated`, verification-attempt count, and the `account_id` that was verified) for that call.

**[ENGINEERING RECOMMENDATION] Session-to-account binding:** authentication is bound to the specific `account_id` that was verified, not just to a bare `authenticated` boolean. Every protected tool call (`log_promise_to_pay`, `send_payment_link`, and the authenticated-only `mark_disposition` statuses) must satisfy **both**: `authenticated === true` for this session, **and** the `account_id` supplied in that tool call matches the `account_id` that succeeded verification for this session. This closes a narrower gap than a bare boolean flag would: without it, a verified session could in principle be used to reference a different account's data mid-call. With it, "authenticated" effectively means "authenticated for this one account," which is the stronger and more precise reading of the assignment's auth requirement.

The tool signatures below reflect this split -- none take a `session_id` argument from the LLM. Protected action tools carry `account_id` so the backend can compare it with the session's verified account; `mark_disposition.account_id` is optional because safe pre-auth outcomes such as `WRONG_PERSON` and `DO_NOT_CALL` may be recorded without account authentication.

### 11.1 `verify_customer`
- **Input (LLM-facing):** `{ account_id: string, verification_code: string }`
- **Output (success):** `{ verified: true, customer_name, loan_type, overdue_amount, emi_amount, dpd }`
- **Output (fail):** `{ verified: false }` -- **no other fields present**
- Backend, using the webhook-derived call ID, sets `authenticated = true` on that session only on success.

### 11.2 `log_promise_to_pay`
- **Input (LLM-facing):** `{ account_id: string, ptp_date: string (YYYY-MM-DD), amount: number }`
- **Output:** `{ logged: true, ptp_id }`
- **Precondition:** backend checks `authenticated == true` for this call's session (via webhook-derived call ID) **and** that this call's `account_id` was the one verified -- rejects otherwise. See §11.5 for the full authorization matrix.

### 11.3 `send_payment_link`
- **Input (LLM-facing):** `{ account_id: string, channel: "SMS" | "WhatsApp" | "BOTH" }`
- **Output:** `{ sent: true, link_id }` (mocked -- logs the trigger, does not call a real SMS/WhatsApp API)
- **Precondition:** `authenticated == true` for this call's session **and** matching `account_id`.

### 11.4 `mark_disposition`
- **Input (LLM-facing):** `{ account_id?: string, status: "PTP_AGREED" | "ALREADY_PAID" | "DISPUTED" | "HARDSHIP_ESCALATED" | "WRONG_PERSON" | "DO_NOT_CALL" | "NO_RESPONSE", notes?: string }`
- **Output:** `{ logged: true }`
- **Precondition:** conditional -- see §11.5. Every completed call path must attempt to record one terminal disposition (see §17 for the disconnect/no-input caveat).

### 11.5 `mark_disposition` authorization matrix

**[ENGINEERING RECOMMENDATION]** The backend enforces two categories, keyed off the same `authenticated` flag used by §11.2/11.3:

| Category | Statuses | Backend rule |
|---|---|---|
| Unauthenticated-safe | `WRONG_PERSON`, `DO_NOT_CALL`, `NO_RESPONSE` | Allowed regardless of `authenticated` -- these outcomes must be loggable even when the call never reaches verification |
| Authenticated-only | `PTP_AGREED`, `ALREADY_PAID`, `DISPUTED`, `HARDSHIP_ESCALATED` | Backend rejects unless `authenticated == true` for this session **and** the session's verified `account_id` matches -- these outcomes imply account-specific context that shouldn't be logged for an unverified caller or misattributed to the wrong account |

This mirrors the same enforcement pattern as §11.2/11.3: the backend, not the LLM's judgment, decides whether a disposition is permitted for the current session state and, for authenticated-only outcomes, whether the supplied `account_id` matches the verified account.

### 11.6 On `escalate_to_agent` (documented, not built)

**[ENGINEERING RECOMMENDATION]** -- Production architecture option, not part of this assessment build. In production, hostile callers or complex hardship cases would call `escalate_to_agent({reason, transcript_summary})` (call ID again taken from backend/webhook metadata, not LLM-supplied), which would enqueue the call for live agent takeover or a scheduled human callback, returning `{escalated: true, queue_position}`. For this assessment, the same outcomes are represented by `mark_disposition(status: "HARDSHIP_ESCALATED", notes: "<reason>")`, which is sufficient to demonstrate the *decision logic* the evaluators are scoring, without building a live handoff/queueing system in a 24-hour window.

## 12. Mock Backend

Single Node.js + Express server with one dispatch route by tool name. **[ASSUMPTION]** -- dispatch-by-name is simpler for a 1-day build. In-memory account object for Rahul Sharma. Every tool call, verification attempt, and disposition is appended to a JSON log file, which doubles as test evidence and observability data.

## 13. Guardrails & Compliance

- Mandatory disclosure at call start (§9.1). **[REQUIRED BY ASSIGNMENT]**
- Verification is capped at 3 attempts. After exhaustion, the call uses `NO_RESPONSE` unless the caller explicitly indicates wrong person/wrong number. This prevents infinite-loop brute-forcing. **[ENGINEERING RECOMMENDATION]**
- No threats, no repeated pressure after a clear "no" or hardship signal -- negotiate once, offer options, respect a firm decline. **[REQUIRED BY ASSIGNMENT]**
- Do-not-call requests halt all further negotiation immediately, regardless of where in the flow they occur. **[REQUIRED BY ASSIGNMENT]**
- Permitted calling hours -- calls must be placed only within the client's configured permitted calling window. The specific window is not provided in the assessment and is not enforced in this demo. **[ASSUMPTION]**
- Off-topic/hallucination guardrail: system prompt scopes Maya strictly to this account and this purpose; it declines and redirects on out-of-scope requests rather than improvising. **[ENGINEERING RECOMMENDATION]**

## 14. Edge Cases

| Case | Handling |
|---|---|
| Already paid | Acknowledge, note for verification, `mark_disposition(ALREADY_PAID)`, no further pressure |
| Disputes the amount | Acknowledge, log dispute reason, `mark_disposition(DISPUTED)`, no payment pressure |
| Requests do-not-call | Immediate stop, `mark_disposition(DO_NOT_CALL)` |
| Wrong number | Apologize, end call, `mark_disposition(WRONG_PERSON)`, **no debt info spoken at any point** |
| Voicemail / no-input timeout | Scripted timeout line, then `mark_disposition(NO_RESPONSE)` |
| Abusive caller | One de-escalation attempt, then polite close, `mark_disposition(HARDSHIP_ESCALATED)` with a note |
| Mid-call language switch (EN/HI) | See §15 (bonus) |
| Tool/webhook failure | Scripted fallback line ("I'm having trouble pulling that up -- let me try again" / graceful close), never a hallucinated value |

## 15. Bilingual Handling (Bonus)

**[BONUS -- OPTIONAL]** System prompt instructs Maya to detect the caller's language from their utterance and respond in kind, switching cleanly between English and Hindi/Hinglish mid-call without restarting the conversation state. Given the 24-hour window, this is treated as a stretch goal attempted after the core English flow is fully working and tested.

## 16. Observability

Logged per call: every tool call (name, params, result, timestamp), verification attempt count and outcomes, final disposition, rough per-turn latency stamps. **[ENGINEERING RECOMMENDATION]**

Metrics the design supports computing from that log **[REQUIRED BY ASSIGNMENT]**: containment rate (calls resolved without escalation), PTP rate (PTP_AGREED / total calls), average per-turn latency, drop rate (NO_RESPONSE / total calls).

## 17. Escalation & Disposition

Every completed call path must attempt to record one terminal disposition; unexpected disconnects/no-input paths are captured through the corresponding call-end/no-response handling. This is the single non-negotiable invariant for the demo: **[ENGINEERING RECOMMENDATION]** if the test suite finds any completed call path that can end without a disposition logged, that's treated as a build defect, not an acceptable edge case.

## 18. Testing & Evaluation Approach

**[BONUS -- OPTIONAL]** A future eval harness could replay a fixed set of conversation transcripts (failed verification, PTP, dispute, already-paid, wrong-person, do-not-call, hardship, bilingual, tool-failure) against the live assistant, asserting on (a) disposition correctness, (b) zero pre-auth sensitive-field leakage via a keyword/regex check on pre-`verify_customer` transcript segments, and (c) latency percentiles. **[ENGINEERING RECOMMENDATION]**

## 19. Risks & Limitations

- Trial-tier Vapi/LLM latency may exceed the targets in §6 under real network conditions -- targets, not guarantees.
- A single deterministic demo account limits how thoroughly "wrong data" scenarios can be exercised.
- No real telephony compliance (DND registry, calling-hours enforcement) -- noted as a gap, not solved.
- LLM-driven intent classification (dispute vs. hardship vs. hostile) can misclassify ambiguous utterances; the state machine tolerates this by keeping `mark_disposition` as a catch-all rather than requiring perfect classification.

## 20. Future Improvements (with more time)

Real `escalate_to_agent` with live-queue integration; persistent datastore with multiple demo accounts; real SMS/WhatsApp delivery; calling-hours/DND enforcement at the dialer level; automated regression eval harness (§18) wired into CI.

---

*Diagram source (§6, §10) is provided as Mermaid -- render directly in GitHub/VS Code, or export to PNG for the submission's "one architecture diagram" requirement.*
