#!/usr/bin/env bash
# create-oauth-client.sh — одноразовая регистрация публичного OAuth 2.0 клиента
# «Войти через Cloudflare» (PKCE, без секрета) на аккаунте warpgen.
#
# Нужен токен с ролью Super Administrator / Administrator / «OAuth Clients Write».
#
#   CF_ADMIN_TOKEN=... ./create-oauth-client.sh
#   ./create-oauth-client.sh <TOKEN>
#
# После создания клиент по умолчанию приватный. Для PKCE-входа «none» его надо
# сделать публичным, а для этого Cloudflare требует DNS-верификацию домена
# client URL (TXT-запись). Домен warpgen.jaykai.ch — зона jaykai.ch на этом же
# аккаунте, так что TXT можно добавить обычным токеном сайта (у него DNS edit):
# скрипт печатает нужную запись, а add-verification-txt ниже добавляет её.
set -euo pipefail

ACC="${CF_ACCOUNT_ID:-}"
TOKEN="${1:-${CF_ADMIN_TOKEN:-}}"
[ -n "$ACC" ] || { echo "ошибка: задай CF_ACCOUNT_ID (32 hex)"; exit 2; }
[ -n "$TOKEN" ] || { echo "ошибка: дай токен аргументом или в CF_ADMIN_TOKEN"; exit 2; }
API="https://api.cloudflare.com/client/v4/accounts/$ACC"

echo "== 1/3 создаю клиент (приватный) =="
CREATE=$(curl -s -X POST "$API/oauth_clients" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{
    "client_name": "warpgen",
    "grant_types": ["authorization_code", "refresh_token"],
    "redirect_uris": ["https://warpgen.jaykai.ch/oauth-callback"],
    "scopes": ["workers-scripts.write", "workers-scripts.read", "account-settings.read", "offline_access"],
    "response_types": ["code"],
    "token_endpoint_auth_method": "none",
    "client_uri": "https://warpgen.jaykai.ch/"
  }')
echo "$CREATE" | python3 -m json.tool 2>/dev/null || echo "$CREATE"
CLIENT=$(echo "$CREATE" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d.get('result',{}).get('client_id','') or '')" 2>/dev/null || true)
[ -n "$CLIENT" ] || { echo ">> создание не удалось — покажи вывод выше"; exit 1; }
echo ">> client_id: $CLIENT"

echo "== 2/3 делаю публичным (PKCE, token_endpoint_auth_method=none) =="
PUB=$(curl -s -X PATCH "$API/oauth_clients/$CLIENT" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"visibility": "public"}')
echo "$PUB" | python3 -m json.tool 2>/dev/null || echo "$PUB"

# Если CF попросил DNS-верификацию — печатаем запись, которую надо добавить
# (обычным токеном сайта: у него DNS edit на jaykai.ch)
VERIF=$(echo "$PUB" | python3 -c "
import sys,json
try: r=json.load(sys.stdin).get('result',{}) or {}
except: r={}
for k in ('verification_domain','verification_token','dns_txt','verification_record','pending_domain_verification'):
    if r.get(k) not in (None,''): print(k,'=',r[k])
" 2>/dev/null || true)
if [ -n "$VERIF" ]; then
  echo; echo ">> Cloudflare просит DNS-верификацию домена — добавь TXT на jaykai.ch:"
  echo "$VERIF"
  echo ">> (могу добавить сам токеном сайта — просто пришли этот вывод)"
fi

echo; echo "== 3/3 что вписать на сервере =="
echo "CF_OAUTH_CLIENT_ID=$CLIENT"
echo ">> добавь в systemd (Environment=) и перезапусти: systemctl restart warpgen"
