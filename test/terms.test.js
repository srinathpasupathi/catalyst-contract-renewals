'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { addMonths, termEnd, lastDayFor, look, stepFor } = require('../functions/contracts_api/lib/terms');
const { local, addDays, daysBetween } = require('../functions/contracts_api/lib/days');
const { parseCsv, csvRow } = require('../functions/contracts_api/lib/csv');

const last = (end, noticeCount, noticeUnit) => lastDayFor(end, { noticeCount, noticeUnit });
const contract = (more) => ({ status: 'active', end: '2027-12-31', noticeCount: 3, noticeUnit: 'months', renewMonths: 12, decision: '', decidedEnd: '', ...more });

test('months: short months, leap years and year ends', () => {
  for (const [from, count, to] of [
    ['2027-01-31', 1, '2027-02-28'], ['2028-01-31', 1, '2028-02-29'], ['2027-03-31', -1, '2027-02-28'], ['2028-02-29', 12, '2029-02-28'], ['2028-02-29', 48, '2032-02-29'],
    ['2027-12-31', -3, '2027-09-30'], ['2027-01-15', -1, '2026-12-15'], ['2027-01-15', -13, '2025-12-15'], ['2027-12-01', 1, '2028-01-01'], ['2027-05-31', 0, '2027-05-31'], ['2099-12-31', 2, '2100-02-28'],
  ]) assert.equal(addMonths(from, count), to, `${from} ${count}`);
});

test('the last day for notice', () => {
  for (const [end, count, unit, day] of [
    ['2027-12-31', 3, 'months', '2027-09-30'], ['2027-05-31', 3, 'months', '2027-02-28'], ['2028-05-31', 3, 'months', '2028-02-29'], ['2027-06-30', 1, 'months', '2027-05-30'],
    ['2027-12-31', 6, 'weeks', '2027-11-19'], ['2028-03-01', 1, 'days', '2028-02-29'], ['2027-03-01', 1, 'days', '2027-02-28'], ['2027-12-31', 0, 'days', '2027-12-31'], ['2027-01-10', 30, 'days', '2026-12-11'],
    ['2027-03-31', 14, 'days', '2027-03-17'], // over the change of the clocks
  ]) assert.equal(last(end, count, unit), day, `${end} ${count} ${unit}`);
});

test('for every end date in 8 years, the notice is never too late', () => {
  for (let end = '2027-01-01'; end < '2035-01-01'; end = addDays(end, 1)) {
    for (const count of [1, 2, 3, 6, 12]) {
      const day = last(end, count, 'months');
      assert.ok(addMonths(day, count) <= end, `${end} ${count}`);
      assert.ok(daysBetween(day, end) <= count * 31 + 1);
    }
  }
});

test('terms are counted from the first end, so month ends do not wander', () => {
  const monthly = contract({ end: '2027-01-31', renewMonths: 1 });
  assert.deepEqual([0, 1, 2, 3, 13].map((i) => termEnd(monthly, i)), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2028-02-29']);
  const leap = contract({ end: '2028-02-29' });
  assert.deepEqual([1, 4].map((i) => termEnd(leap, i)), ['2029-02-28', '2032-02-29']);
});

test('a rolling contract: open to the last day, then the next term', () => {
  assert.deepEqual(look(contract(), '2027-09-30'), { state: 'open', end: '2027-12-31', lastDay: '2027-09-30', daysLeft: 0, renewsTo: '2028-12-31' });
  const after = look(contract(), '2027-10-01');
  assert.deepEqual([after.end, after.lastDay, after.boundUntil, after.boundBy], ['2028-12-31', '2028-09-30', '2027-12-31', 'missed']);
  assert.equal(look(contract(), '2028-01-01').boundUntil, undefined);
  // Notice longer than a term: one month at a time, three months of notice.
  const monthly = look(contract({ end: '2027-01-31', renewMonths: 1 }), '2027-06-15');
  assert.deepEqual([monthly.end, monthly.lastDay, monthly.boundUntil], ['2027-09-30', '2027-06-30', '2027-08-31']);
  assert.equal(look(contract({ end: '2001-05-31', renewMonths: 1 }), '2027-06-15').state, 'open');
});

test('a contract that does not renew stays open until its end', () => {
  const fixed = contract({ renewMonths: 0 });
  assert.deepEqual(look(fixed, '2027-10-02'), { state: 'open', end: '2027-12-31', lastDay: '2027-09-30', daysLeft: -2 });
  assert.equal(look(fixed, '2027-12-31').state, 'open');
  assert.equal(look(fixed, '2028-01-01').state, 'ended');
});

test('after a decision', () => {
  const day = '2027-08-01';
  const decided = (decision, more) => look(contract({ decision, decidedEnd: '2027-12-31', ...more }), day);
  assert.deepEqual(decided('cancel'), { state: 'cancelled', end: '2027-12-31' });
  assert.equal(look(contract({ decision: 'cancel', decidedEnd: '2027-12-31' }), '2028-01-01').state, 'ended');
  const renewed = decided('renew');
  assert.deepEqual([renewed.state, renewed.end, renewed.lastDay, renewed.boundBy], ['open', '2028-12-31', '2028-09-30', 'decision']);
  assert.deepEqual([decided('renegotiate').state, decided('renegotiate').lastDay], ['renegotiate', '2027-09-30']);
  // Nothing came of it and the last day passed: the next term is a new question.
  assert.equal(look(contract({ decision: 'renegotiate', decidedEnd: '2027-12-31' }), '2027-10-01').state, 'open');
  assert.equal(decided('cancel', { status: 'closed' }).state, 'closed');
});

test('reminder steps: only the latest one', () => {
  const steps = [90, 60, 30, 7];
  assert.deepEqual([91, 90, 61, 60, 31, 30, 8, 7, 0, -1].map((n) => stepFor(n, steps)), [undefined, 90, 90, 60, 60, 30, 30, 7, 7, undefined]);
});

test('today is the day of the business', () => {
  const ms = Date.parse('2027-09-30T22:30:00Z');
  assert.deepEqual(['Europe/London', 'Asia/Kolkata', 'America/New_York', 'Pacific/Auckland'].map((zone) => local(ms, zone).day), ['2027-09-30', '2027-10-01', '2027-09-30', '2027-10-01']);
});

test('reading CSV: separators, quotes, line numbers', () => {
  assert.deepEqual(parseCsv('\uFEFFa;b\r\n"x;1";"say ""hi"""\r\n\r\n"two\nlines";z\r\nq;w').rows, [
    { line: 1, cells: ['a', 'b'] }, { line: 2, cells: ['x;1', 'say "hi"'] }, { line: 4, cells: ['two\nlines', 'z'] }, { line: 6, cells: ['q', 'w'] }]);
  assert.equal(parseCsv('a,b\n"x,y').unclosed, true);
  assert.equal(csvRow(['=1+1', '+4', '-5', '@x', ' =1', 'a;=2', -5, 'ok']), `"'=1+1","'+4","'-5","'@x"," '=1","a;'=2","-5","ok"\r\n`);
});
