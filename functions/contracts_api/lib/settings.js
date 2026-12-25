'use strict';
// Checks settings.json when the function starts.
const { isZone } = require('./days');

function readSettings({ name, zone, kinds, remindDays }) {
  const wrong = (text) => new Error(`settings.json: ${text}`);
  if (typeof name !== 'string' || !name) throw wrong('name is missing');
  if (!isZone(zone)) throw wrong('zone must be an IANA time zone such as "Europe/London"');
  if (!Array.isArray(remindDays) || !remindDays.length || remindDays.some((n, i) => !Number.isInteger(n) || n < 0 || n > 365 || n >= remindDays[i - 1])) throw wrong('remindDays needs whole numbers from 365 to 0, the largest first');
  if (!Array.isArray(kinds) || !kinds.length || kinds.some((t) => typeof t !== 'string' || !t.trim() || t.length > 40)) throw wrong('kinds needs at least one name of up to 40 characters');
  return { name, zone, kinds, remindDays };
}

module.exports = { readSettings };
