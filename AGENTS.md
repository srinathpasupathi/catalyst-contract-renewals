# For coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

Contract register with notice dates on Catalyst by Zoho. One Advanced I/O function that also serves the page, three Data Store tables.

## Layout

- `functions/contracts_api/settings.json`: team name, time zone, kinds, reminder steps
- `functions/contracts_api/lib/terms.js`: terms, last day for notice, state of a contract. Pure functions
- `functions/contracts_api/lib/days.js`: days in the time zone of the business. Pure functions
- `functions/contracts_api/lib/contracts.js`: use cases. `change()` is the way to change a contract, `importCsv()` adds first rows
- `functions/contracts_api/lib/csv.js`: reads CSV, and writes cells that are safe in a spreadsheet
- `functions/contracts_api/lib/people.js`: access keys, admin key, list of people
- `functions/contracts_api/lib/store.js`: the only file with Catalyst SDK calls
- `functions/contracts_api/lib/app.js`: routes, body parsing, error answers
- `functions/contracts_api/page/`: the page, put into one HTML answer by `lib/page.js`
- `dev/`: fake Catalyst API, local server, key maker. Never deployed

## Commands

- `npm run setup`, then `npm test`
- `npm run dev`: local app with made-up data on `http://127.0.0.1:3000`
- `npm run key`: a new admin key and its hash
- `catalyst deploy --only functions:contracts_api`: ask the user first

## Catalyst facts this code relies on

- Use `@zcatalyst/auth` 1.0.1 and `@zcatalyst/datastore` 1.0.0, exact versions, Node 22 or later, stack `node24`.
- Pass `scope` to every `zcAuth.init`. Always pass the app to the service class, so calls run with the scope you chose.
- `executeZCQLQuery` is a method of `Datastore` and returns rows wrapped as `{ TableName: { ... } }`. Numbers come back as text.
- Failed calls reject with a plain object `{ statusCode, code, message }`. Never log the whole object.
- The SDK repeats a request after a connection error, so an insert can report a duplicate of itself. Compare `row_token`.
- A missing table and a missing row both give `INVALID_ID`.
- A conditional UPDATE is not a lock. Use an insert into a unique column.
- ZCQL `=` ignores upper and lower case, unique columns do not. IDs are lower case only for that reason.
- `LIMIT offset,count` counts from 1 and gives at most 300 rows by default. ROWID order is not insertion order.
- By default, a table takes two unique VarChar columns. `ContractPeople` uses both.

## Do not change

- `event_key` stays unique, and stays contract ID and number. All changes of a contract use the same numbers.
- The checks inside the functions given to `change()` must run again after a lost race. Do not move them out.
- A decision without `end`, an edit without `details` and a withdrawal without `decisionNo` must stay impossible.
- Count terms from the first end date, never from the term before. If a month is too short, take the earlier day.
- "Today" always comes from `settings.zone`, never from the server or the browser.
- Rows are never deleted. The only update is `row_state`, from `live` to `old`.
- A robot key may only run the check.
- Text from people goes into the page with `textContent`. CSV cells go through `csvCell()`.
- Do not claim a live test in README.md unless it ran on a live project.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
