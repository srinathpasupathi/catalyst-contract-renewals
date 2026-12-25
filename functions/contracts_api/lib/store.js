'use strict';
// The only file that talks to Catalyst.
const { setTimeout: sleep } = require('node:timers/promises');
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');

const PEOPLE = 'ContractPeople';
const EVENTS = 'ContractEvents';
const REMINDERS = 'ContractReminders';
const PAGE = 300; // the most rows ZCQL returns by default
const OVERLAP = 50;
const MAX_PAGES = 50;
const ATTEMPTS = 4;
// The columns that must have "Is Unique" ticked. Without the one in ContractEvents,
// two people could decide differently about the same contract.
const UNIQUE_COLUMNS = [[PEOPLE, 'person_id'], [PEOPLE, 'key_hash'], [EVENTS, 'event_key'], [REMINDERS, 'reminder_key']];
let uniqueColumnsChecked = false;

async function getStore(req) {
  // Admin scope, because callers have an access key and no Catalyst account. That
  // makes this function the only guard: call it with a person from identify(), or
  // after assertAdmin().
  const app = await zcAuth.init(req, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const datastore = new Datastore(app);

  // Repeats a call that Data Store refused with 429. Only for SELECTs, and for inserts
  // into a table with a unique column, where a second try cannot add a second row.
  async function patiently(call) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await call();
      } catch (err) {
        if (err?.statusCode !== 429 || attempt === ATTEMPTS) throw err;
        await sleep(attempt * 100 + Math.random() * 100);
      }
    }
  }
  const query = async (table, zcql) => ((await patiently(() => datastore.executeZCQLQuery(zcql))) || []).map((row) => row[table]);

  // LIMIT counts from 1: "LIMIT 1,300" gives the first 300 rows. The pages overlap,
  // because rows can stop being live while we read, and the rest then moves up. The
  // overlap covers 50 such changes between two pages.
  async function readAll(table, where, key) {
    const rows = new Map();
    for (let page = 0; page < MAX_PAGES; page++) {
      const found = await query(table, `SELECT * FROM ${table}${where} ORDER BY ${key} ASC LIMIT ${page * (PAGE - OVERLAP) + 1},${PAGE}`);
      for (const row of found) rows.set(row[key], row);
      if (found.length < PAGE) return [...rows.values()];
    }
    throw new Error(`${table} has more rows than this app is made for`);
  }
  const events = async (where) => (await readAll(EVENTS, where, 'event_key')).map(toRow);
  const newest = async (where) => (await query(EVENTS, `SELECT * FROM ${EVENTS} WHERE ${where} ORDER BY event_no DESC LIMIT 1,1`)).map(toRow)[0];
  const person = async (where) => (await query(PEOPLE, `SELECT * FROM ${PEOPLE} WHERE ${where} LIMIT 1,1`)).map(toPerson)[0];

  return {
    async assertUniqueColumns() {
      if (uniqueColumnsChecked) return;
      for (const [table, name] of UNIQUE_COLUMNS) {
        const column = (await datastore.table(table).getAllColumns()).find((c) => c.column_name === name);
        if (!column || String(column.is_unique) !== 'true') throw new Error(`${table}.${name} must exist and have "Is Unique" ticked`);
      }
      uniqueColumnsChecked = true;
    },

    newest: (id) => newest(`contract_id = ${literal(id)}`),
    row: (id, no) => newest(`event_key = ${literal(`${id}.${int(no)}`)}`),
    rowByClientKey: (id, key) => newest(`contract_id = ${literal(id)} AND client_key = ${literal(key)}`),
    liveRows: () => events(" WHERE row_state = 'live'"),
    liveRowsOf: (id) => events(` WHERE contract_id = ${literal(id)} AND row_state = 'live'`),
    rowsOf: (id) => events(` WHERE contract_id = ${literal(id)}`),
    allRows: () => events(''),

    insertRow: (r) => patiently(() => datastore.table(EVENTS).insertRow({
      event_key: `${r.id}.${r.no}`,
      contract_id: r.id,
      event_no: r.no,
      row_token: r.token,
      row_state: 'live',
      event_kind: r.kind,
      contract_status: r.status,
      contract_name: r.name,
      partner_name: r.partner,
      contract_kind: r.type,
      end_on: r.end,
      notice_count: r.noticeCount,
      notice_unit: r.noticeUnit,
      renew_months: r.renewMonths,
      details_no: r.detailsNo,
      actor_id: r.actorId,
      client_key: r.clientKey,
      created_ms: r.at,
      // Left out when there is nothing to say.
      ...(r.decision && { decision: r.decision, decided_end: r.decidedEnd, decision_no: r.decisionNo }),
      ...(r.note && { note_text: r.note }),
    })),
    // The only change to a row after its insert. It only ever goes away from "live",
    // and everyone writes the same value, so it does no harm if two requests do it.
    markRows: (rows, state) => datastore.table(EVENTS).updateRows(rows.slice(0, 200).map((r) => ({ ROWID: r.rowId, row_state: state }))),

    // The reminders whose last day is after the given day. Days are stored as numbers such as 20270930.
    remindersAfter: async (day) => (await readAll(REMINDERS, ` WHERE last_day_no > ${int(dayNo(day))}`, 'reminder_key')).map(toReminder),
    insertReminder: (m) => patiently(() => datastore.table(REMINDERS).insertRow({
      reminder_key: m.key, contract_id: m.id, last_day_no: dayNo(m.lastDay), step_days: m.step, created_ms: m.at,
    })),
    async hasReminder(key) {
      return (await query(REMINDERS, `SELECT * FROM ${REMINDERS} WHERE reminder_key = ${literal(key)} LIMIT 1,1`)).length > 0;
    },

    listPeople: async () => (await readAll(PEOPLE, '', 'person_id')).map(toPerson),
    findPerson: (id) => person(`person_id = ${literal(id)}`),
    findPersonByKeyHash: (hash) => person(`key_hash = ${literal(hash)}`),
    insertPerson: (p) => datastore.table(PEOPLE).insertRow(fromPerson(p)),
    // The last write wins. That is fine here, because only the admin does this.
    updatePerson: (rowId, patch) => datastore.table(PEOPLE).updateRow({ ROWID: rowId, ...fromPerson(patch) }),
  };
}

