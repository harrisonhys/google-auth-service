# google-auth-service

Backend autentikasi Google untuk aplikasi Flutter. Bun + Express 5 + TypeScript + SQLite (`bun:sqlite`).
Production: `https://googleservice.nxt.my.id/api/v1` (kontrak: [docs/API_CONTRACT.md](docs/API_CONTRACT.md)).
Spesifikasi: [docs/TECHNICAL_SPEC.md](docs/TECHNICAL_SPEC.md). Dokumen lain: [API Contract](docs/API_CONTRACT.md), [Google Cloud](docs/google-cloud-setup.md), [Flutter](docs/flutter-integration.md). Swagger UI di `/docs` (spesifikasi: `/docs/openapi.json`).

## Menjalankan lokal

```bash
bun install
cp .env.example .env        # isi GOOGLE_WEB_CLIENT_ID dan JWT_SECRET (openssl rand -base64 48)
bun run dev                 # migrasi otomatis saat start
bun test
bun run typecheck
```

Bun memuat `.env` otomatis. Konfigurasi wajib yang tidak valid membuat proses berhenti dengan pesan jelas.

## Swagger / OpenAPI

Spesifikasi ditulis di `src/docs/openapi.ts` (ikut tertanam di binary) dan diuji agar sesuai dengan route dan katalog error. Buka `http://localhost:3000/docs`. Halaman memuat Swagger UI dari CDN (versi dipin, dengan SRI), jadi browser butuh akses internet. `/docs` aktif otomatis selain `NODE_ENV=production`; di production nyalakan dengan `ENABLE_DOCS=true` bila perlu.

## Subcommand operasional

Semua dijalankan lewat satu entrypoint (`bun src/cli/main.ts <cmd>` atau binary `auth-service <cmd>`):

| Perintah | Fungsi |
|---|---|
| `serve` (default) | Migrasi lalu jalankan server |
| `migrate` | Terapkan migrasi saja |
| `backup` | `VACUUM INTO` ke `$BACKUP_DIR` (default `./backups`), cek `integrity_check`, hapus backup > 7 hari |
| `cleanup` | Hapus sesi dan refresh token yang `expires_at`-nya lewat 7 hari |
| `healthcheck` | Exit 0/1 dari `/api/v1/health/live` (dipakai Docker `HEALTHCHECK`) |

Jadwalkan `backup` dan `cleanup` harian (cron/systemd timer). Simpan `BACKUP_DIR` di disk terpisah. Lakukan satu uji restore sebelum pilot.

## Build native dan Docker

```bash
bun run build:native                         # dist/auth-service
docker build -t auth-service .               # image Alpine, ~108 MB
docker run -d --read-only --tmpfs /tmp -v auth-data:/data -p 3000:3000 \
  -e GOOGLE_WEB_CLIENT_ID=... -e JWT_SECRET=... -e JWT_ISSUER=... -e JWT_AUDIENCE=... \
  auth-service
docker exec -e BACKUP_DIR=/data/backups <container> auth-service backup
```

Jalankan hanya satu container/proses per database. Database harus di disk lokal (bukan NFS).
Di balik reverse proxy (TLS di proxy), set `TRUST_PROXY=1` agar rate limit memakai IP klien.

## Contoh cURL

```bash
B=http://localhost:3000/api/v1
curl -s $B/auth/google  -H 'content-type: application/json' -d '{"id_token":"<google_id_token>","device_name":"Pixel 8"}'
curl -s $B/auth/me      -H "authorization: Bearer <access_token>"
curl -s $B/auth/refresh -H 'content-type: application/json' -d '{"refresh_token":"<refresh_token>"}'
curl -si $B/auth/logout -H 'content-type: application/json' -d '{"refresh_token":"<refresh_token>"}'   # 204
curl -s $B/health/ready
```
