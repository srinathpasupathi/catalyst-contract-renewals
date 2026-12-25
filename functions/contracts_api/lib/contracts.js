'use strict';
// The use cases. `store` is what lib/store.js returns.
const { randomUUID } = require('node:crypto');
const { setTimeout: pause } = require('node:timers/promises');
const { AppError, bad } = require('./errors');
const { parseText, parseUuid, parseNo } = require('./input');
const { local, addDays, parseDay } = require('./days');
const { UNITS, look, stepFor } = require('./terms');
const { csvRow, parseCsv } = require('./csv');

// These numbers are choices of this example.
const PATIENCE_MS = 10000; // how long a change waits for its turn
const MAX_IMPORT = 200; // lines in one file
const AT_ONCE = 5; // inserts at the same time
const DECISIONS = ['renew', 'cancel', 'renegotiate'];
const COLUMNS = ['id', 'name', 'partner', 'kind', 'end', 'notice', 'unit', 'renews_months', 'note'];
const UNDECIDED = { decision: '', decidedEnd: '', decisionNo: 0 };

function parseId(value) {
  // Lower case only: ZCQL "=" ignores case, a unique column does not.
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(value)) throw bad('id must have 2 to 40 lower-case letters, digits or hyphens');
  return value;
}
function assertKeeper(person) {
  if (!person.isKeeper) throw new AppError(403, 'not_keeper', 'Only a keeper can do this');
}
const refuse = (code, message) => new AppError(409, code, message);

// Every row holds the whole contract as it was after that change. An older row can
// still be marked as live for a moment, so the highest number counts.
function newestOfEach(rows) {
  const contracts = new Map();
  for (const row of rows) if (!(contracts.get(row.id)?.no > row.no)) contracts.set(row.id, row);
  return [...contracts.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}
async function inParallel(items, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (queue.length) await work(queue.shift()); }));
}

