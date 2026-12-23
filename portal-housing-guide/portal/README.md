# Veteran Housing Dashboard

The dashboard has a charity directory, a personal profile, requests/answers with elapsed days and deadlines, housing-cost planning, the HUD-VASH timeline, housing candidates, and the assistance ledger.

Run with Node 22.13 or newer from this folder:

```powershell
npm.cmd install
npm.cmd start
```

Open http://localhost:4318/dashboard.html. Without authentication configuration, the site explicitly offers a device-only workspace. It does not create a login or pretend to verify a fingerprint, password, Google account, or phone number.

## Activate Authentication

Use a Clerk application. Configure the values named in `.env.example` in a local, untracked `.env`, or use your host's secret settings. Never send the secret key in chat or include it in browser files. The browser receives only the publishable key and Frontend API hostname. Session tokens are verified using the official Clerk backend SDK; database ownership comes exclusively from the verified user ID.

In the Clerk application settings:

1. Enable passwords and a sign-up identifier (email or phone). Enable phone verification and SMS recovery for password accounts; require or prompt each user to add and verify a recovery number.
2. Enable the Google OAuth connection. Configure production Google credentials, authorized origins and redirect URLs using Clerk's setup instructions.
3. Enable passkeys. Clerk users enroll a passkey after initial signup; the device can offer fingerprint, face recognition, or PIN. The website never reads fingerprint data. Bind enrollment to the final HTTPS domain.
4. Configure the SMS allowlist and production plan. Clerk's production phone authentication and passkeys require a paid plan. No subscription or SMS billing was activated here.
5. Set `APP_ORIGIN` to the exact deployed HTTPS origin. Keep the account on HTTPS and add that origin to provider settings.
6. Place SQLite on persistent storage, set `HOUSING_DB_PATH`, protect server secrets, and maintain encrypted, access-controlled database backups. Multi-instance hosting needs a shared database instead of independent SQLite files.

Prebuilt Clerk sign-in, sign-up, and account-security components handle enabled providers and recovery. The phone recovery method must be enabled and tested in your own configured application; it is not enabled merely by deploying these source files.

## Records and Migration

Signed-in records are stored in SQLite under the verified Clerk user ID. Every update requires a session token and uses a revision check; concurrent updates return a conflict instead of overwriting another device. Device-only records are not silently imported into an account.

Export the older guide's tracker backup, then restore it on the signed-in guide spending page if you want to associate those records with that account. The dashboard backup additionally includes profile and request history. Keep backups private. The old personal contact/cost HTML remains local and is deliberately excluded from this multi-user server's public file allowlist.

## Verification

```powershell
npm.cmd test
```

The tests cover per-user storage isolation, stale revision rejection, untrusted input, directory filters, record editing, dashboard overdue/elapsed-day logic, profile persistence, and disabled authentication without configuration. Actual Google OAuth, SMS delivery/recovery, and device passkeys still need testing after provider activation on the final domain.

References: [Clerk JavaScript](https://clerk.com/docs/js-frontend/getting-started/quickstart), [authentication options](https://clerk.com/docs/guides/configure/auth-strategies/sign-up-sign-in-options), [production setup](https://clerk.com/docs/guides/development/deployment/production).
