# Prompt Design Notes

## Scope

`vapi/final_system_prompt.txt` is the production prompt for Maya's full collections flow. It is designed to work with the existing backend and the exact tools in `vapi/tool_schemas.json`.

## Security boundary

The prompt reinforces, but does not replace, backend enforcement. The backend remains the authority for authentication, session state, account binding, verification attempt limits, and protected tool authorization.

The prompt intentionally does not include demo debt values, payment status, DPD, EMI amount, overdue amount, verification code, or any other sensitive account data. Those values enter the model context only through a successful `verify_customer` result.

## Pre-auth disclosure safety

The greeting identifies Maya and Kapture Finance, states the safe general purpose as "an account matter," then asks for Rahul Sharma. Before verification, Maya may say this is about account information, but must not mention debt, overdue status, EMI, DPD, loan type, payment status, or any amount.

This keeps the opening third-party safe while still satisfying the assignment's identity and purpose disclosure requirement.

## Tool calling rules

The prompt uses only the implemented tool names:

- `verify_customer`
- `log_promise_to_pay`
- `send_payment_link`
- `mark_disposition`

It uses only schema-defined parameters:

- `account_id`
- `verification_code`
- `ptp_date`
- `amount`
- `channel`
- `status`
- `notes`

The prompt instructs Maya not to claim a tool action succeeded unless the tool result confirms success.

## Dispositions

The prompt uses exactly the seven implemented disposition values:

- `PTP_AGREED`
- `ALREADY_PAID`
- `DISPUTED`
- `HARDSHIP_ESCALATED`
- `WRONG_PERSON`
- `DO_NOT_CALL`
- `NO_RESPONSE`

It mirrors the backend authorization categories: `WRONG_PERSON`, `DO_NOT_CALL`, and `NO_RESPONSE` are unauthenticated-safe; account-specific statuses require successful verification.

`WRONG_PERSON` is reserved for an explicit wrong-person or wrong-number signal. Failed or exhausted verification without that signal uses `NO_RESPONSE` with notes, because the implemented backend/schema have no separate authentication-failure disposition and the assistant must not falsely classify a legitimate caller as the wrong person.

## Failure handling

Tool failures, timeouts, and logical failures must not be treated as success. The prompt tells Maya to state that the requested action could not be completed, avoid disclosure when unauthenticated, and close with an appropriate disposition when needed.

## Language handling

English remains the primary live build. The prompt allows a natural mid-call language switch where possible, but does not claim full Hindi support is already implemented. This keeps bilingual behavior as the documented optional bonus rather than a guaranteed current feature.
