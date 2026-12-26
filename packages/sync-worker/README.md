# KFDX Sync Worker

Безкоштовний zero-knowledge сервер синхронізації на **Cloudflare Workers + KV** для всіх клієнтів KFDX (`UDX`, `RDX`, `UDX-TV`, `RDX-TV`, `UDX Mobile`, `RDX Mobile`).

Сервер **не бачить** закладок, історії чи назв фільмів — дані шифруються на клієнті (**ChaCha20 + HMAC-SHA256**) ключем, який ніколи не передається на сервер.

## Деплой у 2 команди

```bash
cd packages/sync-worker
npx wrangler kv namespace create SYNC_KV
```

Скопіюй отриманий `id` у [`wrangler.toml`](./wrangler.toml) (замість `REPLACE_WITH_KV_NAMESPACE_ID`) і задеплой:

```bash
npx wrangler deploy
```

Отриманий URL (наприклад, `https://kfdx-sync.<subdomain>.workers.dev`) встав у налаштуваннях додатка: **Синхронізація → Сервер**.

## API

| Метод | Шлях | Призначення |
| --- | --- | --- |
| `GET` | `/health` | Перевірка доступності |
| `GET` | `/sync/:roomId` | Отримати зашифрований зліпок (`roomId` = 64 hex SHA-256) |
| `PUT` | `/sync/:roomId` | Записати зашифрований зліпок (до 128 КБ, TTL 365 днів) |
| `POST` | `/pair` | Створити 6-символьну сесію сполучення (TTL 5 хв) |
| `PUT` | `/pair/:pairId` | Передати зашифрований код синхронізації (TTL 3 хв) |
| `GET` | `/pair/:pairId` | Одноразово забрати код (видаляється після читання) |

---

## English

Deploy the zero-knowledge Cloudflare Worker + KV sync backend in two commands:

1. `cd packages/sync-worker && npx wrangler kv namespace create SYNC_KV`
2. Paste the KV namespace `id` into `wrangler.toml`, then run `npx wrangler deploy`.

Enter the deployed `https://kfdx-sync.<subdomain>.workers.dev` URL in **Settings → Sync** inside any KFDX app.
