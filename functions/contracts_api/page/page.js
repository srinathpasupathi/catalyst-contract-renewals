'use strict';
const $ = (id) => document.getElementById(id);

// Everything from the server is added as text, never as HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const button = (text, onclick, plain) => el('button', { type: 'button', textContent: text, onclick, className: plain ? 'plain' : '' });
const line = (text, className = '') => el('p', { textContent: text, className });
function notice(message, isBad = false) {
  $('notice').textContent = message;
  $('notice').classList.toggle('bad', isBad);
}

const BASE = location.pathname.replace(/\/+$/, '');
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
let key = sessionStorage.getItem('contracts-key');
let me;
let contracts = [];

async function request(path, body) {
  for (let attempt = 1; ; attempt++) {
    let response;
    try {
      response = await fetch(`${BASE}/api/${path}`, {
        method: body ? 'POST' : 'GET', headers: { 'x-access-key': key, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body),
      });
    } catch {
      if (attempt < 3) { await wait(attempt * 500); continue; } // the key in the body makes this safe
      throw new Error('No connection to the server. Please try again.');
    }
    if (response.ok) return response;
    // Catalyst can answer 429 before the function runs. That is not our JSON.
    if ((response.status === 429 || response.status === 503) && attempt < 4) { await wait(attempt * 700 + Math.random() * 500); continue; }
    const { error, message } = await response.json().catch(() => ({}));
    throw Object.assign(new Error((error && message) || 'The server is busy. Please try again.'), { status: response.status, code: error });
  }
}
const api = async (path, body) => (await request(path, body)).json();

const dayName = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const moment = (iso) => new Date(iso).toLocaleString(undefined, { timeZone: me.zone, dateStyle: 'medium', timeStyle: 'short' });
const days = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
const span = (n, unit) => `${n} ${n === 1 ? unit.slice(0, -1) : unit}`;
const WORDS = { renew: 'Renew', cancel: 'Cancel', renegotiate: 'Renegotiate' };

// One line that says what matters about a contract now.
function standing(c) {
  if (c.state === 'closed') return line('Closed', 'small');
  if (c.state === 'ended') return line(`Ended on ${dayName(c.end)}`, 'small');
  if (c.state === 'cancelled') return line(`Cancelled, ends on ${dayName(c.end)}`, 'small');
  const late = c.daysLeft < 0;
  const when = late ? `The last day to act was ${dayName(c.lastDay)}` : `Last day: ${dayName(c.lastDay)}, ${c.daysLeft ? `in ${days(c.daysLeft)}` : 'today'}`;
  return el('p', { className: 'small' }, ...(c.state === 'renegotiate' ? ['Renegotiating. '] : []),
    el('span', { className: c.daysLeft <= 30 ? 'late' : '', textContent: when }), `. ${c.renewsTo ? `Then it renews to ${dayName(c.renewsTo)}` : `Ends on ${dayName(c.end)}`}.`);
}

// ---- lists ----

const GROUPS = [['The last day has passed', -Infinity, -1], ['Decide in the next 30 days', 0, 30], ['In 31 to 60 days', 31, 60], ['In 61 to 90 days', 61, 90]];

async function load() {
  // Opening the page runs the daily check too. If it fails, the lists are still right.
  await api('check', {}).catch(() => {});
  const answer = await api('contracts');
  contracts = answer.contracts;
  $('groups').replaceChildren(...GROUPS.flatMap(([title, from, to]) => {
    const found = contracts.filter((c) => ['open', 'renegotiate'].includes(c.state) && c.daysLeft >= from && c.daysLeft <= to).sort((a, b) => a.daysLeft - b.daysLeft);
    if (from < 0 && !found.length) return [];
    return [el('section', {}, el('h2', { textContent: `${title} (${found.length})` }), found.length ? el('ul', { className: 'list' }, ...found.map(row)) : line('Nothing.', 'small'))];
  }));
  $('reminders').hidden = !answer.reminders.length;
  $('reminders-title').textContent = `Reminders (${answer.reminders.length})`;
  $('reminders-list').replaceChildren(...answer.reminders.map((m) => el('li', {}, el('button', { type: 'button', className: 'open', textContent: m.name, onclick: () => open(m.id) }),
    line(`Reminder at ${days(m.step)}, listed ${moment(m.at)}. Last day: ${dayName(m.lastDay)}`, 'small'))));
  show();
}
function show() {
  const text = $('search').value.normalize('NFC').trim().toLowerCase();
  const filter = $('filter').value;
  const list = contracts.filter((c) => (filter === 'all' || (filter === 'over') === ['ended', 'closed'].includes(c.state)) && [c.id, c.name, c.partner, c.kind].some((v) => v.toLowerCase().includes(text)));
  $('count').textContent = list.length === 1 ? '1 contract' : `${list.length} contracts`;
  $('contracts').replaceChildren(...list.map(row));
}
const row = (c) => el('li', {}, el('div', { className: 'top' },
  el('button', { type: 'button', className: 'open', textContent: c.name, onclick: () => open(c.id) }), el('span', { className: 'small', textContent: `${c.kind}, ${c.partner}` })), standing(c));
