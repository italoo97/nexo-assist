#!/usr/bin/env bash
# Boots both services in production mode and checks they work together.
# No LLM key needed: it exercises auth, privacy, data and search, not the model.
set -euo pipefail

export TICKET_SERVICE_TOKEN="smoke-$(openssl rand -hex 16)"
export SESSION_SECRET="$(openssl rand -hex 32)"
export TICKET_SERVICE_URL="http://localhost:4000"
export LEGACY_FAILURE_RATE=0
# Exercise the local embedding model; set (even empty) vars win over the .env file.
export EMBEDDINGS=local HF_TOKEN="" GOOGLE_API_KEY="" ANTHROPIC_API_KEY="" OPENROUTER_API_KEY=""
export TICKET_PGLITE_DIR="$(mktemp -d)/tickets" WEB_PGLITE_DIR="$(mktemp -d)/web"
LOG="$(mktemp)"

pnpm start >"$LOG" 2>&1 &
APP=$!
trap 'kill $APP 2>/dev/null; pkill -P $APP 2>/dev/null || true' EXIT

fail() { echo "❌ $1"; echo "--- app log ---"; tail -50 "$LOG"; exit 1; }
wait_for() { for _ in $(seq 1 120); do curl -sf -o /dev/null "$1" && return 0; sleep 2; done; fail "$1 did not come up"; }
expect() { # expect <description> <expected> <actual>
  [[ "$2" == "$3" ]] && echo "✅ $1" || fail "$1: expected '$2', got '$3'"
}

wait_for http://localhost:4000/health
wait_for http://localhost:3000/api/health
# The service opens its port first and indexes the help center in the background.
for _ in $(seq 1 120); do curl -s http://localhost:4000/health | grep -q '"helpCenter":"ready"' && break; sleep 2; done

AUTH=(-H "authorization: Bearer $TICKET_SERVICE_TOKEN")
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

expect "web: health check answers"             200 "$(status http://localhost:3000/api/health)"
expect "tickets: help center indexed"          ready "$(curl -s http://localhost:4000/health | node -p 'JSON.parse(require("fs").readFileSync(0)).helpCenter')"
expect "web: login page renders"                200 "$(status http://localhost:3000/login)"
expect "web: chat API rejects anonymous calls"  401 "$(status -X POST -H 'content-type: application/json' -d '{"text":"oi"}' http://localhost:3000/api/chat)"
expect "web: chat page redirects to login"      307 "$(status http://localhost:3000/)"
expect "web: console redirects to login"        307 "$(status http://localhost:3000/console)"
expect "web: chat event stream needs a session"  401 "$(status -m 5 http://localhost:3000/api/conversation/events)"
expect "web: console event stream needs a session" 401 "$(status -m 5 http://localhost:3000/api/console/events)"
expect "tickets: rejects calls without token"   401 "$(status http://localhost:4000/tickets)"
expect "tickets: employee sees own tickets"     5   "$(curl -s "${AUTH[@]}" -H 'x-actor-id: e-ana' http://localhost:4000/tickets | node -p 'JSON.parse(require("fs").readFileSync(0)).length')"
expect "tickets: other employee's ticket is 404" 404 "$(status "${AUTH[@]}" -H 'x-actor-id: e-ana' http://localhost:4000/tickets/INC-20330)"
expect "tickets: analyst can read it"           200 "$(status "${AUTH[@]}" -H 'x-actor-id: a-rafael' http://localhost:4000/tickets/INC-20330)"
expect "search: VPN error 809 finds its article" kb-vpn-809 "$(curl -s -G "${AUTH[@]}" -H 'x-actor-id: e-ana' --data-urlencode 'q=meu notebook não conecta na VPN, erro 809' http://localhost:4000/kb/search | node -p 'JSON.parse(require("fs").readFileSync(0))[0].id')"

echo "🎉 smoke test passed"
