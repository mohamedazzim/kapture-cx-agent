const fs = require('node:fs');
const path = require('node:path');

function redactArguments(argumentsValue) {
  if (!argumentsValue || typeof argumentsValue !== 'object' || Array.isArray(argumentsValue)) {
    return argumentsValue;
  }

  const safeArguments = { ...argumentsValue };
  if (Object.hasOwn(safeArguments, 'verification_code')) {
    safeArguments.verification_code = '[REDACTED]';
  }
  return safeArguments;
}

class AuditLog {
  constructor(filePath = process.env.AUDIT_LOG_PATH || path.join(process.cwd(), 'logs', 'audit-log.jsonl')) {
    this.filePath = filePath;
  }

  append(entry) {
    const record = {
      timestamp: new Date().toISOString(),
      call_id: entry.call_id ?? null,
      tool_name: entry.tool_name ?? null,
      arguments: redactArguments(entry.arguments),
      verification_attempt: entry.verification_attempt ?? null,
      verification_result: entry.verification_result ?? null,
      authorization_result: entry.authorization_result ?? null,
      final_disposition: entry.final_disposition ?? null,
      tool_execution_result: entry.tool_execution_result ?? null,
      latency_ms: entry.latency_ms ?? null,
      idempotent_replay: entry.idempotent_replay === true,
      block_reason: entry.block_reason ?? null,
    };

    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.appendFileSync(this.filePath, `${JSON.stringify(record)}\n`, 'utf8');
    } catch (error) {
      // Audit logging must not make a malformed or transient filesystem condition crash the webhook.
      console.error('Audit log write failed:', error.message);
    }
  }
}

module.exports = { AuditLog, redactArguments };
