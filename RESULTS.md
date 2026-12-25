# Test results

Measured on 25 December 2026 in the Development environment. One short session with made-up contracts, so these are observations, not guarantees. Other tests ran in the same project at the same time.

## Setup

| | |
|---|---|
| Data centre | India |
| Function | Advanced I/O, stack `node24` |
| Packages | `@zcatalyst/auth` 1.0.1, `@zcatalyst/datastore` 1.0.0 |
| Tables | As in the README, with no permissions for the App User role |
| Time zone | `Europe/London` |

```bash
npm run setup && npm test      # 30 tests, 30 passed
catalyst deploy --only functions:contracts_api
```

`429 Catalyst` below is an answer that Catalyst gave before the function ran.

## The last day for notice

21 end dates with notice periods were worked out by hand first, without the code: month ends, 29 February, year ends, days, weeks and months. After an import, the live app gave the same last day for 20 of them. The 21st had ended already, so the list shows no last day. The functions in `lib/terms.js` gave the same as the hand list for all 21, and for 16 ends of renewed terms, such as 31 January, 28 February, 31 March.

## Decisions at the same moment

| Test | Rounds | Result |
|---|---|---|
| 2 people, different decisions | 10 | one 200 in every round. The other got 409 `already_decided`, and once `429 Catalyst` |
| 20 requests, different or equal decisions | 10 | one 200 in every round, 11 to 16 times 409 `already_decided`, 3 to 8 times `429 Catalyst` |
| The same request 5 times with the same `key` | 1 | 5 times 200, one decision in the history |

In the rounds that were read back, the history had one decision.

## New dates and a decision at the same moment

10 rounds. A keeper moves the end from 2027-12-31 to 2028-06-30 while a member cancels the term to 2027-12-31.

| Rounds | Edit | Decision | After it |
|---|---|---|---|
| 7 | 200 | 200, it was first | new dates, undecided. The decision is in the history with the old end |
| 3 | 200 | 409 `other_term` | new dates, undecided |

The decision was never on the new dates.

## The daily check

20 checks at once with 30 new reminders, 5 rounds:

| Round | 200 | `429 Catalyst` | Added, all answers together | In the list | A check after it |
|---|---|---|---|---|---|
| 1 | 15 | 5 | 30 | 30 | 0 |
| 2 | 16 | 4 | 30 | 30 | 0 |
| 3 | 15 | 5 | 30 | 30 | 0 |
| 4 | 15 | 5 | 30 | 30 | 0 |
| 5 | 15 | 5 | 30 | 30 | 0 |

Before that, a version that did not repeat a refused insert answered 503 to 1 to 6 of the 20 calls. Each reminder was in the list once there too, but a cron would have had to call again.

| Test | Result |
|---|---|
| 400 reminders due at once | added in one call, 2.1 seconds |
| Last reminder at 60 days, next check 25 days before the last day | one new reminder, at 30 days |
| Last reminder at 90 days, next check 3 days before | one new reminder, at 7 days. 60 and 30 are left out |
| Last day is today | open, 0 days left |
| Last day was yesterday, renews by itself | the next term, and "bound until" the end of this one |
| New end date after the reminder | the old reminder is gone from the open list, the next check adds one for the new day |
| Decided after the reminder | no open reminder, the check adds none |
| Decision taken back | the reminder is open again, not added twice |

For the two rows about missed days, the earlier reminder was put into the table by hand.

## Import and export

| Test | Result |
|---|---|
| 200 lines | 200 added, 2.1 seconds |
| The same file again | 0 added, 200 there already, 0.1 seconds |
| The same 200 lines twice at once | 200 rows, not one twice. 2.4 and 2.6 seconds |
| 8 different files with 200 lines at once | 5 complete after 8.6 to 8.9 seconds. In 3, Data Store was too busy, and 142 to 163 lines were named as not saved |
| The files again after that | all 1,600 there, each once |
| 201 lines | 400 |
| Byte order mark, semicolons, Windows line ends, quotes, a line break in a note | read correctly |
| Bad id, 29 February 2027, unknown kind, missing cells, an id twice, a negative number | 6 problems, each with its line. The 4 good lines were added |
| Accents | `Müller & Söhne`, `Société Générale Exemple` came back unchanged |
| Export of cells with `=1+1`, `+cmd`, `-5`, `@SUM(A1)`, `=HYPERLINK(...)` | each with a `'` in front. No cell of the file began with one of the four characters |
| The first 200 contracts of the export imported again | 0 added, 200 there already |

## Many contracts

With 4,303 contracts the list had each contract once and took 1.0 seconds, the export 1.3 seconds, the history with 4,344 lines 1.2 seconds.

## Keys and input

14 routes with each key:

| Key | Result |
|---|---|
| None, wrong, right form but unknown, upper case, a person who was switched off | 401 on all |
| Robot | 200 on the check, 403 on the 12 others, 401 on the 2 admin routes |
| Member | 403 on the 8 routes for keepers, 401 on the admin routes |

A person who was switched off got 401 on the next request.

| Input | Result |
|---|---|
| SQL in the id, upper case, `__proto__` | 400 |
| Empty name, 101 characters, an invisible character, an object | 400 |
| 30 February, the year 1999, notice as text, negative or very large, 1.5 months, note of 501 characters | 400 |
| No `end` in a decision, `newEnd` for a contract that renews by itself | 400 |
| HTML and SQL as name, partner and note | saved as text |
| A character that turns the reading direction around | removed |
| The word `null` as id, name and note | saved as text |
| Not JSON, wrong content type, 300,000 characters | 400, 415, 413 |

The log lines that were read had only status and error codes: no key, no hash, no name, no note.

## The page

Used locally with made-up data and the fake Catalyst: import with a bad line, decide, take the decision back, change the dates. HTML in a name was shown as text. Looked at in light and dark mode at 1280 and at 375 pixels. Nothing was wider than the window.

## Not tested live

- Lost answers, midnight in the time zone of the business, and a missing Is Unique. Local tests cover them.
- A cron that calls the check, real phones, a screen reader, the CSV files in Excel, Production, and other data centres.
