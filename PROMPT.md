# Setup prompt

Open this folder in Claude Code, Codex or Cursor on a machine with Node 24 and the Catalyst CLI, and paste this:

```text
Set up this contract register in my own Catalyst by Zoho project. Read README.md and AGENTS.md first.

1. Check that Node is version 22 or later, that the Catalyst CLI is installed and that I am logged in. If not, tell me what to run.
2. Ask me what I want to track. If I also want to draft, approve or sign contracts, show me "When a finished product is the better choice" in README.md first.
3. Run npm run setup and npm test. Stop if a test fails. Then start npm run dev and let me try it with made-up data.
4. Ask me for the team name, the time zone, the kinds and the reminder steps, and change functions/contracts_api/settings.json.
5. Show me my Catalyst projects and ask which one to use. Do not pick one yourself. Run catalyst init for it and keep the existing catalyst.json.
6. Create the three tables exactly as in README.md. If you cannot create tables, give me the steps for the console and wait. Check with me that person_id, key_hash, event_key and reminder_key are unique columns, and that App User has no permissions.
7. Copy catalyst-config.example.json to catalyst-config.json in the same folder. Tell me to run npm run key myself and to put the hash in. Do not ask me to paste a key into this chat, and do not commit this file.
8. Tell me what will be deployed and where, and ask me before you run: catalyst deploy --only functions:contracts_api
9. Give me the commands to add people, and a robot for the daily check. I run them myself, because the answers have keys in them.
10. Guide me through a daily cron that calls POST /api/check with the key of the robot.
11. Help me to turn my list of contracts into the CSV format of README.md. Do not guess an end date or a notice period: ask me.
```