$('search').addEventListener('input', show);
$('filter').addEventListener('change', show);

// ---- one contract ----

const field = (label, props, tag = 'input') => el('label', {}, label, el(tag, props));
const choice = (label, name, options, value) => {
  const select = el('select', { name }, ...options.map(([id, text]) => new Option(text, id)));
  if (value !== undefined) select.value = value;
  return el('label', {}, label, select);
};
const noteField = (required) => field(required ? 'Reason' : 'Note (optional)', { name: 'note', maxLength: 500, required: Boolean(required), autocomplete: 'off' });

// A form that sends one change. Its key stays the same until something in it is
// changed, so trying again after an error cannot do it twice.
function form(title, fields, text, path, more, done) {
  let changeKey = crypto.randomUUID();
  const node = el('form', {}, ...(title ? [el('h3', { textContent: title })] : []), ...fields, el('button', { textContent: text }));
  node.addEventListener('input', () => { changeKey = crypto.randomUUID(); });
  node.addEventListener('submit', async (event) => {
    event.preventDefault();
    const buttons = [...$('dialog').querySelectorAll('button')];
    buttons.forEach((b) => { b.disabled = true; });
    $('problem').textContent = '';
    try {
      const values = Object.fromEntries(new FormData(node));
      for (const name of ['notice', 'renewsMonths']) if (name in values) values[name] = Number(values[name]);
      const saved = await api(path, { ...values, ...more, key: changeKey });
      notice(done);
      await load();
      await open(saved.id);
    } catch (err) {
      // Something has changed elsewhere: show how it is now.
      if (err.status === 409 && err.code !== 'id_used') await Promise.all([load(), open(path.split('/')[1])]).catch(() => {});
      $('problem').textContent = err.message;
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
    }
  });
  return node;
}
const VERBS = { added: 'added it', edited: 'changed the details', withdrawn: 'took the decision back', closed: 'closed it', reopened: 'opened it again' };

const detailFields = (c = {}) => [
  field('Name', { name: 'name', maxLength: 100, required: true, autocomplete: 'off', value: c.name || '' }),
  field('Company', { name: 'partner', maxLength: 100, required: true, autocomplete: 'off', value: c.partner || '' }),
  choice('Kind', 'kind', [...new Set([...me.kinds, ...(c.kind ? [c.kind] : [])])].map((k) => [k, k]), c.kind),
  field('Last day of the term', { name: 'end', type: 'date', required: true, min: '2000-01-01', max: '2099-12-31', value: c.firstEnd || '' }),
  field('Notice period', { name: 'notice', type: 'number', required: true, min: 0, max: 1000, step: 1, value: c.notice ?? 3 }),
  choice('Counted in', 'unit', ['days', 'weeks', 'months'].map((u) => [u, u]), c.unit || 'months'),
  field('Renews by itself for this many months (0: it does not)', { name: 'renewsMonths', type: 'number', required: true, min: 0, max: 120, step: 1, value: c.renewsMonths ?? 12 }),
  noteField(),
];

function decisionForm(c, path) {
  const newEnd = c.renewsTo ? undefined : field('New last day', { name: 'newEnd', type: 'date', min: c.end, max: '2099-12-31' });
  const select = choice('Decision', 'decision', [['', 'Please choose'], ...Object.entries(WORDS)]);
  const control = select.querySelector('select');
  control.required = true;
  const adapt = () => {
    if (!newEnd) return;
    newEnd.hidden = control.value !== 'renew';
    Object.assign(newEnd.querySelector('input'), { disabled: newEnd.hidden, required: !newEnd.hidden });
  };
  control.addEventListener('change', adapt);
  adapt();
  return form(`Decide about the term to ${dayName(c.end)}`, [select, ...(newEnd ? [newEnd] : []), noteField()], 'Save the decision', `${path}/decide`, { end: c.end }, `Decision saved for ${c.name}. This page does not write to the company. That is still up to you.`);
}

