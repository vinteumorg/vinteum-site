# exe.dev production VM runbook

Merging to `main` deploys the site, but does not activate donations. Keep `DONATIONS_ENABLED=false` and `DONATIONS_ALLOW_LIVE=false` through merge and preparation. Run these commands only as part of an authorized production rollout.

## Prepare

1. Confirm the app runs as `exedev` from `/home/exedev/vinteum-site`, with its production environment in `/home/exedev/vinteum-site/.env.local`. Restrict that file to the app user and mode `0600`; do not print or commit its contents. Preserve the existing Resend API key and FROM/TO settings. `DONATIONS_MAJOR_GIFTS_TO_EMAIL` is independent of those settings and is required if major-gift submission is enabled.
   Keep keys and signing secrets out of `NEXT_PUBLIC_` and `next.config.ts`. The public donations config API returns Stripe's publishable key, never its restricted key or signing secret.
2. On the production VM, PostgreSQL 16 already listens on loopback `127.0.0.1:5432` with a dedicated `vinteum_donations` database and login. Copy the `DONATIONS_DATABASE_URL` entry from the private `~/.config/vinteum/donations-db.env` into `.env.local` without printing it. The `vinteum-donations-backup.timer` runs nightly at 03:30 UTC (seven daily and four weekly compressed snapshots in `/var/backups/vinteum-donations`). The empty baseline has been restored successfully. After migration, run another backup and verify a restore into a separate database before activation. These copies are local and do not cover loss of the VM.
3. Set the required origins, token and admin secrets and processor credentials privately, following [configuration](donations.md#configuration). Keep both rollout flags false. Leave `DONATIONS_TRUST_PROXY=false`: exe.dev replacement of `X-Real-IP` has not been verified, so the limiter uses a shared bucket. For the first launch set `BTCPAY_MANUAL_PLEDGES=false` and leave `BTCPAY_MONTHLY_OFFERING_ID` and `BTCPAY_MONTHLY_PLANS` blank; see [BTCPay](donations-production-btcpay.md).
4. After the approved merge has deployed, an authorized operator runs the migration as `exedev` from the app directory:

   ```sh
   cd /home/exedev/vinteum-site
   NODE_ENV=production node scripts/donations.mjs migrate
   ```

   The CLI loads the Next.js production environment directly; do not shell-source `.env.local`.

## Jobs and checks

From the app directory, an authorized operator installs the fixed-path systemd units:

```sh
sudo ./deploy/donations/install-jobs-timer.sh
```

The installer runs a smoke tick before enabling the timer. The restricted service runs the local Node CLI as `exedev` against the migrated database, using the app environment; no cron HTTP secret is needed. Check `systemctl status vinteum-donations-jobs.timer` and `journalctl -u vinteum-donations-jobs.service` for successful execution, and establish alerting for failures. Do not expose secrets in logs.

With the flags still false, check the deployed site and public configuration, HTTPS admin access, database connectivity, webhooks, backups and jobs. Complete the sandbox, email, major-gift and other outstanding checks in [verification](donations-verification.md); a passing build or mocked test is not a live payment. Obtain explicit owner authorization before setting both flags true for a controlled, small live payment; verify the processor record, signed webhook, database state and email before announcing.

## Rollback

Set `DONATIONS_ENABLED=false` and restart the site service to restore Geyser and stop new intake. Retain database, backups, processor credentials, origins and token secret; keep signed webhooks, donor management and reconciliation working for existing payments. Investigate and monitor the jobs and processor state rather than deleting records or credentials.
