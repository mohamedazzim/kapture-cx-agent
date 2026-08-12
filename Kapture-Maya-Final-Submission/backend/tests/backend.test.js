const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { AuditLog } = require('../src/audit-log');
const { createApp } = require('../src/server');
const { DEMO_ACCOUNT, createStores } = require('../src/stores');

const TEST_BEARER_TOKEN = 'test-vapi-webhook-token';
// Development/test mock data: demo verification code is 1990. Do not hardcode it in the Vapi system prompt.

function payload(callId, toolCallList) {
  return { message: { type: 'tool-calls', call: { id: callId }, toolCallList } };
}

function tool(id, name, args) {
  return { id, name, arguments: args };
}

function functionTool(id, name, args) {
  return { id, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

function result(response, index = 0) {
  return JSON.parse(response.body.results[index].result);
}

function rawResult(response, index = 0) {
  return response.body.results[index].result;
}

function testContext() {
  const stores = createStores();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kapture-audit-'));
  const auditLog = new AuditLog(path.join(directory, 'audit.jsonl'));
  const { app } = createApp({ stores, auditLog, bearerToken: TEST_BEARER_TOKEN });
  return { app, stores, directory };
}

async function post(app, body, { authorization = `Bearer ${TEST_BEARER_TOKEN}` } = {}) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const headers = { 'content-type': 'application/json' };
    if (authorization !== null) headers.authorization = authorization;
    const response = await fetch(`http://127.0.0.1:${port}/vapi/tools`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

async function verify(app, callId, id = `verify-${callId}`) {
  return post(app, payload(callId, [tool(id, 'verify_customer', {
    account_id: DEMO_ACCOUNT.account_id,
    verification_code: DEMO_ACCOUNT.verification_code,
  })]));
}

test('TC-001 unauthenticated PTP initializes a session and is rejected', async () => {
  const { app, stores } = testContext();
  const response = await post(app, payload('call-001', [tool('ptp-1', 'log_promise_to_pay', {
    account_id: DEMO_ACCOUNT.account_id, ptp_date: '2026-08-20', amount: 8499,
  })]));
  assert.equal(response.status, 200);
  assert.match(result(response).error, /not verified/);
  assert.deepEqual(stores.sessions.get('call-001'), {
    authenticated: false, account_id: null, verification_attempts: 0, terminal: false,
  });
});

test('TC-002 unauthenticated payment link is rejected after session initialization', async () => {
  const { app, stores } = testContext();
  const response = await post(app, payload('call-002', [tool('link-1', 'send_payment_link', {
    account_id: DEMO_ACCOUNT.account_id, channel: 'SMS',
  })]));
  assert.equal(result(response).success, false);
  assert.match(result(response).error, /not verified/);
  assert.equal(stores.sessions.get('call-002').authenticated, false);
});

test('bearer authentication rejects missing and wrong tokens, and accepts the correct token', async () => {
  const { app } = testContext();
  const body = payload('call-bearer', [tool('dnc-1', 'mark_disposition', { status: 'DO_NOT_CALL' })]);
  const missing = await post(app, body, { authorization: null });
  const wrong = await post(app, body, { authorization: 'Bearer wrong-token' });
  const correct = await post(app, body);
  assert.equal(missing.status, 401);
  assert.equal(wrong.status, 401);
  assert.equal(correct.status, 200);
  assert.deepEqual(result(correct), { logged: true });
});

test('webhook processing fails closed when its bearer token is not configured', async () => {
  const stores = createStores();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kapture-audit-'));
  const { app } = createApp({ stores, auditLog: new AuditLog(path.join(directory, 'audit.jsonl')), bearerToken: '' });
  const response = await post(app, payload('call-no-config', [tool('dnc-1', 'mark_disposition', { status: 'DO_NOT_CALL' })]));
  assert.equal(response.status, 503);
});

test('TC-003 wrong verification is rejected without protected fields', async () => {
  const { app, stores } = testContext();
  const response = await post(app, payload('call-003', [tool('verify-1', 'verify_customer', {
    account_id: DEMO_ACCOUNT.account_id, verification_code: '0000',
  })]));
  const body = rawResult(response);
  assert.equal(response.status, 200);
  assert.equal(response.body.results[0].toolCallId, 'verify-1');
  assert.equal(body, 'Verification failed. verified=false.');
  assert.match(body, /verified=false/);
  assert.equal(stores.sessions.get('call-003').authenticated, false);
  for (const key of ['customer_name', 'loan_type', 'overdue_amount', 'emi_amount', 'dpd']) assert.equal(body.includes(key), false);
});

test('TC-004 correct verification authenticates and returns documented protected fields', async () => {
  const { app, stores } = testContext();
  const response = await verify(app, 'call-004');
  const body = rawResult(response);
  assert.equal(response.status, 200);
  assert.equal(response.body.results[0].toolCallId, 'verify-call-004');
  assert.equal(body, 'Verification successful. verified=true. customer_name=Rahul Sharma. loan_type=Personal Loan. overdue_amount=8499. emi_amount=8499. dpd=12.');
  for (const fragment of ['verified=true', 'customer_name=Rahul Sharma', 'loan_type=Personal Loan', 'overdue_amount=8499', 'emi_amount=8499', 'dpd=12']) {
    assert.match(body, new RegExp(fragment));
  }
  assert.deepEqual(stores.sessions.get('call-004'), {
    authenticated: true, account_id: 'ACC-88392', verification_attempts: 1, terminal: false,
  });
});

test('live Vapi flat verify_customer payload with bare demo account ID is recognized and verified', async () => {
  const { app, stores } = testContext();
  const response = await post(app, {
    message: {
      type: 'tool-calls',
      call: { id: 'call-live-flat' },
      toolCallList: [{
        id: 'tool-live-flat',
        name: 'verify_customer',
        arguments: {
          account_id: '88392',
          verification_code: '1990',
        },
      }],
    },
  });

  const body = rawResult(response);
  assert.equal(response.status, 200);
  assert.equal(response.body.results[0].toolCallId, 'tool-live-flat');
  assert.doesNotMatch(body, /unknown tool name/);
  for (const fragment of ['verified=true', 'customer_name=Rahul Sharma', 'loan_type=Personal Loan', 'overdue_amount=8499', 'emi_amount=8499', 'dpd=12']) {
    assert.match(body, new RegExp(fragment));
  }
  assert.deepEqual(stores.sessions.get('call-live-flat'), {
    authenticated: true, account_id: 'ACC-88392', verification_attempts: 1, terminal: false,
  });
});

test('function-style Vapi verify_customer payload is normalized and verified', async () => {
  const { app, stores } = testContext();
  const response = await post(app, {
    message: {
      type: 'tool-calls',
      call: { id: 'call-function-style' },
      toolCallList: [{
        id: 'tool-function-style',
        type: 'function',
        function: {
          name: 'verify_customer',
          arguments: JSON.stringify({
            account_id: '88392',
            verification_code: '1990',
          }),
        },
      }],
    },
  });

  const body = rawResult(response);
  assert.equal(response.status, 200);
  assert.equal(response.body.results[0].toolCallId, 'tool-function-style');
  assert.doesNotMatch(body, /unknown tool name/);
  assert.match(body, /verified=true/);
  assert.equal(stores.sessions.get('call-function-style').account_id, 'ACC-88392');
});

test('live Vapi function-style lowercase prefixed account ID is safely normalized and verified', async () => {
  const { app, stores } = testContext();
  const response = await post(app, {
    message: {
      type: 'tool-calls',
      call: { id: 'call-live-lowercase-prefix' },
      toolCallList: [{
        id: 'tool-live-lowercase-prefix',
        type: 'function',
        function: {
          name: 'verify_customer',
          arguments: JSON.stringify({
            account_id: 'acc-88392',
            verification_code: '1990',
          }),
        },
      }],
    },
  });

  const body = rawResult(response);
  assert.equal(response.status, 200);
  assert.equal(response.body.results[0].toolCallId, 'tool-live-lowercase-prefix');
  assert.match(body, /Verification successful/);
  assert.match(body, /verified=true/);
  assert.equal(stores.sessions.get('call-live-lowercase-prefix').account_id, 'ACC-88392');
});

test('wrong bare live account ID remains rejected', async () => {
  const { app, stores } = testContext();
  const response = await post(app, {
    message: {
      type: 'tool-calls',
      call: { id: 'call-live-wrong-account' },
      toolCallList: [{
        id: 'tool-live-wrong-account',
        type: 'function',
        function: {
          name: 'verify_customer',
          arguments: JSON.stringify({
            account_id: '88390',
            verification_code: '1990',
          }),
        },
      }],
    },
  });

  const body = rawResult(response);
  assert.equal(response.status, 200);
  assert.equal(body, 'Verification failed. verified=false.');
  assert.equal(stores.sessions.get('call-live-wrong-account').authenticated, false);
});

test('TC-005 authenticated PTP succeeds in the same call/session', async () => {
  const { app, stores } = testContext();
  await verify(app, 'call-005');
  const response = await post(app, payload('call-005', [tool('ptp-1', 'log_promise_to_pay', {
    account_id: DEMO_ACCOUNT.account_id, ptp_date: '2026-08-20', amount: 8499,
  })]));
  assert.deepEqual(result(response), { logged: true, ptp_id: 'PTP-0001' });
  assert.equal(stores.actions.promisesToPay.length, 1);
});

test('function-style Vapi PTP payload succeeds with canonicalized demo account ID', async () => {
  const { app, stores } = testContext();
  await verify(app, 'call-ptp-function-style');
  const response = await post(app, payload('call-ptp-function-style', [functionTool('ptp-function-style', 'log_promise_to_pay', {
    account_id: 'acc-88392',
    ptp_date: '2026-08-20',
    amount: 8499,
  })]));

  assert.equal(response.status, 200);
  assert.equal(response.body.results[0].toolCallId, 'ptp-function-style');
  assert.deepEqual(result(response), { logged: true, ptp_id: 'PTP-0001' });
  assert.equal(stores.actions.promisesToPay[0].account_id, 'ACC-88392');
});

test('TC-006 authenticated payment link succeeds in the same call/session', async () => {
  const { app } = testContext();
  await verify(app, 'call-006');
  const response = await post(app, payload('call-006', [tool('link-1', 'send_payment_link', {
    account_id: DEMO_ACCOUNT.account_id, channel: 'WhatsApp',
  })]));
  assert.deepEqual(result(response), { sent: true, link_id: 'LINK-0001' });
});

test('function-style Vapi payment-link payload succeeds with canonicalized demo account ID', async () => {
  const { app, stores } = testContext();
  await verify(app, 'call-link-function-style');
  const response = await post(app, payload('call-link-function-style', [functionTool('link-function-style', 'send_payment_link', {
    account_id: 'acc-88392',
    channel: 'SMS',
  })]));

  assert.equal(response.status, 200);
  assert.equal(response.body.results[0].toolCallId, 'link-function-style');
  assert.deepEqual(result(response), { sent: true, link_id: 'LINK-0001' });
  assert.equal(stores.actions.paymentLinks[0].account_id, 'ACC-88392');
});

test('TC-007 unauthenticated DNC is allowed', async () => {
  const { app, stores } = testContext();
  const response = await post(app, payload('call-007', [tool('dnc-1', 'mark_disposition', {
    status: 'DO_NOT_CALL', notes: 'Requested opt-out before verification.',
  })]));
  assert.deepEqual(result(response), { logged: true });
  assert.equal(stores.actions.dispositions[0].status, 'DO_NOT_CALL');
});

test('function-style Vapi authenticated disposition succeeds with canonicalized demo account ID', async () => {
  const { app, stores } = testContext();
  await verify(app, 'call-disposition-function-style');
  const response = await post(app, payload('call-disposition-function-style', [functionTool('disposition-function-style', 'mark_disposition', {
    account_id: 'acc-88392',
    status: 'PTP_AGREED',
    notes: 'test disposition',
  })]));

  assert.equal(response.status, 200);
  assert.equal(response.body.results[0].toolCallId, 'disposition-function-style');
  assert.deepEqual(result(response), { logged: true });
  assert.equal(stores.actions.dispositions[0].account_id, 'ACC-88392');
  assert.equal(stores.actions.dispositions[0].status, 'PTP_AGREED');
});

test('TC-008 authenticated session cannot access another account through either protected tool', async () => {
  const { app } = testContext();
  await verify(app, 'call-008');
  const response = await post(app, payload('call-008', [
    tool('ptp-other', 'log_promise_to_pay', { account_id: 'ACC-OTHER', ptp_date: '2026-08-20', amount: 100 }),
    tool('link-other', 'send_payment_link', { account_id: 'ACC-OTHER', channel: 'SMS' }),
  ]));
  assert.equal(result(response, 0).success, false);
  assert.match(result(response, 0).error, /does not match/);
  assert.equal(result(response, 1).success, false);
  assert.match(result(response, 1).error, /does not match/);
});

test('authenticated session cannot mark an authenticated-only disposition for another account', async () => {
  const { app, stores } = testContext();
  await verify(app, 'call-disposition-binding');
  const response = await post(app, payload('call-disposition-binding', [functionTool('disposition-other', 'mark_disposition', {
    account_id: 'ACC-OTHER',
    status: 'PTP_AGREED',
    notes: 'wrong account attempt',
  })]));

  assert.equal(response.status, 200);
  assert.equal(result(response).success, false);
  assert.match(result(response).error, /does not match/);
  assert.equal(stores.actions.dispositions.length, 0);
});

test('TC-009 invalid PTP amount is rejected', async () => {
  const { app } = testContext();
  await verify(app, 'call-009');
  const response = await post(app, payload('call-009', [tool('ptp-invalid', 'log_promise_to_pay', {
    account_id: DEMO_ACCOUNT.account_id, ptp_date: '2026-08-20', amount: 0,
  })]));
  assert.equal(result(response).success, false);
  assert.match(result(response).error, /positive number/);
});

test('invalid PTP date is rejected', async () => {
  const { app, stores } = testContext();
  await verify(app, 'call-invalid-ptp-date');
  const response = await post(app, payload('call-invalid-ptp-date', [functionTool('ptp-invalid-date', 'log_promise_to_pay', {
    account_id: DEMO_ACCOUNT.account_id,
    ptp_date: '2026-02-30',
    amount: 8499,
  })]));

  assert.equal(response.status, 200);
  assert.equal(result(response).success, false);
  assert.match(result(response).error, /valid YYYY-MM-DD/);
  assert.equal(stores.actions.promisesToPay.length, 0);
});

test('invalid payment-link channel is rejected', async () => {
  const { app, stores } = testContext();
  await verify(app, 'call-invalid-channel');
  const response = await post(app, payload('call-invalid-channel', [functionTool('link-invalid-channel', 'send_payment_link', {
    account_id: DEMO_ACCOUNT.account_id,
    channel: 'EMAIL',
  })]));

  assert.equal(response.status, 200);
  assert.equal(result(response).success, false);
  assert.match(result(response).error, /SMS, WhatsApp, or BOTH/);
  assert.equal(stores.actions.paymentLinks.length, 0);
});

test('authenticated-only disposition is rejected before verification', async () => {
  const { app, stores } = testContext();
  const response = await post(app, payload('call-preauth-protected-disposition', [functionTool('disposition-preauth-protected', 'mark_disposition', {
    account_id: DEMO_ACCOUNT.account_id,
    status: 'PTP_AGREED',
    notes: 'should not log',
  })]));

  assert.equal(response.status, 200);
  assert.equal(result(response).success, false);
  assert.match(result(response).error, /not verified/);
  assert.equal(stores.actions.dispositions.length, 0);
});

test('TC-010 invalid disposition is rejected', async () => {
  const { app } = testContext();
  const response = await post(app, payload('call-010', [tool('disposition-invalid', 'mark_disposition', {
    status: 'AUTH_FAILED',
  })]));
  assert.equal(result(response).success, false);
  assert.match(result(response).error, /seven configured/);
});

test('payment link duplicate tool call is not executed twice', async () => {
  const { app, stores } = testContext();
  await verify(app, 'call-link-duplicate');
  const request = payload('call-link-duplicate', [functionTool('link-duplicate', 'send_payment_link', {
    account_id: DEMO_ACCOUNT.account_id,
    channel: 'SMS',
  })]);
  const first = await post(app, request);
  const second = await post(app, request);
  assert.deepEqual(result(second), result(first));
  assert.equal(stores.actions.paymentLinks.length, 1);
});

test('disposition duplicate tool call is not executed twice', async () => {
  const { app, stores } = testContext();
  await verify(app, 'call-disposition-duplicate');
  const request = payload('call-disposition-duplicate', [functionTool('disposition-duplicate', 'mark_disposition', {
    account_id: DEMO_ACCOUNT.account_id,
    status: 'ALREADY_PAID',
    notes: 'duplicate disposition test',
  })]);
  const first = await post(app, request);
  const second = await post(app, request);
  assert.deepEqual(result(second), result(first));
  assert.equal(stores.actions.dispositions.length, 1);
});

test('TC-011 duplicate tool call is not executed twice', async () => {
  const { app, stores } = testContext();
  await verify(app, 'call-011');
  const request = payload('call-011', [tool('ptp-duplicate', 'log_promise_to_pay', {
    account_id: DEMO_ACCOUNT.account_id, ptp_date: '2026-08-20', amount: 8499,
  })]);
  const first = await post(app, request);
  const second = await post(app, request);
  assert.deepEqual(result(second), result(first));
  assert.equal(stores.actions.promisesToPay.length, 1);
});

test('idempotency is scoped to call ID plus tool-call ID', async () => {
  const { app, stores } = testContext();
  await verify(app, 'call-idempotency-a');
  await verify(app, 'call-idempotency-b');
  const duplicateId = 'same-tool-call-id';
  const args = { account_id: DEMO_ACCOUNT.account_id, ptp_date: '2026-08-20', amount: 8499 };
  await post(app, payload('call-idempotency-a', [tool(duplicateId, 'log_promise_to_pay', args)]));
  await post(app, payload('call-idempotency-b', [tool(duplicateId, 'log_promise_to_pay', args)]));
  assert.equal(stores.actions.promisesToPay.length, 2);
});

test('TC-012 missing call ID is rejected safely', async () => {
  const { app } = testContext();
  const response = await post(app, { message: { type: 'tool-calls', call: {}, toolCallList: [tool('missing-call', 'verify_customer', {})] } });
  assert.equal(response.status, 200);
  assert.equal(result(response).success, false);
  assert.match(result(response).error, /call.id is required/);
});

test('TC-013 unknown tool is rejected safely', async () => {
  const { app } = testContext();
  const response = await post(app, payload('call-013', [tool('unknown-1', 'not_a_real_tool', {})]));
  assert.equal(result(response).success, false);
  assert.match(result(response).error, /unknown tool/);
});

test('TC-014 multiple tool calls return one matching result per toolCallId', async () => {
  const { app } = testContext();
  const response = await post(app, payload('call-014', [
    tool('verify-1', 'verify_customer', { account_id: DEMO_ACCOUNT.account_id, verification_code: DEMO_ACCOUNT.verification_code }),
    tool('link-1', 'send_payment_link', { account_id: DEMO_ACCOUNT.account_id, channel: 'BOTH' }),
  ]));
  assert.equal(response.status, 200);
  assert.equal(response.body.results.length, 2);
  assert.deepEqual(response.body.results.map((entry) => entry.toolCallId), ['verify-1', 'link-1']);
  assert.equal(typeof response.body.results[0].result, 'string');
  assert.equal(typeof response.body.results[1].result, 'string');
  assert.match(rawResult(response, 0), /verified=true/);
  assert.equal(result(response, 1).sent, true);
});

test('TC-015 verification attempt limit keeps the session unauthenticated after three failures', async () => {
  const { app, stores } = testContext();
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const response = await post(app, payload('call-015', [tool(`verify-fail-${attempt}`, 'verify_customer', {
      account_id: DEMO_ACCOUNT.account_id, verification_code: 'wrong',
    })]));
    assert.equal(rawResult(response), 'Verification failed. verified=false.');
  }
  const fourth = await verify(app, 'call-015', 'verify-correct-after-limit');
  assert.equal(rawResult(fourth), 'Verification failed. verified=false.');
  assert.deepEqual(stores.sessions.get('call-015'), {
    authenticated: false, account_id: null, verification_attempts: 3, terminal: false,
  });
});

test('PTP accepts the deterministic current/future date and rejects a historical date', async () => {
  const { app, stores } = testContext();
  await verify(app, 'call-ptp-date-hardening');
  const valid = await post(app, payload('call-ptp-date-hardening', [tool('ptp-valid-date', 'log_promise_to_pay', {
    account_id: '88392', ptp_date: '2026-08-14', amount: 8499,
  })]));
  assert.deepEqual(result(valid), { logged: true, ptp_id: 'PTP-0001' });
  const past = await post(app, payload('call-ptp-date-past', [tool('ptp-past-date', 'log_promise_to_pay', {
    account_id: '88392', ptp_date: '2024-08-14', amount: 8499,
  })]));
  assert.equal(result(past).success, false);
  assert.equal(result(past).error, 'PTP date cannot be in the past.');
  assert.equal(stores.actions.promisesToPay.length, 1);
});

test('PTP rejects malformed dates and invalid amounts without correction', async () => {
  const { app, stores } = testContext();
  await verify(app, 'call-ptp-validation');
  const cases = [
    ['bad-date', { ptp_date: '2026-02-30', amount: 8499 }, /valid YYYY-MM-DD/],
    ['zero', { ptp_date: '2026-08-14', amount: 0 }, /positive number/],
    ['negative', { ptp_date: '2026-08-14', amount: -100 }, /positive number/],
    ['text', { ptp_date: '2026-08-14', amount: '8499' }, /positive number/],
  ];
  for (const [id, values, expected] of cases) {
    const response = await post(app, payload('call-ptp-validation', [tool(`ptp-${id}`, 'log_promise_to_pay', {
      account_id: 'ACC-88392', ...values,
    })]));
    assert.equal(response.status, 200);
    assert.equal(result(response).success, false);
    assert.match(result(response).error, expected);
  }
  assert.equal(stores.actions.promisesToPay.length, 0);
});

test('successful terminal disposition closes the session and blocks new business actions', async () => {
  const { app, stores } = testContext();
  const dncRequest = payload('call-terminal-dnc', [tool('dnc-terminal', 'mark_disposition', { status: 'DO_NOT_CALL' })]);
  const first = await post(app, dncRequest);
  assert.deepEqual(result(first), { logged: true });
  assert.equal(stores.sessions.get('call-terminal-dnc').terminal, true);

  const link = await post(app, payload('call-terminal-dnc', [tool('link-after-dnc', 'send_payment_link', {
    account_id: 'ACC-88392', channel: 'SMS',
  })]));
  const ptp = await post(app, payload('call-terminal-dnc', [tool('ptp-after-dnc', 'log_promise_to_pay', {
    account_id: 'ACC-88392', ptp_date: '2026-08-14', amount: 8499,
  })]));
  assert.deepEqual(result(link), { success: false, error: 'Call session is already closed.' });
  assert.deepEqual(result(ptp), { success: false, error: 'Call session is already closed.' });
  assert.equal(stores.actions.paymentLinks.length, 0);
  assert.equal(stores.actions.promisesToPay.length, 0);
});

test('PTP_AGREED terminal disposition blocks a new payment link and replays idempotently', async () => {
  const { app, stores } = testContext();
  await verify(app, 'call-terminal-ptp');
  const disposition = payload('call-terminal-ptp', [functionTool('terminal-disposition', 'mark_disposition', {
    account_id: 'acc-88392', status: 'PTP_AGREED', notes: 'terminal test',
  })]);
  const first = await post(app, disposition);
  const replay = await post(app, disposition);
  assert.deepEqual(result(first), { logged: true });
  assert.deepEqual(result(replay), result(first));
  assert.equal(stores.actions.dispositions.length, 1);
  const link = await post(app, payload('call-terminal-ptp', [tool('new-link-after-terminal', 'send_payment_link', {
    account_id: 'ACC-88392', channel: 'SMS',
  })]));
  assert.deepEqual(result(link), { success: false, error: 'Call session is already closed.' });
  assert.equal(stores.actions.paymentLinks.length, 0);
});

test('audit log redacts verification codes and records latency', async () => {
  const { app, directory } = testContext();
  await verify(app, 'call-audit');
  const entries = fs.readFileSync(path.join(directory, 'audit.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].arguments.verification_code, '[REDACTED]');
  assert.equal(entries[0].verification_result, true);
  assert.equal(typeof entries[0].latency_ms, 'number');
});
