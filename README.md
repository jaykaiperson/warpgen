# fortochka

Бесплатный VPN, чтобы открыть Инстаграм.

Сайт: [fortochka.jaykai.ch](https://fortochka.jaykai.ch)

Ключи не храним. Конфиг живёт только у тебя.

## Запуск

Нужен Node.js 22+.

Сайт с автообновлением:

```bash
cd web
npm install
npm run dev
```

Открой http://127.0.0.1:3000

Чтобы работала кнопка «Получить VPN», во втором терминале:

```bash
cd backend
cp .env.example .env
npm install
npm start
```

Бэкенд слушает `127.0.0.1:8080`. Во время `npm run dev` запросы `/api/*` уходят туда сами.

## Сборка

```bash
cd web && npm install && npm run build
cd ../backend && npm install && npm test && npm start
```

`npm start` отдаёт собранный `web/out`. Без этой папки бэкенд не стартует.

Исходники интерфейса — `web/` (не `web/out/`).

Не клади в репозиторий `.env`, `backend/data/` и приватные ключи.
