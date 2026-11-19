#!/bin/sh
# Restart one or more services with the image already loaded on this server:
#   deploy.sh web | deploy.sh api admin | deploy.sh (all).
# GitHub Actions sends the new image over SSH (docker load) and then runs this; safe by hand too.
set -eu
cd /opt/delisoy
services="${*:-api web admin}"
docker compose up -d --remove-orphans $services
docker image prune -f >/dev/null
for i in $(seq 1 30); do
  if curl -fsS -m 5 -o /dev/null http://127.0.0.1:3010/api/event &&
     curl -fsS -m 5 -o /dev/null http://127.0.0.1:3020/; then
    echo "deploy ok: $services"
    exit 0
  fi
  sleep 3
done
echo "deploy finished but health check failed" >&2
docker compose ps
exit 1
