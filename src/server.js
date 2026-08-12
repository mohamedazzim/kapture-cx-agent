const express = require('express');
const crypto = require('node:crypto');
const { AuditLog } = require('./audit-log');
const { createStores } = require('./stores');
const { createToolDispatcher } = require('./tool-dispatcher');

function hasValidBearerToken(authorizationHeader, configuredToken) {
  if (typeof authorizationHeader !== 'string' || typeof configuredToken !== 'string' || configuredToken.length === 0) {
    return false;
  }

  const provided = Buffer.from(authorizationHeader, 'utf8');
  const expected = Buffer.from(`Bearer ${configuredToken}`, 'utf8');
  return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
}

function createApp({
  stores = createStores(),
  auditLog = new AuditLog(),
  bearerToken = process.env.VAPI_WEBHOOK_BEARER_TOKEN,
} = {}) {
  const app = express();
  const dispatcher = createToolDispatcher({ stores, auditLog });

  app.use(express.json({ limit: '100kb' }));

  app.post('/vapi/tools', (req, res) => {
    if (typeof bearerToken !== 'string' || bearerToken.length === 0) {
      return res.status(503).json({ error: 'Webhook bearer token is not configured.' });
    }
    if (!hasValidBearerToken(req.get('authorization'), bearerToken)) {
      return res.status(401).json({ error: 'Unauthorized webhook request.' });
    }

    const processed = dispatcher.processPayload(req.body);
    return res.status(processed.statusCode).json(processed.body);
  });

  app.use((error, _req, res, _next) => {
    if (error instanceof SyntaxError && Object.hasOwn(error, 'body')) {
      return res.status(400).json({ error: 'Invalid JSON request body.' });
    }
    console.error('Unhandled request error:', error.message);
    return res.status(500).json({ error: 'Internal server error.' });
  });

  return { app, stores };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const { app } = createApp();
  app.listen(port, () => {
    console.log(`Kapture Vapi tool webhook listening on http://localhost:${port}/vapi/tools`);
  });
}

module.exports = { createApp, hasValidBearerToken };