// ZCQL has no bind parameters. Only IDs, hashes and numbers are ever put into a
// query, so refuse everything else instead of trying to escape it.
function literal(value) {
  if (typeof value !== 'string' || !/^[a-z0-9.-]{1,64}$/.test(value)) throw new Error('Unsafe value for a ZCQL query');
  return `'${value}'`;
}
function int(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Unsafe number for a ZCQL query');
  return String(value);
}

const fromPerson = (p) => ({
  ...(p.id !== undefined && { person_id: p.id }),
  ...(p.name !== undefined && { person_name: p.name }),
  ...(p.role !== undefined && { person_role: p.role }),
  ...(p.keyHash !== undefined && { key_hash: p.keyHash }),
  ...(p.active !== undefined && { person_state: p.active ? 'active' : 'inactive' }),
});
const toPerson = (r) => ({ rowId: String(r.ROWID), id: r.person_id, name: r.person_name || '', role: r.person_role, keyHash: r.key_hash, active: r.person_state === 'active' });

const dayNo = (day) => Number(day.replaceAll('-', ''));
const toReminder = (r) => ({
  key: r.reminder_key, id: r.contract_id, lastDay: String(r.last_day_no).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3'), step: Number(r.step_days), at: Number(r.created_ms),
});

// Data Store returns numbers as text, so convert them here.
const toRow = (r) => ({
  rowId: String(r.ROWID),
  id: r.contract_id,
  no: Number(r.event_no),
  token: r.row_token,
  kind: r.event_kind,
  status: r.contract_status,
  name: r.contract_name,
  partner: r.partner_name,
  type: r.contract_kind,
  end: r.end_on,
  noticeCount: Number(r.notice_count),
  noticeUnit: r.notice_unit,
  renewMonths: Number(r.renew_months),
  decision: r.decision || '',
  decidedEnd: r.decided_end || '',
  decisionNo: Number(r.decision_no) || 0,
  detailsNo: Number(r.details_no),
  note: r.note_text || '',
  actorId: r.actor_id,
  clientKey: r.client_key,
  at: Number(r.created_ms),
});

module.exports = { getStore };
