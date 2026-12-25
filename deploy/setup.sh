#!/bin/sh
# First-time setup on your server: asks two questions, creates the passwords and starts everything.
set -eu
cd "$(dirname "$0")/.."
[ -e .env ] && { echo "Already set up (.env exists). To update or restart: docker compose up -d --build"; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Docker is not installed. See https://docs.docker.com/engine/install/"; exit 1; }
printf 'Web address, for example tickets.yourhotel.com: '; read -r site
printf '%s' "$site" | grep -Eq '^[A-Za-z0-9.-]+$' || { echo "Enter only the address, without https:// or slashes."; exit 1; }
printf 'Email for the first manager (GRM) account: '; read -r email
printf '%s' "$email" | grep -Eq '^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+$' || { echo "That email does not look right."; exit 1; }
secret() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }
password=$(secret 6)
umask 077
cat > .env <<EOF
SITE=$site
ADMIN_EMAIL=$email
DB_PASSWORD=$(secret 24)
DB_ROOT_PASSWORD=$(secret 24)
EOF
export ADMIN_PASSWORD="$password" # only needed for this first start, so it is not written to a file
if ! docker compose up -d --build --wait; then echo "Something did not start. See why with: docker compose logs"; echo "Once fixed, run: ADMIN_PASSWORD=$password docker compose up -d --build --wait"; exit 1; fi
unset ADMIN_PASSWORD
docker compose up -d --wait app >/dev/null 2>&1 # start again without the first password in the container
echo
echo "Running."
echo "  Staff page:  https://$site/staff"
echo "  Guest page:  https://$site/guest"
echo "  Sign in as:  $email"
echo "  Password:    $password   (change it after signing in, from the menu under your name)"
