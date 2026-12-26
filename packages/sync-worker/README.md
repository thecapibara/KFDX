# KFDX Sync Worker (Cloudflare D1)

Безкоштовний zero-knowledge сервер синхронізації на **Cloudflare Workers + D1 (SQLite)** для всіх клієнтів KFDX (`UDX`, `RDX`, `UDX-TV`, `RDX-TV`, `UDX Mobile`, `RDX Mobile`).

- Ліміти безкоштовного тарифу D1: **`5 000 000` читань/день** і **`100 000` записів/день** (у 100× більше, ніж у KV).
- Сервер **не бачить** закладок, історії чи назв фільмів — дані шифруються на клієнті (**ChaCha20 + HMAC-SHA256**) ключем, який ніколи не передається на сервер.

## Деплой (self-hosted)

```bash
cd packages/sync-worker
npx wrangler d1 create kfdx-sync
cp wrangler.toml wrangler.local.toml
# встав отриманий database_id у wrangler.local.toml (він у .gitignore)
npx wrangler d1 execute kfdx-sync --remote --file=schema.sql --config=wrangler.local.toml
npx wrangler deploy --config=wrangler.local.toml
```

Отриманий URL (`https://kfdx-sync.<subdomain>.workers.dev`) можна:
- задати в GitHub Actions Secret **`KFDX_SYNC_URL`** (тоді всі релізні білди отримають його автоматично через `VITE_KFDX_SYNC_URL`),
- або ввести вручну в налаштуваннях додатка: **Синхронізація → URL сервера**.

## API

| Метод | Шлях | Призначення |
| --- | --- | --- |
| `GET` | `/health` | Перевірка доступності (`storage: "d1"`) |
| `GET` | `/sync/:roomId` | Отримати зашифрований зліпок (`roomId` = 64 hex SHA-256) |
| `PUT` | `/sync/:roomId` | Записати валідний зашифрований конверт (до 128 КБ) |
| `POST` | `/pair` | Створити 6-символьну сесію сполучення (TTL 5 хв) |
| `PUT` | `/pair/:pairId` | Передати зашифрований код синхронізації (TTL 3 хв) |
| `GET` | `/pair/:pairId` | Одноразово забрати код (видаляється після читання) |

---

## English

Deploy the zero-knowledge Cloudflare Worker + D1 (SQLite) sync backend:

1. `cd packages/sync-worker && npx wrangler d1 create kfdx-sync`
2. `cp wrangler.toml wrangler.local.toml` and paste the returned `database_id` (gitignored).
3. `npx wrangler d1 execute kfdx-sync --remote --file=schema.sql --config=wrangler.local.toml`
4. `npx wrangler deploy --config=wrangler.local.toml`

Set the deployed URL as the **`KFDX_SYNC_URL`** repository secret for CI builds, or enter it in **Settings → Sync** in any KFDX app.
