#!/bin/sh
# Run as root after migration on the Vinteum exe.dev VM.
set -eu
[ "$#" -eq 0 ] || { echo "usage: install-jobs-timer.sh" >&2; exit 2; }
[ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }
HERE=$(cd "$(dirname "$0")" && pwd)
APP_DIR=/home/exedev/vinteum-site
ENV_FILE=$APP_DIR/.env.local
[ "$HERE" = "$APP_DIR/deploy/donations" ] || { echo "run from the deployed checkout" >&2; exit 1; }
[ ! -L "$ENV_FILE" ] &&
  [ "$(stat -c '%U:%a' "$ENV_FILE")" = exedev:600 ] ||
  { echo "expected $ENV_FILE owned by exedev with mode 0600" >&2; exit 1; }

systemd-analyze verify "$HERE/vinteum-donations-jobs.service" "$HERE/vinteum-donations-jobs.timer"
install -m 644 "$HERE/vinteum-donations-jobs.service" "$HERE/vinteum-donations-jobs.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl start vinteum-donations-jobs.service
systemctl enable --now vinteum-donations-jobs.timer
systemctl list-timers vinteum-donations-jobs.timer --no-pager
