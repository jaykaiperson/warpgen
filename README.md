# fortochka

Генератор одноразовых AmneziaWG-конфигов. Живой инстанс: [fortochka.jaykai.ch](https://fortochka.jaykai.ch).

Сервер регистрирует свежий клиент через внутренний API `api.cloudflareclient.com/v0a2158/reg`, собирает AmneziaWG `.conf` (junk + I1) и Clash YAML, отдаёт QR. Приватные ключи существуют только в ответе запроса: процесс их не пишет на диск и не логирует тела.

Это не свой VPN-выход. Дата-плейн — инфраструктура WARP. Сайт — только регистратор и сборщик конфига.

Лицензия: можно форкать и менять, только некоммерчески.

## Архитектура

```
браузер                         Node 22
  Next.js 15 (web/)               Express (backend/src/server.js)
    static export → web/out  ──►  GET  /*          web/out
    POST /api/generate       ──►  POST /api/generate
                                  GET  /healthz
                                       │
                                       ├─ X25519 keypair
                                       ├─ POST/PATCH /v0a2158/reg  (TLS 1.2 only)
                                       ├─ junk + I1, random ingress
                                       └─ .conf / Clash / QR
```

Один процесс отдаёт и UI, и API (same-origin, без CORS). Перед процессом обычно стоит Caddy → `127.0.0.1:8080`.

| путь | роль |
|---|---|
| `web/` | исходники UI. Править его, не `web/out/` |
| `web/out/` | `next build` (`output: 'export'`). Без `index.html` бэкенд не стартует |
| `backend/src/` | Express + регистрация + сборка конфигов |
| `backend/test/` | `node --test` |
| `backend/data/` | локальные секреты (gitignore). Сюда не коммитить |

## Как собирается конфиг

`POST /api/generate` `{ family: "ipv4" \| "ipv6", junk?: boolean, preset?: string }`

1. Свежая X25519-пара (`crypto.js`). Повтор ключа даёт 401 — одна повторная попытка с новой парой.
2. `warp.js`: `POST /v0a2158/reg`, затем `PATCH { warp_enabled: true }`. TLS строго 1.2, заголовки как у официального клиента (`okhttp`, `CF-Client-Version`). Сокет только IPv4 (`family: 4`) — AAAA у API есть, но на части сетей до него нет маршрута, и Node иначе зависает на v6.
3. `config.client_id` — 3 байта `reserved`, не UUID регистрации. В Amnezia `.conf` поле `Reserved` не пишется (клиент его отвергает). В Clash YAML оно есть: `reserved: [a, b, c]`.
4. `randomize.js` выбирает ingress из пула IPv4 (162.159.192/195, 188.114.96–99), порт (в основном 2408, реже 4500/NAT-T), MTU, один DNS. IPv6-эндпоинты (`2606:4700:d0::a29f:…`) с типичной RU-линии handshake не поднимают; кнопка «IPv6» на сайте меняет предпочтение клиента, эндпоинт всё равно IPv4. IPv6 data-plane идёт уже внутри туннеля.
5. Junk (`Jc`/`Jmin`/`Jmax`, `S1–S4=0`, `H1–H4=1..4`) + `I1` — случайный QUIC Initial (`cps.js`). Без junk чистый WireGuard на части операторов режется DPI. `I1` имеет смысл только вместе с junk.
6. Если прямой TLS до API не проходит (`WARP_NETWORK`), `bootstrap.js` повторяет регистрацию через транспортный туннель из `backend/data/bootstrap.conf`. Это обход SNI-фильтра до API, не пользовательский роут.

Очередь: concurrency 2, таймаут ожидания 10 с. Лимит: 10 запросов/мин с IP, 30 глобально (`RATE_LIMIT_PER_IP` / `RATE_LIMIT_GLOBAL`).

Ответ: `config` (AmneziaWG), `plainConfig` (сток WireGuard без junk), `clashConfig`, `qr_data_uris.*`, `vpn_uri`. QR кодирует **сырой текст конфига**. Сканер Amnezia отвергает `vpn://` в QR; `vpn://` — zlib+base64 JSON для deep link, в UI сейчас не отдаётся.

Лимит QR v40-L ≈ 2953 байта. Слишком длинный `addressV6`+I1 → 422, не 500.

## UI

Next 15, React 19, static export. Шрифты: Keleti (слово «форточка»), Jost (остальное).

Перед генерацией `web/lib/netcheck.js` параллельно бьёт в `ipv4.icanhazip.com`, `ipv6.icanhazip.com` и STUN. Семья выбирается так: если UDP не режется и есть IPv4 — IPv4 со звездой; иначе IPv6 (IPv4 disabled); иначе генерация блокируется.

Конфиг кладётся в `localStorage` (`fortochka_awg`). Старый ключ `warpgen_awg` ещё читается.

`next dev` (порт 3000) проксирует `/api/*` на `127.0.0.1:8080`. В production rewrite нет — export статический.

## Разработка

Node.js ≥ 22.

```bash
# UI, HMR
cd web && npm i && npm run dev          # http://127.0.0.1:3000

# API (второй терминал)
cd backend && cp .env.example .env && npm i && npm start
```

```bash
cd backend && npm test
cd web && npm run build                 # → web/out
cd ../backend && npm start              # отдаёт web/out на :8080
```

Статика с `Cache-Control: max-age=0` (иначе после деплоя браузер держит старый JS сутками). Заголовки: `X-Frame-Options: DENY`, `CSP frame-ancestors 'none'`, HSTS без `includeSubDomains`.

Не коммитить `.env`, `backend/data/`, приватные ключи, `cfat_`-токены.

## Тесты

Инварианты `.conf` (порядок Jc→Jmin→Jmax→S→H, отсутствие `Reserved`, S/H = stock WG), Clash `reserved`, разбор регистрации, rate limit, `vpn://` round-trip. Запуск: `cd backend && npm test`.
