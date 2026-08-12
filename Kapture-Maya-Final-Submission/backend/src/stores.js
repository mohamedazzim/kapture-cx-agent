const DEMO_ACCOUNT = Object.freeze({
  account_id: 'ACC-88392',
  // Deterministic mock value representing a birth year; never include this in prompts or logs.
  verification_code: '1990',
  customer_name: 'Rahul Sharma',
  loan_type: 'Personal Loan',
  overdue_amount: 8499,
  emi_amount: 8499,
  dpd: 12,
});

const DEMO_CURRENT_DATE = '2026-08-12';

class SessionStore {
  constructor() {
    this.sessions = new Map();
  }

  get(callId) {
    return this.sessions.get(callId) || null;
  }

  getOrCreate(callId) {
    const existing = this.get(callId);
    if (existing) return existing;

    const session = {
      authenticated: false,
      account_id: null,
      verification_attempts: 0,
      terminal: false,
    };
    this.sessions.set(callId, session);
    return session;
  }
}

class ExecutionStore {
  constructor() {
    this.completed = new Map();
  }

  get(callId, toolCallId) {
    return this.completed.get(`${callId}:${toolCallId}`) || null;
  }

  set(callId, toolCallId, result) {
    this.completed.set(`${callId}:${toolCallId}`, result);
  }
}

class ActionStore {
  constructor() {
    this.promisesToPay = [];
    this.paymentLinks = [];
    this.dispositions = [];
    this.nextPtpId = 1;
    this.nextLinkId = 1;
  }

  addPromiseToPay(entry) {
    const ptpId = `PTP-${String(this.nextPtpId++).padStart(4, '0')}`;
    this.promisesToPay.push({ ...entry, ptp_id: ptpId });
    return ptpId;
  }

  addPaymentLink(entry) {
    const linkId = `LINK-${String(this.nextLinkId++).padStart(4, '0')}`;
    this.paymentLinks.push({ ...entry, link_id: linkId });
    return linkId;
  }

  addDisposition(entry) {
    this.dispositions.push({ ...entry });
  }
}

function createStores() {
  return {
    accounts: new Map([[DEMO_ACCOUNT.account_id, DEMO_ACCOUNT]]),
    sessions: new SessionStore(),
    executions: new ExecutionStore(),
    actions: new ActionStore(),
  };
}

module.exports = { DEMO_ACCOUNT, DEMO_CURRENT_DATE, createStores };
