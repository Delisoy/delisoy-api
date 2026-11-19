#!/bin/sh
# Runs every minute from cron. Docker already restarts crashed containers and autoheal restarts
# unhealthy ones; this catches the rest (stopped containers, wedged processes) from the outside.
# Customer path (web -> api -> db) and admin are checked and repaired separately, so an admin
# problem never restarts the shop.
cd /opt/delisoy || exit 0
log() { echo "$(date '+%F %T') $*" >> watchdog.log; }
shop() { curl -fsS -m 8 -o /dev/null http://127.0.0.1:3010/api/event; }
admin() { curl -fsS -m 8 -o /dev/null http://127.0.0.1:3020/; }

repair() { # $1 = check function, rest = services to repair
  check="$1"; shift
  $check && return 0
  sleep 20
  $check && return 0
  log "$check check failed; starting $*"
  docker compose up -d "$@" >> watchdog.log 2>&1
  sleep 30
  $check && { log "$check recovered after up -d"; return 0; }
  docker compose restart "$@" >> watchdog.log 2>&1
  log "$check: restarted $*"
}

repair shop db api web
repair admin admin
