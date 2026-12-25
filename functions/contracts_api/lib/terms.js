'use strict';
// When a contract ends, and the last day to give notice. Pure functions, no I/O.
//
// A contract has the end of its first known term, a notice period, and renewMonths: the length of each
// further term if it renews by itself, or 0 if it simply ends.
const { addDays, daysBetween } = require('./days');

const UNITS = ['days', 'weeks', 'months'];
const pad = (n) => String(n).padStart(2, '0');

// 31 January plus one month is the last day of February. Always count from the first date and never step by
// step, or 31 January turns into the 28th for good.
function addMonths(day, count) {
  const [year, month, date] = day.split('-').map(Number);
  const months = year * 12 + month - 1 + count;
  const [y, m] = [Math.floor(months / 12), ((months % 12) + 12) % 12];
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return `${y}-${pad(m + 1)}-${pad(Math.min(date, last))}`;
}

const termEnd = (contract, index) => (index ? addMonths(contract.end, index * contract.renewMonths) : contract.end);

// The last day on which the notice can arrive, counted back from the last day of the term.
// Where a month is too short, this gives the earlier day. Too early is safe, too late is not.
function lastDayFor(end, { noticeCount, noticeUnit }) {
  if (noticeUnit === 'months') return addMonths(end, -noticeCount);
  return addDays(end, -noticeCount * (noticeUnit === 'weeks' ? 7 : 1));
}

// How a contract stands today. state is:
//   open         somebody has to decide until lastDay
//   renegotiate  decided, but the last day still counts, because the old terms can renew
//   cancelled    ends on `end`
//   ended        is over
//   closed       taken out of the register
function look(contract, today) {
  if (contract.status === 'closed') return { state: 'closed', end: contract.end };
  if (contract.decision === 'cancel') return { state: contract.decidedEnd < today ? 'ended' : 'cancelled', end: contract.decidedEnd };

  const describe = (end) => ({ end, lastDay: lastDayFor(end, contract) });
  if (!contract.renewMonths) {
    if (contract.end < today) return { state: 'ended', end: contract.end };
    const term = describe(contract.end);
    return { ...term, state: isRenegotiated(contract, term.end) ? 'renegotiate' : 'open', daysLeft: daysBetween(today, term.lastDay) };
  }
  // The first term that can still be stopped and is not renewed already.
  let index = 0;
  const skip = (end) => lastDayFor(end, contract) < today || (contract.decision === 'renew' && end <= contract.decidedEnd);
  while (skip(termEnd(contract, index))) index++;
  const term = describe(termEnd(contract, index));
  const before = index ? termEnd(contract, index - 1) : '';
  return {
    ...term, state: isRenegotiated(contract, term.end) ? 'renegotiate' : 'open', daysLeft: daysBetween(today, term.lastDay),
    renewsTo: termEnd(contract, index + 1),
    // The term that is running now, if it is too late to stop its renewal or it was renewed.
    ...(before >= today && { boundUntil: before, boundBy: contract.decision === 'renew' && before <= contract.decidedEnd ? 'decision' : 'missed' }),
  };
}
const isRenegotiated = (contract, end) => contract.decision === 'renegotiate' && contract.decidedEnd === end;

// The reminder that is due today: only the latest step, also when the check did not run for some days.
function stepFor(daysLeft, remindDays) {
  return daysLeft < 0 ? undefined : remindDays.filter((step) => daysLeft <= step).at(-1);
}

module.exports = { UNITS, addMonths, termEnd, lastDayFor, look, stepFor };
