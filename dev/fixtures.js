'use strict';
// The tables from the README.
const TABLES = {
  ContractPeople: {
    person_id: { unique: true, max: 30 }, person_name: { max: 100 }, person_role: { max: 10 }, key_hash: { unique: true, max: 64 }, person_state: { max: 10 },
  },
  ContractEvents: {
    event_key: { unique: true, max: 60 }, contract_id: { max: 40 }, event_no: { int: true }, row_token: { max: 36 }, row_state: { max: 10 }, event_kind: { max: 10 },
    contract_status: { max: 10 }, contract_name: { max: 100 }, partner_name: { max: 100 }, contract_kind: { max: 40 }, end_on: { max: 10 }, notice_count: { int: true },
    notice_unit: { max: 10 }, renew_months: { int: true }, decision: { max: 12 }, decided_end: { max: 10 }, decision_no: { int: true }, details_no: { int: true },
    note_text: { max: 10000 }, actor_id: { max: 30 }, client_key: { max: 36 }, created_ms: { int: true },
  },
  ContractReminders: {
    reminder_key: { unique: true, max: 60 }, contract_id: { max: 40 }, last_day_no: { int: true }, step_days: { int: true }, created_ms: { int: true },
  },
};

module.exports = { TABLES };
