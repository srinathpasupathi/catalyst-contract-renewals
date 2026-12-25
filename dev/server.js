'use strict';
// npm run dev: the function on this computer with a fake Catalyst behind it.
// Data is in memory, so it only listens on 127.0.0.1 and must never be deployed.
const http = require('node:http');
const crypto = require('node:crypto');
const { createFakeCatalyst, CATALYST_HEADERS } = require('./fake-catalyst');
const { TABLES } = require('./fixtures');

const PORT = Number(process.env.PORT || 3000);
const BASE = '/server/contracts_api';
const day = (count) => new Date(Date.now() + count * 86400000).toISOString().slice(0, 10);
const CONTRACTS = [
  ['office-lease', 'Office, second floor', 'Example Property Ltd', 'Contract', day(100), 3, 'months', 12], ['design-tool', 'Design tool, 12 seats', 'Sample Software Inc', 'Licence', day(75), 30, 'days', 12],
  ['liability', 'Liability insurance', 'Placeholder Insurance', 'Insurance', day(170), 3, 'months', 12], ['web-cert', 'Certificate for the shop', 'Example Trust Services', 'Certificate', day(20), 2, 'weeks', 0],
  ['cleaning', 'Office cleaning', 'Demo Cleaning Co', 'Contract', day(15), 2, 'months', 1], ['fire-check', 'Fire extinguisher check', 'Sample Safety GmbH', 'Certificate', day(5), 14, 'days', 0],
];

async function main() {
  const fake = createFakeCatalyst({ tables: TABLES });
  await fake.start();
  const adminKey = crypto.randomBytes(32).toString('base64url');
  process.env.ADMIN_KEY_HASH = crypto.createHash('sha256').update(adminKey).digest('hex');
  const api = require('../functions/contracts_api');

  const server = http.createServer((req, res) => {
    if (!req.url.startsWith(BASE)) return res.writeHead(302, { Location: `${BASE}/` }).end();
    req.url = req.url.slice(BASE.length).replace(/^(?!\/)/, '/');
    Object.assign(req.headers, CATALYST_HEADERS);
    return api(req, res);
  });
  await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}${BASE}`;
  const post = async (path, headers, body) => (await fetch(`${url}/api/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  })).json();
  console.log(`${url}/\nAdmin key: ${adminKey}`);
  const keys = {};
  for (const [id, name, role] of [['emma', 'Emma Example', 'member'], ['mia', 'Mia Example', 'keeper']]) {
    keys[id] = (await post('admin/people', { 'x-admin-key': adminKey }, { id, name, role })).key;
    console.log(`${name} (${role}): ${keys[id]}`);
  }
  for (const [id, name, partner, kind, end, notice, unit, renewsMonths] of CONTRACTS) {
    await post('contracts', { 'x-access-key': keys.mia }, { key: crypto.randomUUID(), id, name, partner, kind, end, notice, unit, renewsMonths });
  }
}

main();
