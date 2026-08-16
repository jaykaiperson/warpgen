#!/usr/bin/env bash
# Diagnostic for 403/401/429 from the CF reg API.
# Usage: warp-reg-probe.sh <public_key_base64>
set -euo pipefail

KEY="${1:?usage: warp-reg-probe.sh <public_key_base64>}"
TOS="$(date -u -Iseconds | sed 's/+00:00/Z/')"
BODY="{\"key\":\"$KEY\",\"install_id\":\"\",\"fcm_token\":\"\",\"tos\":\"$TOS\",\"model\":\"PC\",\"serial_number\":\"\",\"locale\":\"en_US\"}"

echo "== request"
echo "body  $BODY"
echo "tls   1.2 (pinned both sides)"

curl -sS -o /tmp/warp-probe.json \
  -w "http=%{http_code} time=%{time_total}s\n" \
  --tlsv1.2 --tls-max 1.2 \
  -H 'CF-Client-Version: a-6.10-1913' \
  -H 'User-Agent: okhttp/4.9.3' \
  -H 'Content-Type: application/json' \
  -d "$BODY" \
  https://api.cloudflareclient.com/v0a2158/reg

echo "== response body (first 600 bytes)"
head -c 600 /tmp/warp-probe.json
echo
