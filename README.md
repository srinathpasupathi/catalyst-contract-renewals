# Contract renewals on Catalyst by Zoho

A small register on Catalyst by Zoho for contracts, licences, insurances and certificates. It works out the last day to give notice and shows what needs a decision in the next 30, 60 and 90 days, so that nothing renews by accident.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

- **The last day that counts.** Worked out from the end date, the notice period and the renewal, with short months, leap years and your time zone.
- **One decision for each term.** Renew, cancel or renegotiate. If two people decide at the same moment, one decision counts and the other person is told.
- **Each reminder once.** A daily check puts due reminders into a list. It can run twice, or miss a few days.
- **A complete history.** Every change is a new row with a name and a time. Nothing is overwritten.
- **CSV in and out.** The same file twice adds nothing twice, and bad lines are named.

```
browser                    cron, once a day
   |  x-access-key            |  x-access-key of a robot, POST /api/check
   v                          v
contracts_api (functions/)            Advanced I/O function, Node 24. Serves the page too
   v
ContractPeople, ContractEvents, ContractReminders      Data Store tables
```

There are three roles. A **member** sees everything and decides. A **keeper** also adds, edits, imports, exports and closes contracts, and can take a decision back. A **robot** is a key for the cron: it can run the daily check and see nothing.

**It does not send anything.** A decision to cancel is a note for your team. Someone still has to write to the company.

## Status

Tested on 25 December 2026.

- **Live, in the Development environment** (India data centre, stack `node24`): all roles and keys, a person who was switched off, bad and hostile input, decisions at the same moment, an edit and a decision at the same moment, the check 20 times at once and after missed days, a contract that was changed after its reminder, imports with bad lines and accents, two and more imports at once, the export, and a list of about 4,300 contracts. Of 20 decisions at once, one counted, in each of 10 rounds. The numbers are in [RESULTS.md](RESULTS.md).
- **Only locally**, with 30 automated tests on Node 24: lost answers, midnight in your time zone, and a missing Is Unique. They run the real function and the real `@zcatalyst` packages over HTTP against a small fake of the Catalyst API (`dev/fake-catalyst.js`). The page was used locally, too, at 1280 and 375 pixels, each in light and dark mode.
- **Not tested:** a cron that calls the check, real phones, a screen reader, the CSV files in Excel, Production, and other data centres.

## When a finished product is the better choice

