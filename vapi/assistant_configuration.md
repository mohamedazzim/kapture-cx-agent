# Vapi Assistant Configuration - Kapture Collections Voicebot (Maya)

Status: FINAL TESTED CONFIGURATION

| Field | Value | Classification |
|---|---|---|
| Assistant name | `Maya - Kapture Collections (Demo)` | [ENGINEERING RECOMMENDATION] |
| Model | `OpenAI / gpt-4.1` | [ENGINEERING RECOMMENDATION] |
| First message mode | `assistant-speaks-first` | [ENGINEERING RECOMMENDATION] |
| Transcriber | `Deepgram / nova-3 / en` | [ENGINEERING RECOMMENDATION] |
| Voice | `Vapi / Naina V2` | [ENGINEERING RECOMMENDATION] - confirmed in final dashboard configuration |
| Tools | 4 Custom Tools | [REQUIRED BY ASSIGNMENT] - exceeds minimum of 3 |
| Server URL strategy | Tool-level | [ENGINEERING RECOMMENDATION] |
| Webhook auth | Vapi Custom Credential / Bearer Token | [ENGINEERING RECOMMENDATION] |
| Session identity | Backend-derived from `message.call.id` | [ENGINEERING RECOMMENDATION] |

## Wired tools

- `verify_customer`
- `log_promise_to_pay`
- `send_payment_link`
- `mark_disposition`

## Security boundary

The LLM never supplies `session_id`. The backend derives call/session identity from Vapi metadata and enforces authentication plus session-to-account binding before protected operations.
