#!/bin/sh
# Saves a copy of the database in backups/ and keeps the newest 14. Copy them to another machine as well.
set -eu
cd "$(dirname "$0")/.."; umask 077; mkdir -p backups
file="backups/hotel-$(date +%Y%m%d-%H%M%S).sql"
docker compose exec -T db sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD exec mysqldump -uroot --single-transaction --no-tablespaces hotel' > "$file.part"
gzip "$file.part"; mv "$file.part.gz" "$file.gz"; echo "Saved $file.gz"
ls -1t backups/hotel-*.sql.gz | tail -n +15 | xargs -r rm --
