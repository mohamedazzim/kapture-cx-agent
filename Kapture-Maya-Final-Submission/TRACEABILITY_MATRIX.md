# Requirement Traceability Matrix - Kapture Maya

| ID | Requirement | Artifact | Implementation / Evidence | Status |
|---|---|---|---|---|
| R-01 | HLD document + architecture diagram | HLD_Document.pdf, Architecture_Diagram.svg | Final artifacts | COMPLETE |
| R-02 | Architecture/pipeline + latency budget per hop | HLD section 6 | Design documented; live validation evidence retained separately | COMPLETE |
| R-03 | State machine with auth state-enforced | State_Machine.mmd, HLD section 10 | Backend session auth; successful verify_customer is the only auth transition | COMPLETE |
| R-04 | Intents/entities | HLD section 10.1 | Will-pay, hardship, dispute, already-paid, wrong-person, callback, hostile, DNC | COMPLETE |
| R-05 | Tools/API inputs/outputs | Tool_Schemas.json, HLD section 11 | Four custom tools wired to the backend | COMPLETE |
| R-06 | Auth/data safety | HLD section 9, Final_System_Prompt.txt | Protected data released only after successful verification | COMPLETE |
| R-07 | Guardrails/compliance | HLD section 13, Final_System_Prompt.txt | No threats, DNC, pre-auth protection, tool-result discipline | COMPLETE |
| R-08 | Required edge cases | HLD section 14, evidence | Already-paid, dispute, DNC, wrong-person, no-input, abusive, tool failure | COMPLETE |
| R-09 | Escalation/disposition | HLD section 17, mark_disposition | Terminal disposition logic and backend enforcement | COMPLETE |
| R-10 | Observability/metrics | HLD section 16, JSONL audit logging | Tool calls, verification attempts, dispositions, latency stamps | COMPLETE |
| R-11 | Vapi assistant configuration | Assistant_Configuration.md | GPT-4.1, Deepgram Nova-3, Naina V2, four tools | COMPLETE |
| R-12 | Final system prompt | Final_System_Prompt.txt | Matches tested assistant behavior | COMPLETE |
| R-13 | >=3 tools wired | Tool_Schemas.json + live demo evidence | 4 tools wired | COMPLETE |
| R-14 | Guardrails in practice | security-evidence.md, live logs, demo | Verification-before-disclosure, DNC, already-paid | COMPLETE |
| R-15 | Working demo: PTP + one required edge case | demo/Demo_Link.txt, PTP-evidence.md, ALREADY-PAID-evidence.md | Recorded demo shows PTP + already-paid | COMPLETE |
| R-16 | Prompt + tool schemas submitted | Final_System_Prompt.txt, Tool_Schemas.json | Final artifacts | COMPLETE |
| R-17 | README | README.md | Setup, design decisions, debugging, limitations, submission contents | COMPLETE |
| R-18 | Single submission channel | demo/Demo_Link.txt + final package | Ready for Drive/email submission | COMPLETE |
| R-19 | Backend-derived session/call ID | HLD section 11.0, Tool_Schemas.json | No LLM-facing session_id | COMPLETE |
| R-20 | Session-to-account binding | HLD sections 11.0/11.5, backend evidence | Protected tools require matching verified account | COMPLETE |
| B-01 | Bilingual handling | HLD section 15 | Optional bonus, documented | OPTIONAL |
| B-02 | Mock SMS/WhatsApp payment link | send_payment_link | Mocked trigger implemented and demonstrated | BONUS COMPLETE |
| B-03 | Scale/evaluation framework note | HLD section 18 | Optional evaluation approach documented | BONUS COMPLETE |

## Notes

- Latency figures in the HLD are design targets, not measured SLAs.
- Bonus items are not required for core completion.
- `WRONG_PERSON` is used only when the caller explicitly indicates wrong person/wrong number; exhausted verification otherwise uses `NO_RESPONSE`.