[Zoho Contracts](https://www.zoho.com/contracts/) covers the whole life of a contract: templates, drafting, approval, signing, obligations and renewals, with alerts. If you write and sign contracts and not only track their dates, start there.

Use this example if you want a short list with a date and a decision, for things of many kinds, that you can change yourself. Or if you want a pattern for deadlines in your own app.

This is not legal advice. Read the contract, and see [How the last day is worked out](#how-the-last-day-is-worked-out).

## Quickest way

Give [PROMPT.md](PROMPT.md) to your coding agent.

## Try it without Catalyst

You need Node 22 or later.

```bash
npm run setup
npm test
npm run dev
```

`npm run dev` serves the app on `http://127.0.0.1:3000` with data in memory. It prints an admin key and the keys of two made-up people, and adds six made-up contracts.

## How the last day is worked out

Each contract has the last day of its first known term, a notice period in days, weeks or months, and the number of months by which it renews itself (0 if it does not).

| Last day of the term | Notice | Last day for notice |
|---|---|---|
| 2027-12-31 | 3 months | 2027-09-30 |
| 2027-05-31 | 3 months | 2027-02-28 |
| 2028-05-31 | 3 months | 2028-02-29 |
| 2027-06-30 | 1 month | 2027-05-30 |
| 2027-12-31 | 6 weeks | 2027-11-19 |
| 2028-03-01 | 1 day | 2028-02-29 |

- **Too early is safe, too late is not.** If a month is too short, the earlier day is taken. In the fourth line some contracts may allow the 31st of May. A test checks every end date of eight years.
- **Later terms are counted from the first end date**, not from the term before. So a monthly contract that ends on 31 January next ends on 28 February and then on 31 March.
- **A renewing contract whose last day has passed** moves on to the next term that can still be stopped, and the page says until when you are bound.
- **A contract that does not renew** stays in the list until it ends. There the notice period is simply the time you need to find something new.
- **Today** is the date in the `zone` of `settings.json`, not the date of the server.
- **Not considered:** weekends, public holidays, and whether a notice must be sent or must arrive by that day. Plan for it to arrive, and decide some days before.

## Set it up yourself

### 1. Tables

Create three tables in Data Store. Tick Is Unique when you create the column: it [cannot be changed later](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/).

`ContractPeople`

| Column | Type | Settings |
|---|---|---|
| `person_id` | VarChar, 30 | **Is Unique**, mandatory |
| `person_name` | VarChar, 100 | |
| `person_role` | VarChar, 10 | `member`, `keeper` or `robot` |
| `key_hash` | VarChar, 64 | **Is Unique**, mandatory |
| `person_state` | VarChar, 10 | `active` or `inactive` |

`ContractEvents`

| Column | Type | Settings |
|---|---|---|
| `event_key` | VarChar, 60 | **Is Unique**, mandatory. Contract and number, such as `office-lease.3` |
| `contract_id` | VarChar, 40 | |
| `event_no` | BigInt | 1, 2, 3 for each contract |
| `row_token` | VarChar, 36 | tells the function which insert was its own |
| `row_state` | VarChar, 10 | `live` or `old` |
| `event_kind` | VarChar, 10 | `added`, `edited`, `decided`, `withdrawn`, `closed` or `reopened` |
| `contract_status` | VarChar, 10 | `active` or `closed` |
| `contract_name` | VarChar, 100 | |
| `partner_name` | VarChar, 100 | |
| `contract_kind` | VarChar, 40 | |
| `end_on` | VarChar, 10 | a day such as `2027-12-31` |
| `notice_count` | BigInt | |
| `notice_unit` | VarChar, 10 | `days`, `weeks` or `months` |
| `renew_months` | BigInt | |
| `decision` | VarChar, 12 | `renew`, `cancel` or `renegotiate` |
| `decided_end` | VarChar, 10 | the last day of the term that was decided |
| `decision_no` | BigInt | the `event_no` of the decision |
| `details_no` | BigInt | the `event_no` of the last change of the details |
| `note_text` | Text | |
| `actor_id` | VarChar, 30 | who did it |
| `client_key` | VarChar, 36 | |
| `created_ms` | BigInt | |

`ContractReminders`

| Column | Type | Settings |
|---|---|---|
| `reminder_key` | VarChar, 60 | **Is Unique**, mandatory. Contract, last day and step |
| `contract_id` | VarChar, 40 | |
| `last_day_no` | BigInt | the last day as a number, such as `20270930` |
| `step_days` | BigInt | |
| `created_ms` | BigInt | |

For all three, open [Scopes & Permissions](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/) and clear every permission for `App User`. A new table can have Select switched on for that role.

### 2. Your team

Edit `functions/contracts_api/settings.json`:

- `name`: shown on the page
- `zone`: an [IANA time zone](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones) such as `Asia/Kolkata`
- `kinds`: what you keep in the register
- `remindDays`: how many days before the last day a reminder goes into the list, the largest first

### 3. Admin key

```bash
npm run key
cp functions/contracts_api/catalyst-config.example.json functions/contracts_api/catalyst-config.json
```

Keep the admin key in a password manager. Put the hash into `catalyst-config.json` as `ADMIN_KEY_HASH`. The function never needs the key itself.

### 4. Deploy

The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

```bash
npm install -g zcatalyst-cli
catalyst login
npm run setup
catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
catalyst deploy --only functions:contracts_api
```

`init` may reformat `catalyst.json`. The content must stay the same. The app is at `https://YOUR_APP_DOMAIN/server/contracts_api/`.

### 5. Add people

```bash
URL=https://YOUR_APP_DOMAIN/server/contracts_api
ADMIN_KEY=the-key-from-step-3
curl -H "x-admin-key: $ADMIN_KEY" -H 'Content-Type: application/json' $URL/api/admin/people \
  -d '{"id":"mia","name":"Mia Example","role":"keeper"}'
```

The answer has the person's access key. It is shown once, because only its hash is stored.

### 6. The daily check

The check runs each time somebody opens the page. To keep the list complete when nobody does, add a person with the role `robot` and call this once a day with its key, from any scheduler that can send a request with headers. In Catalyst, that is a [cron with a Webhook job pool](https://docs.catalyst.zoho.com/en/job-scheduling/help/implementation/submit-job-predefined-cron/): its form has fields for the URL, the method, the headers and the body. This was read in the documentation and not tried.

```bash
curl -X POST -H "x-access-key: $ROBOT_KEY" -H 'Content-Type: application/json' -d '{}' $URL/api/check
```

The answer is `{"today":"2027-08-15","added":2}`. A second call adds nothing. If the answer is 429 or 503, call it again after a moment.

## CSV

The first line names the columns, in any order. The separator can be a comma, a semicolon or a tab.

```csv
id,name,partner,kind,end,notice,unit,renews_months,note
office-lease,"Office, second floor",Example Property Ltd,Contract,2027-12-31,3,months,12,
web-cert,Certificate for the shop,Example Trust Services,Certificate,2027-06-30,2,weeks,0,Ask Tom
```

Good lines are added and bad ones are named with their line number. If the database is too busy, the lines that were not saved are named as well. Correct those and import the whole file again: an `id` that exists already is left as it is, also if the line is different now. This example takes up to 200 contracts in one file, saved as UTF-8.

The export starts with the same columns. Text that a spreadsheet would run as a formula gets a `'` in front.

## API

All paths start with `/server/contracts_api/api`. Send your key as `x-access-key`.

```bash
curl -H "x-access-key: $KEY" $URL/api/contracts

curl -H "x-access-key: $KEY" -H 'Content-Type: application/json' $URL/api/contracts/office-lease/decide \
  -d "{\"key\":\"$(node -p 'crypto.randomUUID()')\",\"decision\":\"cancel\",\"end\":\"2027-12-31\"}"
```

| Route | Who | Body | Result |
|---|---|---|---|
| `GET /me` | member, keeper | | your role, the time zone, today |
| `GET /contracts` | member, keeper | | all contracts with their last day, and the open reminders |
| `GET /contracts/ID` | member, keeper | | one contract with its history |
| `POST /contracts/ID/decide` | member, keeper | `key`, `decision`, `end`, `newEnd`, `note` | 200, or 409 `already_decided`, `other_term` or `not_open` |
| `POST /check` | all | `{}` | how many reminders were added |
| `POST /contracts` | keeper | `key`, `id`, `name`, `partner`, `kind`, `end`, `notice`, `unit`, `renewsMonths`, `note` | 201, or 409 `id_used` |
| `POST /contracts/ID/edit` | keeper | `key`, `details` and the same fields without `id` | 200, or 409 `changed_elsewhere` |
| `POST /contracts/ID/withdraw` | keeper | `key`, `decisionNo`, `note` | 200, or 409 `other_decision` |
| `POST /contracts/ID/close`, `/reopen` | keeper | `key`, `note` | 200 or 409 |
| `POST /import` | keeper | `csv` | `added`, `existing`, `problems` |
| `GET /csv/contracts`, `GET /csv/history` | keeper | | CSV file |

- `key` is a random UUID that you make for each change. If you get no answer, send the same request again with the same key and it counts once.
- `end` in a decision is the last day of the term you were looking at. `newEnd` is needed to renew a contract that does not renew by itself.

These need `x-admin-key` instead: `GET /admin/people`, `POST /admin/people` with `id`, `name`, `role`, and `POST /admin/people/mia` with one or more of `name`, `role`, `active` (true or false), `"newKey":true`.

## How it stays right

**One numbered row for each change.** Every change of a contract is a new row, and its `event_key` is the contract with the next number. If two people see that change 3 of `office-lease` is the newest, both try to add `office-lease.4`. One can. The other gets `DUPLICATE_VALUE`, looks again, sees that this term is decided, and is told so. A conditional UPDATE is not a lock. Use an insert into a unique column.

**Why not one row per term?** Because editing the dates, closing and deciding also must not mix. If someone moves the end date while you press Cancel, your decision must not land on dates you never saw. With one number for all changes of a contract, one of the two always sees the other.

**A decision names its term.** The page sends the end date it was showing. If the last day passed at midnight, the answer is 409 `other_term` and not a decision about next year.

**New dates ask again.** If a keeper changes the end, the notice period or the renewal, the old decision no longer counts. It stays in the history.

**Renegotiate is not the end.** The contract stays in the list, because the old terms can still renew. There are no more reminders for that term, so look at the page.

**A reminder is contract, last day and step.** That key is unique, so overlapping checks cannot add it twice. If the check did not run for a while, only the latest step is added.

## Extensions

- **Email.** This example sends none. To add it, let the daily check send one mail with the new reminders through [Catalyst Mail](https://docs.catalyst.zoho.com/en/cloud-scale/help/mail/introduction/). Decide what should happen if the mail fails after the reminder is saved: a column such as `mailed_ms` and a second look at the rows without it is one way.
- **Sign-in.** An access key is a password that you made for someone. For a real team, use [Catalyst Authentication](https://docs.catalyst.zoho.com/en/cloud-scale/help/authentication/introduction/) and replace `identify()` in `lib/people.js`.
- **The documents themselves.** Keep them where they are, and put a link into the note.

## Things that can catch you out

- **A forgotten Is Unique.** The function checks these columns before its first write and refuses to save anything if one is not unique. The reason is in the function log.
- **Everybody with a key sees every contract.** There are no groups or private entries.
- **Do not edit or delete rows by hand.** The app works everything out from them.
- **IDs are for good.** An ID cannot be renamed or used a second time, because it is in the history.
- **The list reads all contracts at once.** That is fine for hundreds, or a few thousand.
- **Old SDK versions on Node 20.** `@zcatalyst/*` 1.x needs Node 22 or later. The versions here are pinned; keep them pinned.
- **`new Datastore(app)`, always with the app.** Always pass the app to the service class, so calls run with the scope you chose.
- **A deploy replaces the environment variables** with the ones in `catalyst-config.json`.

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-asset-tracker](https://github.com/srinathpasupathi/catalyst-asset-tracker): track who has which laptop, camera or key
- [catalyst-client-portal](https://github.com/srinathpasupathi/catalyst-client-portal): give clients a portal for projects, documents and approvals
- [catalyst-expense-approvals](https://github.com/srinathpasupathi/catalyst-expense-approvals): submit, approve and reject expenses with an audit trail
- [catalyst-field-service](https://github.com/srinathpasupathi/catalyst-field-service): plan repair visits and let technicians report from the phone

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
