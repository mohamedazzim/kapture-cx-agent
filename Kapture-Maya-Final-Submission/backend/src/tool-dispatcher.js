const { DEMO_CURRENT_DATE } = require('./stores');

const SAFE_DISPOSITIONS = new Set(['WRONG_PERSON', 'DO_NOT_CALL', 'NO_RESPONSE']);
const AUTHENTICATED_DISPOSITIONS = new Set([
  'PTP_AGREED',
  'ALREADY_PAID',
  'DISPUTED',
  'HARDSHIP_ESCALATED',
]);
const VALID_DISPOSITIONS = new Set([...SAFE_DISPOSITIONS, ...AUTHENTICATED_DISPOSITIONS]);
const VALID_PAYMENT_CHANNELS = new Set(['SMS', 'WhatsApp', 'BOTH']);

function failure(error) {
  return { success: false, error };
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseArguments(rawArguments) {
  if (isPlainObject(rawArguments)) return { valid: true, value: rawArguments };
  if (typeof rawArguments !== 'string') return { valid: false, value: {} };

  try {
    const value = JSON.parse(rawArguments);
    return isPlainObject(value) ? { valid: true, value } : { valid: false, value: {} };
  } catch {
    return { valid: false, value: {} };
  }
}

function normalizeDemoAccountId(accountId) {
  if (accountId === '88392' || accountId === 'acc-88392' || accountId === 'acc88392') return 'ACC-88392';
  return accountId;
}

function normalizeToolCall(toolCall, index) {
  const functionDefinition = isPlainObject(toolCall?.function) ? toolCall.function : null;
  const hasTopLevelArguments = isPlainObject(toolCall) && Object.hasOwn(toolCall, 'arguments') && toolCall.arguments !== undefined;
  return {
    toolCallId: typeof toolCall?.id === 'string' && toolCall.id.length > 0 ? toolCall.id : `invalid-tool-call-${index}`,
    toolName:
      (typeof toolCall?.name === 'string' && toolCall.name) ||
      (typeof functionDefinition?.name === 'string' && functionDefinition.name) ||
      (typeof toolCall?.toolName === 'string' && toolCall.toolName) ||
      null,
    rawArguments: hasTopLevelArguments ? toolCall.arguments : functionDefinition?.arguments,
  };
}

function sanitizeArgumentsForDebug(rawArguments) {
  const parsed = parseArguments(rawArguments);
  if (!parsed.valid) return { argumentKeys: [], sanitizedArguments: null };

  const sanitizedArguments = {};
  for (const [key, value] of Object.entries(parsed.value)) {
    if (key === 'verification_code') {
      sanitizedArguments[key] = '[REDACTED]';
    } else if (key === 'account_id' || key === 'status' || key === 'channel') {
      sanitizedArguments[key] = value;
    } else {
      sanitizedArguments[key] = '[PRESENT]';
    }
  }

  return { argumentKeys: Object.keys(parsed.value), sanitizedArguments };
}

function debugPayloadShape(message, toolCallList) {
  const callId = typeof message.call?.id === 'string' ? message.call.id : null;
  const toolCalls = toolCallList.map((toolCall, index) => {
    const normalized = normalizeToolCall(toolCall, index);
    const functionDefinition = isPlainObject(toolCall?.function) ? toolCall.function : null;
    const debugArguments = sanitizeArgumentsForDebug(normalized.rawArguments);
    return {
      id: typeof toolCall?.id === 'string' ? toolCall.id : null,
      name: typeof toolCall?.name === 'string' ? toolCall.name : null,
      toolName: typeof toolCall?.toolName === 'string' ? toolCall.toolName : null,
      type: typeof toolCall?.type === 'string' ? toolCall.type : null,
      functionName: typeof functionDefinition?.name === 'string' ? functionDefinition.name : null,
      normalizedToolName: normalized.toolName,
      argumentKeys: debugArguments.argumentKeys,
      sanitizedArguments: debugArguments.sanitizedArguments,
    };
  });

  console.debug('[DEBUG] Vapi webhook tool-call shape:', JSON.stringify({
    callId,
    messageType: message.type,
    hasToolCallList: Array.isArray(toolCallList),
    toolCalls,
  }));
}

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function requiresAuthorizedAccount(stores, callId, accountId) {
  const session = stores.sessions.get(callId);
  const canonicalAccountId = normalizeDemoAccountId(accountId);
  if (!session) return { ok: false, error: 'Authorization denied: session does not exist.', reason: 'SESSION_MISSING' };
  if (session.authenticated !== true) {
    return { ok: false, error: 'Authorization denied: customer is not verified for this session.', reason: 'AUTHORIZATION_DENIED' };
  }
  if (typeof canonicalAccountId !== 'string' || canonicalAccountId !== session.account_id) {
    return { ok: false, error: 'Authorization denied: requested account does not match the verified session account.', reason: 'ACCOUNT_BINDING_DENIED' };
  }
  return { ok: true, session, accountId: canonicalAccountId };
}

function verificationSuccessResult(account) {
  return `Verification successful. verified=true. customer_name=${account.customer_name}. loan_type=${account.loan_type}. overdue_amount=${account.overdue_amount}. emi_amount=${account.emi_amount}. dpd=${account.dpd}.`;
}

function formatToolResult(result) {
  return typeof result === 'string' ? result : JSON.stringify(result);
}

function createToolDispatcher({ stores, auditLog }) {
  function verifyCustomer(callId, args, argumentsValid) {
    const session = stores.sessions.getOrCreate(callId);
    if (session.verification_attempts >= 3) {
      return { result: 'Verification failed. verified=false.', verificationAttempt: session.verification_attempts, verificationResult: false };
    }

    session.verification_attempts += 1;
    const accountId = argumentsValid ? normalizeDemoAccountId(args.account_id) : undefined;
    const verificationCode = argumentsValid ? args.verification_code : undefined;
    const account = typeof accountId === 'string' ? stores.accounts.get(accountId) : null;
    const isVerified = Boolean(
      account &&
      typeof verificationCode === 'string' &&
      verificationCode === account.verification_code,
    );

    if (!isVerified) {
      return { result: 'Verification failed. verified=false.', verificationAttempt: session.verification_attempts, verificationResult: false };
    }

    session.authenticated = true;
    session.account_id = account.account_id;
    return {
      result: verificationSuccessResult(account),
      verificationAttempt: session.verification_attempts,
      verificationResult: true,
    };
  }

  function logPromiseToPay(callId, args, argumentsValid) {
    if (!argumentsValid || typeof args.account_id !== 'string') return { result: failure('Invalid request: account_id is required.') };
    const accountId = normalizeDemoAccountId(args.account_id);
    if (!isValidIsoDate(args.ptp_date)) return { result: failure('Invalid request: ptp_date must be a valid YYYY-MM-DD date.'), blockReason: 'PTP_DATE_INVALID' };
    if (args.ptp_date < DEMO_CURRENT_DATE) return { result: failure('PTP date cannot be in the past.'), blockReason: 'PTP_DATE_PAST' };
    if (typeof args.amount !== 'number' || !Number.isFinite(args.amount) || args.amount <= 0) {
      return { result: failure('Invalid request: amount must be a positive number.'), blockReason: 'INVALID_AMOUNT' };
    }

    const authorization = requiresAuthorizedAccount(stores, callId, accountId);
    if (!authorization.ok) return { result: failure(authorization.error), authorizationResult: 'denied', blockReason: authorization.reason };

    const ptpId = stores.actions.addPromiseToPay({
      call_id: callId,
      account_id: authorization.accountId,
      ptp_date: args.ptp_date,
      amount: args.amount,
      timestamp: new Date().toISOString(),
    });
    return { result: { logged: true, ptp_id: ptpId }, authorizationResult: 'allowed' };
  }

  function sendPaymentLink(callId, args, argumentsValid) {
    if (!argumentsValid || typeof args.account_id !== 'string') return { result: failure('Invalid request: account_id is required.') };
    const accountId = normalizeDemoAccountId(args.account_id);
    if (!VALID_PAYMENT_CHANNELS.has(args.channel)) {
      return { result: failure('Invalid request: channel must be SMS, WhatsApp, or BOTH.') };
    }

    const authorization = requiresAuthorizedAccount(stores, callId, accountId);
    if (!authorization.ok) return { result: failure(authorization.error), authorizationResult: 'denied', blockReason: authorization.reason };

    const linkId = stores.actions.addPaymentLink({
      call_id: callId,
      account_id: authorization.accountId,
      channel: args.channel,
      timestamp: new Date().toISOString(),
    });
    return { result: { sent: true, link_id: linkId }, authorizationResult: 'allowed' };
  }

  function markDisposition(callId, args, argumentsValid) {
    if (!argumentsValid || !VALID_DISPOSITIONS.has(args.status)) {
      return { result: failure('Invalid request: status must be one of the seven configured disposition values.') };
    }
    if (Object.hasOwn(args, 'notes') && typeof args.notes !== 'string') {
      return { result: failure('Invalid request: notes must be a string when supplied.') };
    }

    if (AUTHENTICATED_DISPOSITIONS.has(args.status)) {
      const accountId = normalizeDemoAccountId(args.account_id);
      const authorization = requiresAuthorizedAccount(stores, callId, accountId);
      if (!authorization.ok) return { result: failure(authorization.error), authorizationResult: 'denied', blockReason: authorization.reason };
      stores.actions.addDisposition({
        call_id: callId,
        account_id: authorization.accountId,
        status: args.status,
        notes: args.notes,
        timestamp: new Date().toISOString(),
      });
      stores.sessions.getOrCreate(callId).terminal = true;
      return { result: { logged: true }, authorizationResult: 'allowed', finalDisposition: args.status };
    }

    stores.actions.addDisposition({
      call_id: callId,
      account_id: typeof args.account_id === 'string' ? args.account_id : null,
      status: args.status,
      notes: args.notes,
      timestamp: new Date().toISOString(),
    });
    stores.sessions.getOrCreate(callId).terminal = true;
    return { result: { logged: true }, authorizationResult: 'not_required', finalDisposition: args.status };
  }

  const handlers = {
    verify_customer: verifyCustomer,
    log_promise_to_pay: logPromiseToPay,
    send_payment_link: sendPaymentLink,
    mark_disposition: markDisposition,
  };

  function dispatch(callId, toolCall, index) {
    const normalizedToolCall = normalizeToolCall(toolCall, index);
    const { toolCallId, toolName, rawArguments } = normalizedToolCall;
    const startedAt = process.hrtime.bigint();

    if (!callId) {
      const result = failure('Invalid request: message.call.id is required.');
      auditLog.append({ call_id: null, tool_name: toolName, arguments: null, authorization_result: 'denied', tool_execution_result: result, latency_ms: 0 });
      return { toolCallId, result: JSON.stringify(result) };
    }

    const replay = stores.executions.get(callId, toolCallId);
    if (replay) {
      auditLog.append({
        call_id: callId,
        tool_name: toolName,
        arguments: parseArguments(rawArguments).value,
        tool_execution_result: replay,
        latency_ms: Number(process.hrtime.bigint() - startedAt) / 1e6,
        idempotent_replay: true,
      });
      return { toolCallId, result: formatToolResult(replay) };
    }

    const parsed = parseArguments(rawArguments);
    const handler = handlers[toolName];
    const session = stores.sessions.getOrCreate(callId);
    const terminalBlockedTools = new Set(['log_promise_to_pay', 'send_payment_link', 'mark_disposition']);
    let outcome;
    if (session.terminal === true && terminalBlockedTools.has(toolName)) {
      outcome = { result: failure('Call session is already closed.'), authorizationResult: 'denied', blockReason: 'SESSION_TERMINAL' };
    } else if (!handler) {
      outcome = { result: failure('Invalid request: unknown tool name.') };
    } else {
      try {
        outcome = handler(callId, parsed.value, parsed.valid);
      } catch (error) {
        outcome = { result: failure('Tool execution failed safely.'), authorizationResult: 'error' };
        console.error(`Tool execution failed for ${toolName}:`, error.message);
      }
    }

    const latencyMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    stores.executions.set(callId, toolCallId, outcome.result);
    auditLog.append({
      call_id: callId,
      tool_name: toolName,
      arguments: parsed.value,
      verification_attempt: outcome.verificationAttempt,
      verification_result: outcome.verificationResult,
      authorization_result: outcome.authorizationResult,
      final_disposition: outcome.finalDisposition,
      block_reason: outcome.blockReason,
      tool_execution_result: outcome.result,
      latency_ms: latencyMs,
    });

    return { toolCallId, result: formatToolResult(outcome.result) };
  }

  function processPayload(payload) {
    const message = payload?.message;
    if (!isPlainObject(message) || message.type !== 'tool-calls') {
      return { statusCode: 400, body: { error: 'Invalid request: message.type must be tool-calls.' } };
    }

    const callId = typeof message.call?.id === 'string' && message.call.id.length > 0 ? message.call.id : null;
    const toolCallList = Array.isArray(message.toolCallList) ? message.toolCallList : [];
    debugPayloadShape(message, toolCallList);
    if (callId) stores.sessions.getOrCreate(callId);
    return {
      statusCode: 200,
      body: { results: toolCallList.map((toolCall, index) => dispatch(callId, toolCall, index)) },
    };
  }

  return { processPayload };
}

module.exports = { createToolDispatcher };
