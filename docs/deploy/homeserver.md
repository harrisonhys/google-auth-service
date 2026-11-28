# Deploy ke homeserver (Docker + Cloudflare Tunnel)

Lokasi di server: `~/services/google-auth-service/` berisi `app/` (source), `docker-compose.yml`, `.env` (chmod 600, tidak ada di repo), `backups/`.
Container hanya listen di `127.0.0.1:3020`; akses publik lewat Cloudflare Tunnel ke `https://googleservice.nxt.my.id`.

## Deploy / update

```bash
# dari folder proyek di laptop
COPYFILE_DISABLE=1 tar --exclude=node_modules --exclude=dist --exclude=data --exclude=backups --exclude=.git \
  --exclude='.env' --exclude='.env.*' --exclude='*.sqlite*' --exclude=.DS_Store -czf - . \
  | ssh ssh.nxt.my.id 'tar -xzf - -C ~/services/google-auth-service/app'
ssh ssh.nxt.my.id 'cd ~/services/google-auth-service && docker compose build && docker compose up -d'
```

Build menjalankan `bun test` di dalam image; build gagal bila ada test yang gagal. Data ada di volume `google-auth-service_auth-data` dan tidak tersentuh saat update.

## Cloudflare Tunnel

1. Tambahkan di `/etc/cloudflared/config.yml` sebelum rule `http_status:404` (butuh sudo):
   ```yaml
   - hostname: googleservice.nxt.my.id
     service: http://localhost:3020
   ```
2. `sudo systemctl restart cloudflared`
3. DNS (Cloudflare, proxied): CNAME `googleservice` ke `<tunnel-id>.cfargotunnel.com`.
   Bila tunnel dikelola dari dashboard, tambahkan public hostname di sana.

`TRUST_PROXY=1` benar selama port hanya bisa dijangkau cloudflared (bind loopback).

## Operasional

Cron user `hari`: backup 02:30 dan cleanup 03:00 (`docker exec google-auth-service auth-service backup|cleanup`), log di `ops.log`. Backup di `~/services/google-auth-service/backups` (disk yang sama dengan database; salin ke penyimpanan lain untuk perlindungan kehilangan disk).

```bash
docker logs -f google-auth-service
docker exec google-auth-service auth-service backup
ENABLE_DOCS=true di .env lalu `docker compose up -d` untuk menyalakan /docs
```