async function open(id) {
  const c = await api(`contracts/${id}`).catch((err) => { notice(err.message, true); });
  if (!c) return;
  const path = `contracts/${id}`;
  const parts = [line(`${c.kind}, ${c.partner}, ${c.id}`, 'small'), standing(c),
    line(`Notice: ${span(c.notice, c.unit)}. ${c.renewsMonths ? `Renews by itself for ${span(c.renewsMonths, 'months')}.` : 'Does not renew by itself.'}`, 'small')];
  if (c.boundUntil) parts.push(line(c.boundBy === 'missed' ? `It is too late to stop the renewal on ${dayName(c.boundUntil)}. The dates above are for the term after that.` : `Renewed. The term before runs to ${dayName(c.boundUntil)}.`, 'box'));
  if (c.state === 'open') parts.push(decisionForm(c, path));
  if (c.state === 'renegotiate') parts.push(line(`Until the last day, the old terms can still ${c.renewsTo ? 'renew by themselves' : 'run out'}. When you agree, a keeper enters the new dates under Details. If you do not agree, a keeper takes this decision back and somebody decides again.`, 'box'));
  if (me.isKeeper) {
    parts.push(el('details', {}, el('summary', { textContent: 'Details' }), form('', detailFields(c), 'Save', `${path}/edit`, { details: c.details }, 'Details saved.')));
    if (c.decision && c.state !== 'closed') parts.push(el('details', {}, el('summary', { textContent: 'Take the last decision back' }), form('', [noteField(true)], 'Take it back', `${path}/withdraw`, { decisionNo: c.decisionNo }, 'Decision taken back.')));
    if (c.state === 'closed') parts.push(form('', [], 'Open it again', `${path}/reopen`, {}, `${c.name} is open again.`));
    else parts.push(el('details', {}, el('summary', { textContent: 'Close this contract' }), form('', [noteField()], 'Close it', `${path}/close`, {}, `${c.name} is closed.`)));
  }
  parts.push(el('details', {}, el('summary', { textContent: 'History' }), el('ol', { className: 'list' }, ...c.history.reverse().map((h) => el('li', {},
    line(`${h.by} ${h.decision ? `decided for the term to ${dayName(h.decidedEnd)}: ${WORDS[h.decision]}${h.newEnd ? `, new last day ${dayName(h.newEnd)}` : ''}` : VERBS[h.kind]}`), line(moment(h.at), 'small'),
    ...(h.name ? [line(`${h.name}, ${h.partner}, ${h.type}, to ${dayName(h.end)}, notice ${span(h.notice, h.unit)}, ${h.renewsMonths ? `renews for ${span(h.renewsMonths, 'months')}` : 'does not renew'}`, 'small')] : []),
    ...(h.note ? [line(h.note, 'box')] : []))))));
  showDialog(c.name, parts);
}
function showDialog(title, parts) {
  $('heading').textContent = title;
  $('problem').textContent = '';
  $('detail').replaceChildren(...parts);
  if (!$('dialog').open) $('dialog').showModal();
}
$('close').addEventListener('click', () => $('dialog').close());

// ---- for keepers ----

$('new').addEventListener('click', () => showDialog('New contract', [form('', [
  field('ID', { name: 'id', required: true, maxLength: 40, pattern: '[a-z0-9][a-z0-9\\-]{1,39}', title: 'Lower-case letters, digits and hyphens, such as office-lease', autocomplete: 'off' }),
  ...detailFields(),
], 'Add', 'contracts', {}, 'Contract added.')]));

$('import').addEventListener('click', () => {
  const file = el('input', { type: 'file', accept: '.csv,text/csv', required: true });
  const node = el('form', {}, el('label', {}, 'CSV file', file), line('Columns: id, name, partner, kind, end, notice, unit, renews_months, note. Dates such as 2027-09-30. The same file twice adds nothing twice.', 'small'), el('button', { textContent: 'Import' }));
  node.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = node.querySelector('button');
    submit.disabled = true;
    $('problem').textContent = '';
    try {
      const csv = new TextDecoder('utf-8', { fatal: true }).decode(await file.files[0].arrayBuffer());
      const { added, existing, problems } = await api('import', { csv });
      await load();
      showDialog('Import', [line(`${added.length} added, ${existing.length} there already, ${problems.length} with a problem.`), el('ul', { className: 'list' }, ...problems.map((p) => el('li', { textContent: `Line ${p.line}: ${p.message}` })))]);
    } catch (err) {
      $('problem').textContent = err instanceof TypeError ? 'This file is not saved as UTF-8.' : err.message;
    } finally { submit.disabled = false; }
  });
  showDialog('Import a CSV file', [node]);
});

// A link cannot send the key as a header, so fetch the file and save it from here.
async function download(what) {
  try {
    const response = await request(`csv/${what}`);
    const link = el('a', { href: URL.createObjectURL(await response.blob()), download: `${what}-${me.today}.csv` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  } catch (err) {
    notice(err.message, true);
  }
}
$('csv-contracts').addEventListener('click', () => download('contracts'));
$('csv-history').addEventListener('click', () => download('history'));

// ---- key ----

async function start() {
  $('key-form').hidden = Boolean(key);
  if (!key) return;
  try {
    me = await api('me');
    sessionStorage.setItem('contracts-key', key);
    document.title = `Contracts of ${me.team}`;
    $('title').textContent = document.title;
    $('name').textContent = me.name;
    $('keeper').hidden = !me.isKeeper;
    await load();
    $('app').hidden = $('who').hidden = false;
  } catch (err) {
    if (err.status === 401) forget();
    notice(err.message, true);
  }
}
function forget() {
  key = null;
  sessionStorage.removeItem('contracts-key');
  if ($('dialog').open) $('dialog').close();
  $('app').hidden = $('who').hidden = true;
  for (const id of ['contracts', 'groups', 'reminders-list', 'detail']) $(id).replaceChildren();
  $('key-form').hidden = false;
}
$('key-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const { elements } = event.currentTarget;
  key = elements.key.value.trim();
  event.currentTarget.reset();
  notice('');
  start();
});
$('forget').addEventListener('click', forget);

// Coming back to the page after a while shows what others have done, and a new day.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !key || !me || $('dialog').open) return;
  try { me = await api('me'); await load(); } catch (err) { if (err.status === 401) { forget(); notice(err.message, true); } }
});
start();
