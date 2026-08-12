# Kapture Maya Final Submission

This package contains the final documentation and submission artifacts for the Kapture Finance AI Voice Collections Agent assessment.

## 1. Project overview

Maya is an outbound collections voice agent for Kapture Finance. She verifies the intended customer before disclosing protected account information, supports promise-to-pay and mocked payment-link actions, and records a terminal disposition for completed call paths.

Demo scenario: Rahul Sharma, Personal Loan, overdue EMI INR 8,499, EMI amount INR 8,499, 12 DPD.

## 2. Final architecture

`Customer -> Vapi / Telephony -> Deepgram Nova-3 -> GPT-4.1 -> Node.js + Express tool backend -> Vapi Voice / Naina V2 -> Customer`

The backend is the authorization authority. The Vapi call/session identifier is backend metadata from `message.call.id`, not an LLM-supplied argument.

## 3. Security model

- `verify_customer` is the authentication gate.
- Sensitive debt values are not present in the initial system prompt/context.
- Protected tools require an authenticated session and a matching verified `account_id`.
- The backend does not trust an LLM-claimed authentication state.
- Webhook authentication uses a bearer credential.
- Idempotency is scoped by `callId:toolCallId`.

## 4. Final Vapi configuration

- Assistant: `Maya - Kapture Collections (Demo)`
- Model: `GPT-4.1`
- STT: `Deepgram Nova-3`
- Voice: `Naina V2`
- First message: `assistant-speaks-first`
- Tools: 4 Custom Tools
- Webhook authentication: Vapi Custom Credential / Bearer Token

See `Assistant_Configuration.md` for the configuration summary.

## 5. Tools

| Tool | Purpose |
|---|---|
| `verify_customer` | Authenticate before protected disclosure |
| `log_promise_to_pay` | Log an agreed payment date and amount |
| `send_payment_link` | Trigger a mocked payment-link action |
| `mark_disposition` | Record the final disposition |

Exact schemas: `Tool_Schemas.json`.

## 6. Testing and validation

- Backend automated tests: 36/36 PASS.
- Live Vapi validation covered successful verification, failed verification, protected-data release after verification, all four business tools, PTP, DNC, and the required already-paid edge-case demo path.
- The final demo video is referenced by `demo/Demo_Link.txt`.

## 7. Important implementation behavior

- Verification is limited to 3 attempts.
- Exhausted verification uses `NO_RESPONSE` unless the caller explicitly identifies as the wrong person/wrong number.
- Authenticated-only dispositions are backend-enforced.
- Tool success is never claimed until the real tool result returns successfully.
- Financial values are preserved exactly; the voice prompt uses TTS-safe spoken INR formatting.

## 8. Limitations

- In-memory deterministic demo data rather than a production database.
- Mocked payment-link delivery.
- No live human handoff queue.
- Production telephony compliance controls such as live DND/calling-window enforcement are outside this assessment build.

## 9. Bonus items

- Mock payment-link trigger: implemented.
- Bilingual English/Hindi handling: documented as optional and not required for core completion.
- Scale/evaluation framework: documented as an optional future enhancement.

## 10. Submission contents

- `HLD_Document.pdf` - Task 1 HLD
- `HLD_Document.docx` - editable HLD source
- `Architecture_Diagram.svg` - architecture diagram
- `Architecture_Source.mmd` - Mermaid source
- `State_Machine.mmd` - Mermaid state-machine source
- `Final_System_Prompt.txt` - final tested system prompt
- `Tool_Schemas.json` - final tool contracts
- `Assistant_Configuration.md` - final Vapi configuration
- `evidence/` - validation evidence summaries
- `demo/Demo_Link.txt` - final demo URL
