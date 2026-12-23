# TMG Veterans Ledger

Unpublished local review build. Use fictional records until production preparation is complete. This is a functional local application, not a deployed service or the complete production platform.

## Open locally

Requirements: Python 3.11+ and the `cryptography` package. The current computer already has both.

From this folder:

```powershell
python -m pip install -r requirements.txt
python server.py
```

Open **http://127.0.0.1:8765**. Alternatively, run `Start-Ledger.ps1`. Keep its terminal running; Ctrl+C stops the app. The server binds only to this computer. Use the exact 127.0.0.1 address rather than localhost because request hosts and origins are checked.

Create a fictional account, save the recovery code, add an entry, attach a sample document, record a response, prepare a letter, and update housing progress. To test sharing, create a second account, then grant that username selected entry text from the first account's Permissions screen. Sign into the second account to view it. No seeded users or passwords exist.

## Files

- `server.py`: Python HTTP service, SQLite persistence, authentication, encrypted records, permissions, and exports.
- `static/`: responsive interface; no third-party scripts, fonts, trackers, or CDN dependencies.
- `test_ledger.py`: isolated HTTP integration test with temporary fictional accounts and data.
- `REVISED-DESIGN.md`: revised product specification and release boundaries.
- `REVIEW-STATUS.md`: validation results and remaining work.

Runtime data is created in `runtime/`. Do not distribute that folder. Keep the database and encryption key together in a protected location; loss of the key makes records unreadable. They are ignored by Git. This local key arrangement does not protect against an attacker who can read the whole computer.

## Checks

```powershell
python test_ledger.py
node --check static/app.js
python -m py_compile server.py
```

The test uses a temporary workspace directory and an ephemeral loopback port, then removes its own data. It does not access the normal runtime database. It requires permission to connect to local loopback.

## Publication

Nothing has been published or registered with hosting. The current Python server is for local review. Production hosting and service integrations need further work as listed in the revised design. Owner approval is required before publication.