function createContracts({ store, settings, now = Date.now, sleep = pause, log = console, patience = PATIENCE_MS }) {
  const today = () => local(now(), settings.zone).day;
  const names = async () => {
    const people = new Map((await store.listPeople()).map((p) => [p.id, p.name]));
    return (id) => people.get(id) || id;
  };
  const present = (row) => ({
    id: row.id, name: row.name, partner: row.partner, kind: row.type, firstEnd: row.end, notice: row.noticeCount, unit: row.noticeUnit, renewsMonths: row.renewMonths,
    details: row.detailsNo, ...look(row, today()),
    ...(row.decision && { decision: row.decision, decidedEnd: row.decidedEnd, decisionNo: row.decisionNo }),
  });

  // The one way to change anything. The changes of one contract are numbered 1, 2, 3.
  // We read the newest row, let `decide` check the rules on it, and add the next
  // number. event_key is unique and has the number in it, so if anything happened to
  // this contract meanwhile the number is taken, and `decide` runs again and sees it.
  async function change(person, id, key, isSame, decide) {
    await store.assertUniqueColumns();
    const until = Date.now() + patience;
    for (let attempt = 1; ; attempt++) {
      const contract = await store.newest(id);
      // After the contract, not beside it. If the same request runs twice and we have
      // seen the change of the other one, we must also see its key.
      const done = await store.rowByClientKey(id, key);
      if (done) {
        // The same request again, because the first answer got lost.
        if (done.actorId !== person.id || !isSame(done)) throw refuse('key_used', 'This key was already used for another change');
        return done;
      }
      const no = (contract?.no || 0) + 1;
      const row = { ...contract, note: '', ...(await decide(contract, no)), id, no, token: randomUUID(), actorId: person.id, clientKey: key, at: now() };
      let failure;
      try {
        await store.insertRow(row);
      } catch (err) {
        failure = err;
      }
      // The SDK repeats an insert after a connection error, so a "duplicate" can be
      // our own row: the token tells.
      const saved = failure && await store.row(id, no);
      if (!failure || saved?.token === row.token) {
        await tidyUp(row);
        return row;
      }
      if (!saved && failure.statusCode !== 429 && failure.code !== 'DUPLICATE_VALUE') throw failure;
      if (Date.now() > until) throw new AppError(503, 'busy', 'Many people are changing this contract right now. It is safe to try again.');
      await sleep(20 + Math.random() * Math.min(attempt * 40, 300));
    }
  }

  // Takes the older rows of this contract out of the live ones. Not fatal: the highest
  // number counts anyway, and the next change of this contract tries again.
  async function tidyUp({ id, no }) {
    try {
      const old = (await store.liveRowsOf(id)).filter((row) => row.no < no);
      if (old.length) await store.markRows(old, 'old');
    } catch (err) {
      log.error(`could not mark old rows: ${err?.statusCode || ''} ${err?.code || ''}`);
    }
  }

  function mustExist(contract) {
    if (!contract) throw new AppError(404, 'not_found', 'There is no contract with this id');
    return contract;
  }
  // Changes a contract that exists. Looks once before, so that a wrong id costs no insert.
  async function changeKnown(person, rawId, body, isSame, decide) {
    const id = parseId(rawId);
    const key = parseUuid(body.key, 'key');
    mustExist(await store.newest(id));
    return present(await change(person, id, key, isSame, decide));
  }

  function parseDetails(body) {
    if (!settings.kinds.includes(body.kind)) throw bad(`kind must be one of: ${settings.kinds.join(', ')}`);
    const number = (value, name, max) => {
      if (!Number.isInteger(value) || value < 0 || value > max) throw bad(`${name} must be a whole number from 0 to ${max}`);
      return value;
    };
    if (!UNITS.includes(body.unit)) throw bad(`unit must be one of: ${UNITS.join(', ')}`);
    return {
      name: parseText(body.name, 'name', 1, 100), partner: parseText(body.partner, 'partner', 1, 100), type: body.kind, end: parseDay(body.end, 'end'),
      noticeCount: number(body.notice, 'notice', body.unit === 'months' ? 60 : 1000), noticeUnit: body.unit, renewMonths: number(body.renewsMonths, 'renewsMonths', 120),
    };
  }
  const TERMS = ['end', 'noticeCount', 'noticeUnit', 'renewMonths'];
  const same = (row, details) => Object.entries(details).every(([name, value]) => row[name] === value);

  // The view of the reminders that still mean something: the last day is ahead and nobody has decided.
  function openReminders(contracts, reminders) {
    const open = new Map(contracts.filter((c) => c.state === 'open').map((c) => [c.id, c]));
    return reminders.filter((m) => open.get(m.id)?.lastDay === m.lastDay).sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1))
      .map((m) => ({ id: m.id, name: open.get(m.id).name, lastDay: m.lastDay, step: m.step, at: new Date(m.at).toISOString() }));
  }

  return {
    me: ({ id, name, isKeeper }) => ({ id, name, isKeeper, team: settings.name, zone: settings.zone, today: today(), kinds: settings.kinds, remindDays: settings.remindDays }),

    async list() {
      const contracts = newestOfEach(await store.liveRows()).map(present);
      return { today: today(), contracts, reminders: openReminders(contracts, await store.remindersAfter(addDays(today(), -1))) };
    },

    async get(rawId) {
      const rows = (await store.rowsOf(parseId(rawId))).sort((a, b) => a.no - b.no);
      mustExist(rows[0]);
      const nameOf = await names();
      return {
        ...present(rows.at(-1)),
        history: rows.map((row) => ({
          no: row.no, kind: row.kind, at: new Date(row.at).toISOString(), by: nameOf(row.actorId), note: row.note,
          ...(row.kind === 'decided' && { decision: row.decision, decidedEnd: row.decidedEnd, ...(row.decision === 'renew' && !row.renewMonths && { newEnd: row.end }) }),
          ...(['added', 'edited'].includes(row.kind) && { name: row.name, partner: row.partner, type: row.type, end: row.end, notice: row.noticeCount, unit: row.noticeUnit, renewsMonths: row.renewMonths }),
        })),
      };
    },

    async add(person, body) {
      assertKeeper(person);
      const details = parseDetails(body);
      const note = parseText(body.note, 'note', 0, 500, true);
      return present(await change(person, parseId(body.id), parseUuid(body.key, 'key'), (row) => row.kind === 'added' && same(row, details), (contract, no) => {
        if (contract) throw refuse('id_used', 'There is already a contract with this id');
        return { ...details, ...UNDECIDED, note, status: 'active', kind: 'added', detailsNo: no };
      }));
    },

    async edit(person, rawId, body) {
      assertKeeper(person);
      const details = parseDetails(body);
      const note = parseText(body.note, 'note', 0, 500, true);
      const seen = parseNo(body.details, 'details');
      return changeKnown(person, rawId, body, (row) => row.kind === 'edited' && same(row, details), (contract, no) => {
        if (contract.detailsNo !== seen) throw refuse('changed_elsewhere', 'Someone else changed this contract meanwhile');
        // Other dates are a new question, so the old decision does not answer it.
        const newTerms = TERMS.some((name) => contract[name] !== details[name]);
        return { ...details, ...(newTerms && UNDECIDED), note, kind: 'edited', detailsNo: no };
      });
    },

    // One decision for each term. `end` says which term the person was looking at.
    async decide(person, rawId, body) {
      if (!DECISIONS.includes(body.decision)) throw bad(`decision must be one of: ${DECISIONS.join(', ')}`);
      const end = parseDay(body.end, 'end');
      const note = parseText(body.note, 'note', 0, 500, true);
      const newEnd = body.newEnd ? parseDay(body.newEnd, 'newEnd') : '';
      return changeKnown(person, rawId, body, (row) => row.kind === 'decided' && row.decision === body.decision && row.decidedEnd === end && (!newEnd || row.end === newEnd), (contract, no) => {
        // Look at the term itself first, so that the second of two people learns who was faster.
        if (contract.decision && contract.decidedEnd === end) throw refuse('already_decided', `Already decided for this term: ${contract.decision}`);
        const term = look(contract, today());
        if (term.state !== 'open') throw refuse('not_open', 'There is nothing to decide for this contract');
        if (term.end !== end) throw refuse('other_term', 'The dates have changed, or the last day for this term has passed. Look at the contract again.');
        const fixed = body.decision === 'renew' && !contract.renewMonths;
        if (fixed && !(newEnd > end)) throw bad('This contract does not renew by itself. Give the new end date, later than the old one.');
        if (!fixed && newEnd) throw bad('newEnd is only for a renewal of a contract that does not renew by itself');
        // detailsNo changes too, so that an old edit form cannot bring the old end date back.
        return { kind: 'decided', decision: body.decision, decidedEnd: end, decisionNo: no, note, ...(fixed && { end: newEnd, detailsNo: no }) };
      });
    },

    // Takes the last decision back. It stays in the history.
    async withdraw(person, rawId, body) {
      assertKeeper(person);
      const seen = parseNo(body.decisionNo, 'decisionNo');
      const note = parseText(body.note, 'note', 1, 500, true);
      return changeKnown(person, rawId, body, (row) => row.kind === 'withdrawn', async (contract, no) => {
        if (!contract.decision || contract.decisionNo !== seen) throw refuse('other_decision', 'The decision has changed meanwhile');
        const { decision, decidedEnd, decisionNo, end } = await store.row(contract.id, seen - 1);
        return { kind: 'withdrawn', decision, decidedEnd, decisionNo, end, detailsNo: no, note };
      });
    },

    async close(person, rawId, body) {
      assertKeeper(person);
      const note = parseText(body.note, 'note', 0, 500, true);
      return changeKnown(person, rawId, body, (row) => row.kind === 'closed', (contract) => {
        if (contract.status === 'closed') throw refuse('closed', 'This contract is closed already');
        return { kind: 'closed', status: 'closed', note };
      });
    },
    async reopen(person, rawId, body) {
      assertKeeper(person);
      return changeKnown(person, rawId, body, (row) => row.kind === 'reopened', (contract) => {
        if (contract.status !== 'closed') throw refuse('not_closed', 'This contract is not closed');
        return { kind: 'reopened', status: 'active' };
      });
    },

    // Puts each reminder that is due into the list, once. reminder_key is unique, so it does not matter
    // how often this runs, or if two runs overlap. A new last day gives new reminders.
    async check() {
      await store.assertUniqueColumns();
      const day = today();
      const known = new Set((await store.remindersAfter(addDays(day, -1))).map((m) => m.key));
      const due = [];
      for (const row of newestOfEach(await store.liveRows())) {
        const { state, lastDay, daysLeft } = look(row, day);
        const step = state === 'open' ? stepFor(daysLeft, settings.remindDays) : undefined;
        const key = `${row.id}.${lastDay}.${step}`;
        if (step !== undefined && !known.has(key)) due.push({ key, id: row.id, lastDay, step, at: now() });
      }
      let added = 0;
      await inParallel(due, async (reminder) => {
        try {
          await store.insertReminder(reminder);
          added++;
        } catch (err) {
          // Another run was faster, or the SDK repeated our insert after a connection error.
          if (!await store.hasReminder(reminder.key)) throw err;
        }
      });
      return { today: day, added };
    },

    // Adds the good lines and names the bad ones. The same file again adds nothing.
    async importCsv(person, body) {
      assertKeeper(person);
      if (typeof body.csv !== 'string') throw bad('csv must be the text of the file');
      const { rows: [head, ...lines], unclosed } = parseCsv(body.csv);
      if (unclosed) throw bad('A quotation mark in the file is never closed');
      const columns = (head?.cells || []).map((name) => name.toLowerCase());
      const missing = COLUMNS.filter((name) => name !== 'note' && !columns.includes(name));
      if (missing.length) throw bad(`The first line must name the columns. Missing: ${missing.join(', ')}`);
      if (new Set(columns).size !== columns.length) throw bad('A column is there twice');
      if (lines.length > MAX_IMPORT) throw bad(`Send at most ${MAX_IMPORT} contracts in one file`);
      await store.assertUniqueColumns();

      const answer = { added: [], existing: [], problems: [] };
      const problem = (line, message) => answer.problems.push({ line, message });
      const good = new Map();
      for (const { line, cells } of lines) {
        try {
          if (cells.length !== columns.length) throw bad(`has ${cells.length} cells instead of ${columns.length}`);
          const cell = Object.fromEntries(columns.map((name, i) => [name, cells[i]]));
          const whole = (text, name) => { if (!/^\d{1,4}$/.test(text)) throw bad(`${name} must be a whole number`); return Number(text); };
          const id = parseId(cell.id);
          const details = parseDetails({ ...cell, notice: whole(cell.notice, 'notice'), renewsMonths: whole(cell.renews_months, 'renews_months') });
          const note = parseText(cell.note, 'note', 0, 500, true);
          if (good.has(id)) throw bad(`id ${id} is already in line ${good.get(id).line}`);
          good.set(id, { line, row: { ...details, ...UNDECIDED, id, note, no: 1, status: 'active', kind: 'added', detailsNo: 1, token: randomUUID(), clientKey: randomUUID(), actorId: person.id } });
        } catch (err) {
          if (!(err instanceof AppError)) throw err;
          problem(line, err.message);
        }
      }
      const present = new Set(newestOfEach(await store.liveRows()).map((row) => row.id));
      let isBusy = false;
      await inParallel(good.values(), async ({ line, row }) => {
        if (present.has(row.id)) return answer.existing.push(row.id);
        if (isBusy) return problem(line, 'not tried, because the database is busy. Send the same file again');
        try {
          await store.insertRow({ ...row, at: now() });
        } catch (err) {
          const saved = await store.row(row.id, 1).catch(() => undefined);
          if (saved && saved.token !== row.token) return answer.existing.push(row.id);
          if (!saved) {
            log.error(`import: ${err?.statusCode || ''} ${err?.code || ''}`);
            isBusy = true;
            return problem(line, 'could not be saved. Send the same file again');
          }
        }
        return answer.added.push(row.id);
      });
      answer.added.sort();
      answer.existing.sort();
      answer.problems.sort((a, b) => a.line - b.line);
      return answer;
    },

    async csv(person, what) {
      assertKeeper(person);
      const file = (name, rows) => ({ name: `${name}-${today()}.csv`, text: `\uFEFF${rows.map(csvRow).join('')}` });
      if (what === 'contracts') {
        // The first columns are the ones that the import reads.
        return file('contracts', [[...COLUMNS.slice(0, -1), 'state', 'current_end', 'last_day', 'decision'], ...newestOfEach(await store.liveRows()).map((row) => {
          const { state, end, lastDay = '' } = look(row, today());
          return [row.id, row.name, row.partner, row.type, row.end, row.noticeCount, row.noticeUnit, row.renewMonths, state, end, lastDay, row.decision];
        })]);
      }
      const nameOf = await names();
      const at = (ms) => { const { day, time } = local(ms, settings.zone); return `${day} ${time}`; };
      const rows = (await store.allRows()).sort((a, b) => a.at - b.at || (a.id === b.id ? a.no - b.no : a.id < b.id ? -1 : 1));
      return file('contract-history', [[`time (${settings.zone})`, 'id', 'name', 'number', 'event', 'by', 'decision after it', 'for the term to', 'first end', 'note'],
        ...rows.map((row) => [at(row.at), row.id, row.name, row.no, row.kind, nameOf(row.actorId), row.decision, row.decidedEnd, row.end, row.note])]);
    },
  };
}

module.exports = { createContracts };
