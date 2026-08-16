# warpgen

Минимальный генератор конфигов: **AmneziaWG / WireGuard** (WARP) и **VLESS** через Worker на аккаунте пользователя.

Сайт не хранит токены и ключи. Токен Cloudflare живёт только в HttpOnly-куке браузера.

## Запуск

```bash
cd backend
cp .env.example .env   # поправь значения
npm i
npm test
npm start              # 127.0.0.1:8080
```

Фронтенд — статика в `frontend/`, её отдаёт тот же процесс.

## OAuth «Войти через Cloudflare»

Без этого VLESS-вход не активен.

1. Cloudflare Dashboard → **Manage Account → OAuth clients** → создать public-клиент (PKCE, `token_endpoint_auth_method=none`).
2. Redirect URI: `https://<твой-домен>/oauth-callback`
3. Scopes: `workers-scripts.write workers-scripts.read account-settings.read offline_access`
4. Домен `client_uri` должен пройти DNS-верификацию (TXT `cloudflare_oauth_client_publisher=…`), затем visibility = **public**.
5. На сервере (systemd / `.env`):

```
CF_OAUTH_CLIENT_ID=<client_id из дашборда>
```

`client_id` — не секрет. Секрета у public-клиента нет.

Перезапусти процесс. Проверка: `GET /api/cf/oauth` должен вернуть `client_id` и `auth_url`, не `null`.

Не клади в репозиторий API-токены (`cfat_…`), `bootstrap.conf`, приватные ключи.

## Деплой

Прод за Caddy, процесс слушает `127.0.0.1:8080`.

```bash
rsync -az --delete backend/src/ user@host:/opt/warpgen/backend/src/
rsync -az --delete frontend/    user@host:/opt/warpgen/frontend/
ssh user@host 'sudo systemctl restart warpgen'
```

Либо `git pull` на сервере в `/opt/warpgen` (без `backend/data/` и `.env`).
