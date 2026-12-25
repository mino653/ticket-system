#!/bin/sh
# Puts a backup back, replacing everything in the database: ./deploy/restore.sh backups/hotel-....sql.gz
set -eu
file=$(realpath "${1:?Which backup? For example backups/hotel-20260101-030000.sql.gz}"); gzip -t "$file"
cd "$(dirname "$0")/.."
printf 'This replaces ALL current tickets, guests and staff accounts with the backup. Type yes to continue: '; read -r ok; [ "$ok" = yes ] || exit 1
docker compose stop app
{ echo 'DROP DATABASE hotel; CREATE DATABASE hotel; USE hotel;'; gunzip -c "$file"; } | docker compose exec -T db sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD exec mysql -uroot'
docker compose start app; echo "Restored."
