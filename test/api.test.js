'use strict';
// The real handler and the real @zcatalyst packages, against a fake Catalyst API.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const path = require('node:path');
const { createFakeCatalyst, CATALYST_HEADERS } = require('../dev/fake-catalyst');
const { TABLES } = require('../dev/fixtures');
const { createHandler } = require('../functions/contracts_api/lib/app');
const { readSettings } = require('../functions/contracts_api/lib/settings');

const FUNCTION = path.join(__dirname, '../functions/contracts_api');
const STORE = require.resolve('../functions/contracts_api/lib/store');
const ADMIN = 'test-admin-key';
const SETTINGS = { name: 'Test team', zone: 'Asia/Kolkata', kinds: ['Contract', 'Licence'], remindDays: [90, 60, 30, 7] };
const uuid = () => crypto.randomUUID();
const at = (text) => { clock = Date.parse(text); };
const logged = [];
let clock;
let adminKeyHash;
let settings;
let options;
let tables;
let fake;
let server;
let base;
let keys;

before(async () => {
  tables = structuredClone(TABLES);
  fake = createFakeCatalyst({ tables });
  await fake.start();
  server = http.createServer((req, res) => {
    Object.assign(req.headers, CATALYST_HEADERS);
    // Loaded for each request: tests can throw away what it remembers.
    createHandler({ getStore: require(STORE).getStore, settings: readSettings(settings), adminKeyHash, now: () => clock, log: { error: (line) => logged.push(line) }, ...options })(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await fake.stop();
});
beforeEach(async () => {
  adminKeyHash = crypto.createHash('sha256').update(ADMIN).digest('hex');
  settings = structuredClone(SETTINGS);
  options = {};
  fake.intercept = async () => undefined;
  for (const name of Object.keys(fake.rows)) fake.rows[name] = [];
  keys = {};
  at('2027-08-15T12:00:00Z');
  for (const [id, role] of [['emma', 'member'], ['tom', 'member'], ['mia', 'keeper'], ['cron', 'robot']]) keys[id] = (await ok(admin('people', { id, name: `${id} O'Neil`, role }))).key;
  logged.length = 0;
});

async function call(method, route, body, headers = {}) {
  const response = await fetch(base + route, {
    method, headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
    body: typeof body === 'string' ? body : body && JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text.startsWith('{') ? JSON.parse(text) : text };
}
async function ok(promise) {
  const answer = await promise;
  assert.ok(answer.status < 300, `${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body;
}
const admin = (route, body) => call(body ? 'POST' : 'GET', `/api/admin/${route}`, body, { 'x-admin-key': ADMIN });
const as = (id, route, body) => call(body ? 'POST' : 'GET', `/api/${route}`, body, { 'x-access-key': keys[id] });
const LEASE = { id: 'office-lease', name: 'Office', partner: 'Example Property Ltd', kind: 'Contract', end: '2027-12-31', notice: 3, unit: 'months', renewsMonths: 12 };
const add = (more = {}, who = 'mia') => as(who, 'contracts', { key: uuid(), ...LEASE, ...more });
const decide = (who, decision, more = {}, id = LEASE.id) => as(who, `contracts/${id}/decide`, { key: uuid(), decision, end: LEASE.end, ...more });
const together = (count, action) => Promise.all(Array.from({ length: count }, (_, i) => action(i)));
const statuses = (answers) => answers.map((a) => a.status).sort();
// Lets inserts into a table wait until `count` of them have arrived.
function holdInserts(table, count) {
  let waiting = 0;
  let open;
  const gate = new Promise((resolve) => { open = resolve; });
  fake.intercept = async ({ method, path: p }) => {
    if (method !== 'POST' || p !== `/table/${table}/row`) return;
    if (++waiting === count) open();
    await gate;
  };
}

test('adding, reading, editing', async () => {
  const lease = await ok(add());
  assert.deepEqual([lease.state, lease.lastDay, lease.daysLeft, lease.renewsTo], ['open', '2027-09-30', 46, '2028-12-31']);
  assert.equal((await add()).body.error, 'id_used');
  const edit = (more) => as('mia', 'contracts/office-lease/edit', { key: uuid(), ...LEASE, details: lease.details, ...more });
  assert.equal((await ok(edit({ notice: 1 }))).lastDay, '2027-11-30');
  assert.equal((await edit({ notice: 2 })).body.error, 'changed_elsewhere');
  const { contracts } = await ok(as('emma', 'contracts'));
  assert.equal(contracts.length, 1);
  assert.deepEqual((await ok(as('emma', 'contracts/office-lease'))).history.map((h) => [h.no, h.kind, h.by, h.notice]), [[1, 'added', "mia O'Neil", 3], [2, 'edited', "mia O'Neil", 1]]);
  assert.equal((await as('emma', 'contracts/nothing-here')).status, 404);
});

test('bad input is refused', async () => {
  for (const wrong of [{ id: 'Office' }, { id: "x' OR" }, { name: '' }, { partner: '\u200b' }, { name: 'x'.repeat(101) }, { kind: 'Other' }, { end: '2027-02-29' }, { end: '31.12.2027' }, { notice: -1 }, { notice: '3' }, { notice: 61 }, { unit: 'years' }, { renewsMonths: 1.5 }, { key: 'x' }, { note: 'x'.repeat(501) }]) {
    assert.equal((await add(wrong)).status, 400, JSON.stringify(wrong));
  }
  assert.equal((await call('POST', '/api/contracts', '{', { 'x-access-key': keys.mia })).status, 400);
  assert.equal(fake.rows.ContractEvents.length, 0);
});

test('who may do what', async () => {
  await ok(add());
  assert.equal((await add({ id: 'other' }, 'emma')).status, 403);
  for (const action of ['edit', 'withdraw', 'close', 'reopen']) assert.equal((await as('emma', `contracts/office-lease/${action}`, { key: uuid(), ...LEASE })).status, 403, action);
  for (const route of ['csv/contracts', 'csv/history']) assert.equal((await as('emma', route)).status, 403);
  assert.equal((await as('emma', 'import', { csv: '' })).status, 403);
  // The key for the cron can run the check and see nothing.
  await ok(as('cron', 'check', {}));
  for (const route of ['me', 'contracts', 'contracts/office-lease', 'csv/contracts']) assert.equal((await as('cron', route)).status, 403, route);
  assert.equal((await decide('cron', 'renew')).status, 403);
  for (const key of ['', 'contract_x', keys.emma.toUpperCase()]) assert.equal((await call('GET', '/api/contracts', undefined, { 'x-access-key': key })).status, 401);
  assert.equal((await call('POST', '/api/check', {})).status, 401);
  assert.equal((await call('GET', '/api/admin/people', undefined, { 'x-admin-key': 'no' })).status, 401);
  await ok(admin('people/emma', { active: false }));
  assert.equal((await as('emma', 'contracts')).status, 401);
  assert.ok(!JSON.stringify(fake.rows).includes(keys.mia));
});

test('20 people decide at once: one decision counts, and the others learn it', async () => {
  for (let round = 0; round < 3; round++) {
    const id = `lease-${round}`;
    await ok(add({ id }));
    holdInserts('ContractEvents', 20);
    const answers = await together(20, (i) => decide(['emma', 'tom', 'mia'][i % 3], ['renew', 'cancel', 'renegotiate'][i % 3], {}, id));
    assert.deepEqual(statuses(answers), [200, ...Array(19).fill(409)]);
    assert.ok(answers.filter((a) => a.status === 409).every((a) => a.body.error === 'already_decided'));
    const { history, decision } = await ok(as('mia', `contracts/${id}`));
    assert.deepEqual(history.map((h) => h.kind), ['added', 'decided']);
    assert.equal(decision, answers.find((a) => a.status === 200).body.decision);
    fake.intercept = async () => undefined;
  }
});

test('an edit of the dates and a decision at once: the decision never lands on other dates', async () => {
  for (let round = 0; round < 6; round++) {
    const id = `lease-${round}`;
    const { details } = await ok(add({ id }));
    holdInserts('ContractEvents', 2);
    const [edited, decided] = await Promise.all([as('mia', `contracts/${id}/edit`, { key: uuid(), ...LEASE, details, end: '2028-06-30' }), decide('emma', 'cancel', {}, id)]);
    fake.intercept = async () => undefined;
    const now = await ok(as('mia', `contracts/${id}`));
    assert.equal(edited.status, 200);
    assert.deepEqual([now.state, now.end], ['open', '2028-06-30']); // new dates ask again
    if (decided.status !== 200) assert.equal(decided.body.error, 'other_term');
  }
});

test('the last day: open until midnight of the business, then the next term', async () => {
  await ok(add());
  at('2027-09-30T18:29:59Z'); // 23:59:59 in India
  assert.equal((await ok(as('emma', 'contracts/office-lease'))).daysLeft, 0);
  at('2027-09-30T18:30:00Z');
  assert.equal((await decide('emma', 'cancel')).body.error, 'other_term');
  const next = await ok(as('emma', 'contracts/office-lease'));
  assert.deepEqual([next.end, next.boundUntil, next.boundBy], ['2028-12-31', '2027-12-31', 'missed']);
  assert.equal((await ok(decide('emma', 'cancel', { end: '2028-12-31' }))).state, 'cancelled');
});

test('renew, term after term, and with a new end date', async () => {
  await ok(add());
  assert.equal((await decide('emma', 'renew', { newEnd: '2029-01-01' })).status, 400);
  assert.equal((await ok(decide('emma', 'renew'))).end, '2028-12-31');
  assert.equal((await decide('tom', 'cancel')).body.error, 'already_decided');
  assert.equal((await ok(decide('tom', 'cancel', { end: '2028-12-31' }))).end, '2028-12-31');
  assert.equal((await decide('tom', 'renew', { end: '2029-12-31' })).body.error, 'not_open');

  const fixed = await ok(add({ id: 'cert', renewsMonths: 0 }));
  assert.equal((await decide('emma', 'renew', {}, 'cert')).status, 400);
  assert.equal((await decide('emma', 'renew', { newEnd: '2027-12-31' }, 'cert')).status, 400);
  const renewed = await ok(decide('emma', 'renew', { newEnd: '2028-11-30' }, 'cert'));
  assert.deepEqual([renewed.state, renewed.end, renewed.lastDay], ['open', '2028-11-30', '2028-08-30']);
  assert.equal((await as('mia', 'contracts/cert/edit', { key: uuid(), ...LEASE, renewsMonths: 0, details: fixed.details })).body.error, 'changed_elsewhere');
});

test('a decision can be taken back, and the history keeps both', async () => {
  await ok(add({ renewsMonths: 0 }));
  const { decisionNo } = await ok(decide('emma', 'renew', { newEnd: '2028-12-31', note: 'Good price' }));
  const withdraw = (no, note = 'Wrong contract') => as('mia', 'contracts/office-lease/withdraw', { key: uuid(), decisionNo: no, note });
  assert.equal((await withdraw(decisionNo + 1)).body.error, 'other_decision');
  assert.equal((await withdraw(decisionNo, '')).status, 400);
  const back = await ok(withdraw(decisionNo));
  assert.deepEqual([back.state, back.end, back.decision], ['open', '2027-12-31', undefined]);
  assert.equal((await withdraw(decisionNo)).body.error, 'other_decision');
  await ok(decide('tom', 'cancel'));
  const { history } = await ok(as('emma', 'contracts/office-lease'));
  assert.deepEqual(history.map((h) => [h.kind, h.decision, h.note]), [['added', undefined, ''], ['decided', 'renew', 'Good price'], ['withdrawn', undefined, 'Wrong contract'], ['decided', 'cancel', '']]);
});

test('a name change keeps the decision, closing and opening again too', async () => {
  const { details } = await ok(add());
  await ok(decide('emma', 'cancel'));
  assert.equal((await ok(as('mia', 'contracts/office-lease/edit', { key: uuid(), ...LEASE, name: 'Office 2', details }))).state, 'cancelled');
  assert.equal((await ok(as('mia', 'contracts/office-lease/close', { key: uuid() }))).state, 'closed');
  assert.equal((await as('mia', 'contracts/office-lease/close', { key: uuid() })).status, 409);
  assert.equal((await ok(as('mia', 'contracts/office-lease/reopen', { key: uuid() }))).state, 'cancelled');
});

test('the check: each reminder once, also with overlapping runs', async () => {
  for (let i = 0; i < 6; i++) await ok(add({ id: `lease-${i}` }));
  await ok(add({ id: 'later', end: '2028-12-31' }));
  holdInserts('ContractReminders', 4);
  const answers = await together(8, () => as('cron', 'check', {}));
  assert.deepEqual(statuses(answers), Array(8).fill(200));
  assert.equal(answers.reduce((sum, a) => sum + a.body.added, 0), 6);
  assert.deepEqual(fake.rows.ContractReminders.map((r) => r.reminder_key).sort(), Array.from({ length: 6 }, (_, i) => `lease-${i}.2027-09-30.60`));
  fake.intercept = async () => undefined;
  assert.equal((await ok(as('emma', 'check', {}))).added, 0);
});

test('the check: missed days, a decision, and new dates', async () => {
  const { details } = await ok(add());
  const steps = () => fake.rows.ContractReminders.map((r) => `${r.last_day_no}:${r.step_days}`);
  await ok(as('cron', 'check', {}));
  at('2027-09-25T12:00:00Z'); // no run for six weeks: the step at 30 days is skipped
  await ok(as('cron', 'check', {}));
  assert.deepEqual(steps(), ['20270930:60', '20270930:7']);
  assert.equal((await ok(as('emma', 'contracts'))).reminders.length, 2);
  await ok(decide('emma', 'renegotiate'));
  assert.equal((await ok(as('emma', 'contracts'))).reminders.length, 0);
  at('2027-08-31T12:00:00Z'); // the step at 30 days, but it is decided
  assert.equal((await ok(as('cron', 'check', {}))).added, 0);
  at('2027-09-25T12:00:00Z');
  await ok(as('mia', 'contracts/office-lease/edit', { key: uuid(), ...LEASE, end: '2028-01-31', details }));
  await ok(as('cron', 'check', {}));
  assert.deepEqual(steps(), ['20270930:60', '20270930:7', '20271031:60']);
  assert.deepEqual((await ok(as('emma', 'contracts'))).reminders.map((m) => m.lastDay), ['2027-10-31']); // the old ones are gone
});

test('lost answers do nothing twice', async () => {
  const drops = {};
  fake.intercept = async ({ method, path: p }) => (method === 'POST' && p.endsWith('/row') && !drops[p] ? ((drops[p] = true), 'drop') : undefined);
  await ok(add());
  assert.equal((await ok(as('cron', 'check', {}))).added, 0); // counted as someone else's, but it is there
  assert.deepEqual([fake.rows.ContractEvents.length, fake.rows.ContractReminders.length], [1, 1]);
  const body = { key: uuid(), decision: 'cancel', end: LEASE.end };
  const answers = await together(3, () => as('emma', 'contracts/office-lease/decide', body));
  assert.deepEqual(statuses(answers), [200, 200, 200]);
  assert.equal(fake.rows.ContractEvents.length, 2);
  assert.equal((await as('emma', 'contracts/office-lease/decide', { ...body, decision: 'renew' })).body.error, 'key_used');
});

const HEAD = 'id,name,partner,kind,end,notice,unit,renews_months,note';
test('import: good lines are added once, bad ones are named', async () => {
  const csv = [HEAD, 'a1,Phones,Example Telecom,Contract,2027-10-31,1,months,12,', 'a2,"Tool, 5 seats",Sample Inc,Licence,2027-10-31,30,days,0,"two', 'lines"', 'a3,X,Y,Contract,31/12/2027,1,months,12,',
    'a4,X,Y,Contract,2027-12-31,one,months,12,', 'a1,Again,Y,Contract,2027-12-31,1,months,12,', 'a5,X,Y', '', 'A6,X,Y,Contract,2027-12-31,1,months,12,'].join('\r\n');
  const first = await ok(as('mia', 'import', { csv }));
  assert.deepEqual([first.added, first.existing, first.problems.map((p) => p.line)], [['a1', 'a2'], [], [5, 6, 7, 8, 10]]);
  assert.match(first.problems[0].message, /^end must be a date/);
  assert.equal((await ok(as('emma', 'contracts/a2'))).history[0].note, 'two\nlines');
  const second = await ok(as('mia', 'import', { csv }));
  assert.deepEqual([second.added, second.existing], [[], ['a1', 'a2']]);
  assert.equal(fake.rows.ContractEvents.length, 2);
  for (const wrong of ['', 'id,name', `${HEAD}\n"a,b`, `${HEAD},id`, `${HEAD}\n${'x\n'.repeat(201)}`]) assert.equal((await as('mia', 'import', { csv: wrong })).status, 400);
});

test('import: two at once, and a busy database', async () => {
  const csv = [HEAD, ...Array.from({ length: 20 }, (_, i) => `b${i};X;Y;Contract;2027-12-31;1;months;12;`)].join('\n').replaceAll(',', ';');
  holdInserts('ContractEvents', 10);
  const answers = await Promise.all([ok(as('mia', 'import', { csv })), ok(as('mia', 'import', { csv }))]);
  assert.equal(answers[0].added.length + answers[1].added.length, 20);
  assert.equal(fake.rows.ContractEvents.length, 20);
  let count = 0;
  fake.intercept = async ({ method, path: p }) => (method === 'POST' && p.endsWith('/row') && ++count > 4 ? { status: 429, code: 'TOO_MANY_REQUESTS' } : undefined);
  const busy = await ok(as('mia', 'import', { csv: csv.replace(/^b/gm, 'c') }));
  assert.ok(busy.problems.length > 0 && busy.added.length + busy.problems.length === 20);
  fake.intercept = async () => undefined;
  const again = await ok(as('mia', 'import', { csv: csv.replace(/^b/gm, 'c') }));
  assert.equal(again.added.length + busy.added.length, 20);
});

test('a database that is busy for a moment stops neither the import nor the check', async () => {
  // Refuses every third insert.
  let count = 0;
  fake.intercept = async ({ method, path: p }) => (method === 'POST' && p.endsWith('/row') && ++count % 3 === 0 ? { status: 429, code: 'TOO_MANY_REQUESTS' } : undefined);
  const csv = [HEAD, ...Array.from({ length: 20 }, (_, i) => `d${i},X,Y,Contract,2027-12-31,3,months,12,`)].join('\n');
  const answer = await ok(as('mia', 'import', { csv }));
  assert.deepEqual([answer.added.length, answer.problems], [20, []]);
  assert.equal((await ok(as('cron', 'check', {}))).added, 20);
  assert.equal(fake.rows.ContractReminders.length, 20);
});

test('export: safe in a spreadsheet, and the import reads it', async () => {
  await ok(add({ name: '=HYPERLINK("x")', partner: '@SUM(1)', note: '-1;=2' }));
  await ok(decide('emma', 'cancel', { note: '+1' }));
  const contracts = await ok(as('mia', 'csv/contracts'));
  assert.ok(contracts.includes(`"'=HYPERLINK(""x"")","'@SUM(1)"`));
  assert.match(contracts, /"cancelled","2027-12-31","","cancel"/);
  const history = await ok(as('mia', 'csv/history'));
  assert.ok(history.includes(`"'-1;'=2"`) && history.includes(`"'+1"`));
  assert.equal(history.trim().split('\r\n').length, 3);
  assert.deepEqual((await ok(as('mia', 'import', { csv: contracts }))).existing, ['office-lease']);
});

test('more than 300 contracts', async () => {
  for (let from = 0; from < 700; from += 175) {
    await ok(as('mia', 'import', { csv: [HEAD, ...Array.from({ length: 175 }, (_, i) => `n-${from + i},X,Y,Contract,2027-12-31,3,months,12,`)].join('\n') }));
  }
  assert.equal((await ok(as('emma', 'contracts'))).contracts.length, 700);
  assert.equal((await ok(as('cron', 'check', {}))).added, 700);
  assert.equal((await ok(as('cron', 'check', {}))).added, 0);
});

test('a forgotten Is Unique stops every write', async () => {
  for (const [table, column, send] of [['ContractEvents', 'event_key', () => add()], ['ContractReminders', 'reminder_key', () => as('cron', 'check', {})]]) {
    delete require.cache[STORE];
    tables[table][column].unique = false;
    assert.equal((await send()).status, 500);
    tables[table][column].unique = true;
  }
  assert.equal(fake.rows.ContractEvents.length, 0);
});

test('a busy database gives 503, and nothing private is logged', async () => {
  fake.intercept = async ({ path: p }) => (p === '/query' ? { status: 429, code: 'TOO_MANY_REQUESTS' } : undefined);
  const answer = await as('emma', 'contracts');
  assert.deepEqual([answer.status, answer.headers.get('retry-after')], [503, '2']);
  assert.ok(logged.length && !logged.join().includes('contract_'));
});

test('the page runs only its own script', async () => {
  const page = await call('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'; script-src 'sha256-/);
  assert.ok(!/innerHTML|insertAdjacentHTML/.test(page.body));
  assert.equal((await call('GET', '/api/nothing', undefined, { 'x-access-key': keys.emma })).status, 404);
});
