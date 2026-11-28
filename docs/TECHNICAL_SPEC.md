# Spesifikasi Teknis — Google Auth Service

Dokumen ini menurunkan PRD "Google Authentication Backend untuk Flutter" v1.0 menjadi rancangan implementasi. Nomor FR/AC merujuk ke PRD.

Keputusan yang bukan bagian PRD ditandai **[Keputusan]** agar mudah ditinjau dan diubah.

---

## 1. Stack dan dependensi

| Kebutuhan | Pilihan | Alasan |
|---|---|---|
| Runtime | Bun (stable terbaru; pin versi di `.bun-version` dan image build), TypeScript strict, ESM | Diubah dari Node.js pada PRD. Bun menjalankan TS langsung dan bisa dikompilasi menjadi satu binary native |
| HTTP | Express 5.x | Error dari handler async diteruskan otomatis ke error handler |
| Driver SQLite | `bun:sqlite` bawaan Bun **[Keputusan]** | Tanpa dependensi native tambahan, ikut tertanam di binary hasil compile. Transaksi sinkron dengan `.immediate()`, WAL. Tidak punya Online Backup API; backup memakai `VACUUM INTO` (lihat 11.2) |
| Verifikasi Google | `google-auth-library` | Diwajibkan PRD (FR-01) |
| JWT app | `jose` **[Keputusan]** | HS256 dengan allowlist algoritma, validasi `iss`/`aud`/`exp`, error bertipe |
| Validasi | `zod` **[Keputusan]** | Schema `.strict()` menolak field tidak dikenal |
| Keamanan HTTP | `helmet`, `express-rate-limit` | Sesuai PRD |
| Logging | logger JSON ringan buatan sendiri di atas `console`, atau `pino` **[Keputusan]** | Log JSON terstruktur dengan redaksi. Tanpa `pino-http`; middleware request log ditulis sendiri agar dependensi minimal |
| Test | `bun test` + `fetch` ke `app.fetch`/server port acak **[Keputusan]** | Runner bawaan, tanpa `vitest`/`supertest` |
| Lint/format | `eslint`, `prettier` | |

Semua versi di-pin lewat `bun.lock`. `bun install --frozen-lockfile` dipakai di CI dan build image. Package manager adalah `bun`; tidak ada `package-lock.json`.

**Kompatibilitas Bun.** Express 5, `google-auth-library`, `jose`, `helmet`, `express-rate-limit`, dan `zod` harus lolos test suite di Bun. Uji awal (Bun 1.1.42, macOS arm64) menunjukkan `bun:sqlite` (WAL, `foreign_keys`, `transaction().immediate()`, `VACUUM INTO`), `jose` HS256, dan import `google-auth-library` berjalan, termasuk setelah `bun build --compile`. Belum diuji: Express 5 + middleware di atas, dan `google-auth-library.verifyIdToken` terhadap Google. Keduanya dicakup test integrasi di bagian 12; bila ada yang gagal di Bun, alternatif untuk HTTP layer adalah Hono (`Bun.serve`), dengan kontrak API tidak berubah.

## 2. Struktur proyek

```
google-auth-service/
├─ src/
│  ├─ index.ts                 # entrypoint: load config, buka DB, migrasi, listen, graceful shutdown
│  ├─ app.ts                   # createApp(deps) -> Express app (dipakai test)
│  ├─ config/env.ts            # parse + validasi env (zod), fail-fast
│  ├─ db/
│  │  ├─ connection.ts         # open DB + PRAGMA
│  │  ├─ migrate.ts            # runner migrasi
│  │  └─ migrations/0001_init.sql
│  ├─ modules/
│  │  ├─ auth/
│  │  │  ├─ auth.routes.ts
│  │  │  ├─ auth.controller.ts
│  │  │  ├─ auth.service.ts    # login, refresh, logout, getMe
│  │  │  ├─ auth.schemas.ts    # zod request schemas
│  │  │  └─ token.service.ts   # JWT sign/verify, refresh token generate/hash
│  │  ├─ google/
│  │  │  └─ google-verifier.ts # interface GoogleVerifier + implementasi google-auth-library
│  │  ├─ users/user.repository.ts
│  │  ├─ sessions/session.repository.ts
│  │  └─ health/health.routes.ts
│  ├─ middleware/
│  │  ├─ request-id.ts
│  │  ├─ require-auth.ts
│  │  ├─ rate-limit.ts
│  │  ├─ require-json.ts       # 415
│  │  ├─ no-store.ts
│  │  └─ error-handler.ts
│  ├─ lib/
│  │  ├─ errors.ts             # AppError + katalog kode
│  │  ├─ clock.ts              # interface Clock (injectable)
│  │  └─ serializers.ts        # row DB -> JSON API
│  └─ cli/
│     ├─ backup.ts             # subcommand: auth-service backup
│     ├─ cleanup.ts            # subcommand: auth-service cleanup
│     └─ main.ts               # dispatcher subcommand: serve (default) | migrate | backup | cleanup | healthcheck
├─ test/                       # integrasi + unit
├─ docs/                       # spec ini, API_CONTRACT.md, panduan Flutter, panduan Google Cloud
├─ .env.example
├─ package.json / tsconfig.json
├─ bunfig.toml
└─ Dockerfile + .dockerignore
```

Layering: route → controller (parse + serialize) → service (aturan bisnis, transaksi) → repository (SQL). Hanya repository yang menulis SQL.

### Dependency injection

`createApp({ config, db, googleVerifier, clock })`. Test menyuntikkan DB sementara, `GoogleVerifier` palsu, dan `Clock` terkontrol. Tidak ada endpoint atau flag bypass verifikasi di production (PRD bagian 14).

```ts
interface GoogleIdentity {
  sub: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  pictureUrl: string | null;
}
interface GoogleVerifier {
  // throws AppError GOOGLE_TOKEN_INVALID (401) atau AUTH_PROVIDER_UNAVAILABLE (503)
  verify(idToken: string): Promise<GoogleIdentity>;
}
interface Clock { nowSeconds(): number; }
```

## 3. Konfigurasi

Divalidasi saat start dengan zod. Gagal → log pesan jelas (tanpa nilai secret) dan `process.exit(1)`.

| Variabel | Aturan |
|---|---|
| `NODE_ENV` | `development` \| `production` \| `test` |
| `PORT` | integer, default 3000 |
| `DATABASE_PATH` | default `./data/auth.sqlite`; direktori dibuat bila belum ada |
| `GOOGLE_WEB_CLIENT_ID` | wajib; mendukung daftar dipisah koma sebagai allowlist audience |
| `JWT_SECRET` | wajib, minimal 32 byte (panjang string >= 32; disarankan base64 dari 32 byte acak). Tanpa default |
| `JWT_ISSUER` | wajib, string tidak kosong |
| `JWT_AUDIENCE` | wajib, string tidak kosong |
| `ACCESS_TOKEN_TTL_SECONDS` | integer > 0, default 900 |
| `REFRESH_TOKEN_TTL_DAYS` | integer > 0, default 30 |
| `AUTH_RATE_LIMIT_PER_MINUTE` | integer > 0, default 20 |
| `TRUST_PROXY` | default kosong (nonaktif). Nilai diteruskan ke `app.set('trust proxy', ...)`: jumlah hop (`1`), `loopback`, atau daftar CIDR. Nilai `true` ditolak di production **[Keputusan]** |
| `LOG_LEVEL` | default `info` **[Keputusan]** |

`.env.example` hanya berisi placeholder. `.env`, `data/`, `*.sqlite*` masuk `.gitignore` dan `.dockerignore`.

## 4. Database

### 4.1 Koneksi

Dibuka sekali per proses oleh `connection.ts`:

```
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = NORMAL;   -- [Keputusan] aman dengan WAL; durabilitas commit terakhir bisa hilang saat power loss, integritas tetap
```

Dibuka dengan `new Database(path, { create: true, strict: true })`. Satu koneksi tulis/baca per proses. Query `bun:sqlite` bersifat sinkron, sehingga operasi di dalam satu transaksi tidak berselang dengan request lain pada event loop yang sama. `BEGIN IMMEDIATE` tetap dipakai agar benar bila koneksi kedua muncul (CLI cleanup/backup) dan agar niat menulis eksplisit.

### 4.2 Migrasi

- File SQL berurut `NNNN_nama.sql` di `src/db/migrations/`. File ditanam ke binary lewat `import sql from './migrations/0001_init.sql' with { type: 'text' }` dan didaftarkan eksplisit dalam array berurut di `migrate.ts`. Tidak membaca dari filesystem saat runtime, sehingga image tidak perlu menyertakan folder migrasi. Diuji bahwa pola ini bekerja setelah `bun build --compile`.
- Tabel `schema_migrations(version TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)`.
- Runner mengeksekusi migrasi yang belum diterapkan, masing-masing dalam satu transaksi, saat startup. Gagal → startup gagal (PRD bagian 11).
- `/health/ready` memeriksa bahwa semua file migrasi sudah tercatat.
- Hanya migrasi maju (tanpa down). Sebelum migrasi produksi, jalankan backup.

### 4.3 Skema `0001_init.sql`

```sql
CREATE TABLE users (
  id             TEXT PRIMARY KEY,
  google_sub     TEXT NOT NULL UNIQUE,
  email          TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0,1)),
  name           TEXT,
  picture_url    TEXT,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  last_login_at  INTEGER NOT NULL
);

CREATE TABLE sessions (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_name       TEXT,
  created_at        INTEGER NOT NULL,
  expires_at        INTEGER NOT NULL,
  revoked_at        INTEGER,
  revocation_reason TEXT CHECK (revocation_reason IN ('logout','refresh_reuse'))
);
CREATE INDEX idx_sessions_user_id    ON sessions(user_id);
CREATE INDEX idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE refresh_tokens (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX idx_refresh_tokens_session_id ON refresh_tokens(session_id);
CREATE UNIQUE INDEX uq_refresh_tokens_one_active_per_session
  ON refresh_tokens(session_id) WHERE consumed_at IS NULL;
```

Catatan:
- `refresh_tokens.expires_at` selalu sama dengan `sessions.expires_at` (batas absolut; refresh tidak memperpanjang).
- Semua ID dibuat dengan `crypto.randomUUID()`.
- Waktu disimpan sebagai epoch detik dari `Clock`.

## 5. Token

### 5.1 Access token (JWT HS256)

- Sign: `new SignJWT({ sid }).setProtectedHeader({ alg: 'HS256', typ: 'JWT' }).setSubject(userId).setJti(uuid).setIssuedAt().setExpirationTime(iat + TTL).setIssuer(ISS).setAudience(AUD)`.
- Payload hanya: `sub`, `sid`, `jti`, `iat`, `exp`, `iss`, `aud`. Tidak ada email atau data lain.
- Verify: `jwtVerify(token, key, { algorithms: ['HS256'], issuer, audience, currentDate })`. Key dibuat dari `JWT_SECRET` sebagai bytes (`TextEncoder`).
- Pemetaan error `jose`:
  - `JWTExpired` (`ERR_JWT_EXPIRED`) → `ACCESS_TOKEN_EXPIRED`. `jose` memverifikasi signature sebelum memeriksa klaim, sehingga kode ini hanya muncul untuk token yang signature, `iss`, `aud`-nya valid sesuai PRD bagian 9.5. Verifikasi dijalankan agar `iss`/`aud` dicek sebelum `exp` dilaporkan; bila pustaka melaporkan `exp` lebih dulu, implementasi memverifikasi ulang tanpa klaim waktu (`clockTolerance` besar atau `currentDate` = `iat`) untuk memastikan token otentik sebelum mengembalikan `ACCESS_TOKEN_EXPIRED`. Ditutup oleh test.
  - Error lain (signature, alg, iss, aud, format, klaim `sub`/`sid` bukan UUID) → `UNAUTHENTICATED`.

### 5.2 Refresh token

- Generate: `crypto.randomBytes(32).toString('base64url')` (43 karakter).
- Simpan: `sha256(token)` hex lowercase. Tanpa salt/KDF lambat (PRD bagian 8).
- Bentuk valid: regex `^[A-Za-z0-9_-]{43}$`. Selain itu → 400 `VALIDATION_ERROR`.
- Token mentah hanya ada di response sekali dan tidak pernah di-log.

## 6. Logika layanan

Semua metode menerima `now = clock.nowSeconds()` sekali di awal dan memakainya konsisten.

### 6.1 `loginWithGoogle(idToken, deviceName)` (FR-01..04, AC-01..06)

1. `identity = await googleVerifier.verify(idToken)`. **Dilakukan di luar transaksi DB** agar tidak menahan write lock saat I/O jaringan. Gagal → tidak ada perubahan DB.
2. Transaksi `IMMEDIATE`:
   1. `SELECT * FROM users WHERE google_sub = ?`.
   2. Tidak ada → `INSERT` (status `active`, semua timestamp = now), `isNew = true`.
   3. Ada → jika `status = 'disabled'`, lempar `ACCOUNT_DISABLED` (403) tanpa menulis apa pun. Selain itu `UPDATE` `email`, `email_verified`, `name`, `picture_url`, `updated_at`, `last_login_at` dari identitas terverifikasi.
   4. `INSERT sessions` (`expires_at = now + REFRESH_TTL_DAYS*86400`).
   5. Generate refresh token, `INSERT refresh_tokens` (hash, `expires_at` = sesi).
3. Sign access token (di luar transaksi, setelah commit).
4. Return `{ user, tokens, isNew }`.

Transaksi ditulis dengan `db.transaction(fn).immediate(args)`.

Race (AC-03): `IMMEDIATE` menserialkan penulis. Request kedua menunggu hingga `busy_timeout`, lalu melihat pengguna yang sudah dibuat dan `isNew = false`. Constraint `UNIQUE(google_sub)` tetap sebagai jaring pengaman; pelanggaran tidak boleh bocor sebagai 500 ke client. Jika `SQLITE_BUSY` melewati timeout (error `bun:sqlite` dikenali lewat `code`/pesan `database is locked`; pemetaan ini diuji) → 503 `SERVICE_UNAVAILABLE`.

`deviceName` dipotong/ditolak sesuai batas 100 karakter di lapisan validasi dan disimpan apa adanya (bukan untuk autentikasi).

### 6.2 `refresh(refreshToken)` (FR-06, AC-08..10, AC-16, AC-20)

Transaksi `IMMEDIATE`, hasilnya berupa *outcome* (nilai), **bukan exception**, agar commit pencabutan tidak ter-rollback (PRD bagian 10):

```
h = sha256(token)
row = SELECT rt.*, s.user_id, s.expires_at AS s_exp, s.revoked_at, u.status
      FROM refresh_tokens rt JOIN sessions s ON s.id = rt.session_id
      JOIN users u ON u.id = s.user_id WHERE rt.token_hash = h

1. row tidak ada                          -> outcome INVALID
2. sesi revoked_at != NULL                -> INVALID
3. now >= s.expires_at                    -> INVALID
4. row.consumed_at != NULL  (REUSE)       -> UPDATE sessions SET revoked_at=now, revocation_reason='refresh_reuse'
                                             outcome INVALID  (commit dulu)
5. user.status = 'disabled'               -> outcome DISABLED
6. UPDATE refresh_tokens SET consumed_at=now WHERE id=? AND consumed_at IS NULL
   changes != 1                           -> INVALID (defensif)
7. INSERT refresh token baru (expires_at = s.expires_at)
   outcome OK(userId, sessionId, newToken, s.expires_at)
```

Setelah transaksi commit, service memetakan outcome: `INVALID` → 401 `REFRESH_TOKEN_INVALID`, `DISABLED` → 403 `ACCOUNT_DISABLED`, `OK` → sign access token baru dengan `sid` yang sama.

Dua refresh bersamaan dengan token yang sama (AC-10): yang pertama menang, yang kedua melihat `consumed_at` terisi → langkah 4 mencabut sesi. Sesuai PRD, hasil akhirnya satu sukses lalu sesi dicabut, dan token pengganti ikut tidak berlaku karena sesi berstatus revoked.

Urutan langkah 6 sebelum 7 wajib agar unique partial index tidak dilanggar.

### 6.3 `logout(refreshToken)` (FR-07, AC-11, AC-12)

Transaksi `IMMEDIATE`: cari baris dengan hash; jika ada dan `sessions.revoked_at IS NULL`, `UPDATE sessions SET revoked_at = now, revocation_reason = 'logout'`. Selalu 204 untuk token berbentuk valid, ada atau tidak. Hanya sesi terkait yang dicabut. Token yang sudah consumed juga memicu pencabutan sesi (PRD 9.4).

Respons tidak boleh berbeda secara terukur antar kasus ada/tidak ada selain biaya query indeks; tidak ada pesan yang membedakan.

### 6.4 `requireAuth` dan `getMe` (FR-05, FR-08, AC-07, AC-19, AC-20)

1. Ambil header `Authorization`; skema `Bearer` (case-insensitive), satu token. Tidak ada/format salah → 401 `UNAUTHENTICATED`.
2. Verifikasi JWT (5.1). Expired → 401 `ACCESS_TOKEN_EXPIRED`; lainnya → 401 `UNAUTHENTICATED`.
3. Satu query: `sessions JOIN users` by `sid`.
   - Sesi tidak ada, `sessions.user_id != sub`, `revoked_at != NULL`, atau `now >= expires_at` → 401 `UNAUTHENTICATED`.
   - `users.status = 'disabled'` → 403 `ACCOUNT_DISABLED`.
4. Set `req.auth = { userId, sessionId }`.

`/auth/me` membaca profil user dan mengembalikannya. Tidak mengembalikan `google_sub`, hash, atau data sesi.

Catatan perilaku: urutan "expired lalu sesi dicek" berarti access token kedaluwarsa dari sesi yang sudah dicabut tetap menghasilkan `ACCESS_TOKEN_EXPIRED`. Client lalu refresh dan mendapat `REFRESH_TOKEN_INVALID`, yang mengakhiri sesi lokal. Perilaku ini konsisten dengan PRD dan tidak membocorkan informasi tambahan.

## 7. Verifikasi Google (`google-verifier.ts`)

```ts
const client = new OAuth2Client();            // tanpa client secret
async verify(idToken) {
  // 1. Pastikan public key tersedia. Kegagalan di sini = masalah jaringan/Google, bukan token palsu.
  try { await client.getFederatedSignonCertsAsync(); }   // memakai cache pustaka (Cache-Control)
  catch { throw AppError('AUTH_PROVIDER_UNAVAILABLE', 503); }
  // 2. Verifikasi signature, exp, iss, aud.
  let payload;
  try {
    const ticket = await client.verifyIdToken({ idToken, audience: config.googleClientIds });
    payload = ticket.getPayload();
  } catch { throw AppError('GOOGLE_TOKEN_INVALID', 401); }
  if (!payload?.sub) throw AppError('GOOGLE_TOKEN_INVALID', 401);
  return { sub, email: payload.email ?? null, emailVerified: payload.email_verified === true,
           name: payload.name ?? null, pictureUrl: payload.picture ?? null };
}
```

- `audience` berasal dari konfigurasi server saja.
- Issuer (`accounts.google.com` / `https://accounts.google.com`) diperiksa oleh pustaka. Test memastikan issuer lain ditolak (AC-04).
- Tanpa `tokeninfo`. Tanpa menyimpan atau mencatat ID token.
- Pemisahan 503 vs 401 mengikuti AC-14. Karena cache pustaka, langkah 1 tidak menambah latensi saat key hangat. Jika perilaku `verifyIdToken` untuk key yang rotasi (`kid` tidak ditemukan di cache) berbeda dari asumsi, uji integrasi dengan transport terkontrol akan menangkapnya.
- Timeout fetch key dibatasi (mis. 5 detik) **[Keputusan]**.

## 8. Kontrak API

Base path `/api/v1`. Skema field, contoh body, dan kode status mengikuti PRD bagian 9 tanpa perubahan. Ringkasan implementasi:

| Endpoint | Auth | Body schema (`zod.strict()`) | Sukses | Rate limit auth |
|---|---|---|---|---|
| `POST /auth/google` | – | `{ id_token: string(1..16384), device_name?: string(1..100) }` | 200 | ya |
| `POST /auth/refresh` | – | `{ refresh_token: string, regex 43 char }` | 200 | ya |
| `POST /auth/logout` | – | `{ refresh_token: string, regex 43 char }` | 204 | ya |
| `GET /auth/me` | Bearer | – | 200 | tidak |
| `GET /health/live` | – | – | 200 | tidak |
| `GET /health/ready` | – | – | 200/503 | tidak |

Aturan umum:
- Semua response `/auth/*` membawa `Cache-Control: no-store`. Header `X-Request-Id` ikut dikembalikan.
- `request_id` di body = UUID per request (diambil dari header `X-Request-Id` masuk hanya bila UUID valid, kalau tidak dibuat baru) **[Keputusan]**.
- Response sukses: `{ "data": {...}, "request_id": "..." }`. Error: `{ "error": { "code", "message" }, "request_id" }`.
- `device_name` string kosong setelah trim diperlakukan sebagai `null` **[Keputusan]**.
- `refresh_expires_at` pada login = `sessions.expires_at`; pada refresh tetap sama.
- Timestamp dikonversi: `new Date(sec*1000).toISOString()`.
- `/health/ready`: `SELECT 1` + cek migrasi lengkap. Body `{ "status": "ok" }` atau `{ "status": "unavailable" }`; tanpa detail.

### Pesan error (bahasa Indonesia, generik)

| Code | HTTP | Message |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Request tidak valid. |
| `GOOGLE_TOKEN_INVALID` | 401 | Login Google tidak dapat diverifikasi. Silakan login kembali. |
| `ACCESS_TOKEN_EXPIRED` | 401 | Sesi akses telah kedaluwarsa. |
| `UNAUTHENTICATED` | 401 | Autentikasi diperlukan. |
| `REFRESH_TOKEN_INVALID` | 401 | Sesi tidak lagi berlaku. Silakan login kembali. |
| `ACCOUNT_DISABLED` | 403 | Akun tidak dapat digunakan. |
| `PAYLOAD_TOO_LARGE` | 413 | Ukuran request terlalu besar. |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | Gunakan Content-Type application/json. |
| `RATE_LIMITED` | 429 | Terlalu banyak permintaan. Coba lagi nanti. |
| `AUTH_PROVIDER_UNAVAILABLE` | 503 | Layanan verifikasi Google sedang tidak tersedia. Coba lagi. |
| `SERVICE_UNAVAILABLE` | 503 | Layanan sedang sibuk. Coba lagi. |
| `INTERNAL_ERROR` | 500 | Terjadi kesalahan. Sertakan request ID saat melapor. |

`VALIDATION_ERROR` tidak mengembalikan detail field yang berisi nilai token; maksimal nama field **[Keputusan]**.

## 9. Pipeline middleware (urutan)

1. `request-id`
2. Request logger (redaksi `authorization`, body tidak dicatat sama sekali)
3. `helmet()`
4. `no-store` untuk `/api/v1/auth`
5. Rate limiter auth (hanya `/auth/google|refresh|logout`), sebelum parsing body agar request berlebih murah
6. `require-json` pada route ber-body: Content-Type bukan `application/json` → 415
7. `express.json({ limit: '32kb', strict: true })`; `entity.too.large` → 413, JSON rusak → 400
8. Router
9. Handler 404 (JSON `NOT_FOUND`, 404) **[Keputusan]**
10. `error-handler` terpusat: `AppError` → kode terkait; error body-parser dipetakan; `SQLITE_BUSY`/`SQLITE_LOCKED` (`database is locked`) → 503 `SERVICE_UNAVAILABLE`; lainnya → 500 `INTERNAL_ERROR`. Stack, SQL, dan pesan exception hanya ke log, redaksi token.

`x-powered-by` dimatikan. `trust proxy` hanya sesuai konfigurasi.

Rate limit: `express-rate-limit` memory store, window 60 detik, limit `AUTH_RATE_LIMIT_PER_MINUTE`, kunci = `req.ip`, satu bucket bersama untuk tiga endpoint. Mengirim `Retry-After` dan response JSON 429 standar. Reset saat restart (diterima PRD).

## 10. Logging

- Field per request: `request_id`, `method`, route, `status`, `duration_ms`, `user_id`/`session_id` internal bila ada.
- Event domain (level info/warn): `login_success`, `login_failed` (dengan `reason`: `google_invalid`, `provider_unavailable`, `disabled`), `refresh_success`, `refresh_reuse_detected`, `refresh_invalid`, `logout`, `rate_limited`.
- Dilarang: token (Google/app/refresh), `Authorization`, body request, email, nama.
- Retensi log 14 hari diatur di infrastruktur (logrotate/Docker log driver), bukan di aplikasi.

## 11. Operasional

### 11.1 Proses dan shutdown
Satu proses (tanpa cluster/PM2 multi-worker). `SIGTERM`/`SIGINT`: berhenti menerima koneksi, tunggu request berjalan (timeout 10 detik), `db.close()`, keluar.

### 11.2 Backup (`auth-service backup`)
- `bun:sqlite` tidak mengekspos Online Backup API (dicek: `db.backup` tidak ada). Backup memakai `VACUUM INTO '<tujuan>'`, yang menghasilkan salinan konsisten dari snapshot transaksi baca dan aman dijalankan saat WAL aktif. Ini fasilitas setara yang diizinkan PRD bagian 13; tujuan harus berupa file yang belum ada. Uji restore (AC-18) tetap wajib. Konsekuensi: `VACUUM INTO` menyalin seluruh DB dalam satu operasi baca; untuk DB kecil MVP ini dapat diterima.
- Output `backups/auth-YYYYMMDD-HHmmss.sqlite` pada direktori dari argumen/env `BACKUP_DIR` **[Keputusan]** yang harus berada di disk/volume terpisah.
- Setelah backup, jalankan `PRAGMA integrity_check` pada salinan dan hapus backup yang lebih tua dari 7 hari.
- Dijadwalkan harian lewat cron/systemd timer (di luar aplikasi).

### 11.3 Cleanup (`auth-service cleanup`)
`DELETE FROM sessions WHERE expires_at < now - 7*86400`. `refresh_tokens` terhapus lewat `ON DELETE CASCADE` (`foreign_keys = ON`). Sesi yang belum lewat `expires_at`, termasuk yang sudah dicabut, tidak dihapus agar deteksi reuse tetap bekerja. Dijadwalkan harian. Mencatat jumlah baris terhapus. Dijalankan sebagai subcommand binary yang sama (`docker exec`/`docker run` dengan volume yang sama, atau systemd timer), karena image akhir tidak berisi Bun maupun npm.

### 11.4 Deployment
- Reverse proxy (Nginx/Caddy) menerminasi TLS, meneruskan `X-Forwarded-For`; `TRUST_PROXY=1` bila satu proxy.
- `DATABASE_PATH` pada volume lokal persisten, bukan NFS. Proses berjalan sebagai user non-root dengan izin tulis hanya ke direktori data.
- Build native dan Docker: lihat bagian 11.5.
- Sebelum pilot: latihan restore (AC-18) dan catat hasil RPO/RTO.

### 11.5 Build native dan image Docker

**Build native.** `bun build --compile --minify` menghasilkan satu executable yang memuat runtime Bun, kode aplikasi, dependensi, `bun:sqlite`, dan SQL migrasi. Target:

| Skrip | Perintah |
|---|---|
| `build:native` | `bun build --compile --minify src/cli/main.ts --outfile dist/auth-service` |
| `build:docker` | `docker buildx build --platform linux/amd64,linux/arm64 -t auth-service .` (kompilasi terjadi di dalam image build) |

Hasil uji awal (Bun 1.1.42, program kecil dengan `bun:sqlite`, `jose`, `google-auth-library`): binary macOS arm64 53 MB, linux arm64 (glibc dan musl) 87 MB. Ukuran ini adalah lantai image; Bun tidak mengecilkan runtime-nya. Ukuran final aplikasi dicatat saat implementasi.

Aturan agar compile berjalan: tidak ada `require`/`import` dinamis dengan path variabel, tidak ada pembacaan file aset dari disk saat runtime, versi Bun di-pin sama untuk dev, CI, dan image.

**Image paling ringan.** Binary musl dikompilasi di stage Alpine, base akhir minimal. Rancangan `Dockerfile` (multi-stage):

```dockerfile
FROM oven/bun:<versi-pin>-alpine AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
COPY test ./test
RUN bun test && \
    bun build --compile --minify src/cli/main.ts --outfile /out/auth-service
RUN mkdir -p /out/data

FROM alpine:<versi-pin>
RUN apk add --no-cache libstdc++ libgcc && adduser -D -H -u 10001 app
COPY --from=build /out/auth-service /usr/local/bin/auth-service
COPY --from=build --chown=10001:10001 /out/data /data
USER 10001
ENV NODE_ENV=production PORT=3000 DATABASE_PATH=/data/auth.sqlite
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD ["auth-service","healthcheck"]
ENTRYPOINT ["auth-service"]
CMD ["serve"]
```

- Image akhir hanya berisi base Alpine, `libstdc++`/`libgcc`, dan satu binary. Tidak ada Bun, npm, `node_modules`, source, atau `.env`. Ukuran terukur untuk program uji kecil: 106 MB (Alpine + binary yang dikompilasi di `oven/bun:1.1.42-alpine`). Ukuran aplikasi nyata akan sedikit lebih besar karena Express dan dependensi lain; ukur ulang dengan `docker image ls`.
- `FROM scratch` tidak bisa dipakai karena binary Bun masih memerlukan libc dinamis. Alternatif glibc tanpa shell: `gcr.io/distroless/cc-debian12:nonroot`; terukur 126 MB untuk program uji yang sama, lebih besar dari Alpine.
- `healthcheck` adalah subcommand yang memanggil `http://127.0.0.1:$PORT/health/live` dan keluar dengan 0 atau 1. Image tidak butuh `curl`/`wget`.
- `.dockerignore`: `.git`, `data/`, `*.sqlite*`, `.env*`, `node_modules`, `dist`, `docs`.
- Binary harus dikompilasi di dalam stage Alpine (musl asli), bukan lewat `--target=bun-linux-*-musl` dari mesin lain. Pada Bun 1.1.42, target musl hasil cross-compile ternyata tertaut ke glibc (`/lib/ld-linux-aarch64.so.1`) dan gagal dijalankan di Alpine dengan `no such file or directory`. Build multi-arch (`linux/amd64`, `linux/arm64`) dengan `docker buildx`; tiap arsitektur dikompilasi native (atau lewat QEMU) di stage build.
- Database dan backup berada di volume, bukan di image. Aplikasi hanya menulis ke `/data`, sehingga `docker run --read-only --tmpfs /tmp -v auth-data:/data` dimungkinkan.
- Yang sudah diverifikasi: pola build di atas (compile di `oven/bun:1.1.42-alpine`, jalan di `alpine` + `libstdc++ libgcc`) menghasilkan binary yang berjalan dan memuat `bun:sqlite`. Belum diverifikasi: aplikasi nyata, WAL di Alpine, dan subcommand `serve`/`backup`. Tahap 1 implementasi harus mencakup itu.

## 12. Strategi pengujian

Test dijalankan dengan `bun test`. Memakai DB SQLite sementara (file di `os.tmpdir()`, bukan `:memory:` agar WAL dan multi-koneksi bisa diuji), `FakeGoogleVerifier`, dan `FakeClock`.

| AC | Cara uji |
|---|---|
| AC-01, 02 | Integrasi lewat HTTP ke server pada port acak (`fetch`): login dua kali dengan `sub` sama |
| AC-03 | `Promise.all` dua `POST /auth/google` untuk `sub` baru; assert satu baris `users`, semua 200, tepat satu `is_new_user=true` |
| AC-04 | Unit `GoogleVerifier` asli dengan key RSA lokal + transport key terkontrol: signature palsu, `aud`, `iss`, expired, `sub` kosong. Assert tidak ada baris `users`/`sessions` |
| AC-05 | Body tanpa `id_token` → 400 |
| AC-06 | Set `status='disabled'`; login/refresh/me → 403 |
| AC-07 | Tanpa token, JWT acak, `alg: none`, alg HS512 → 401 |
| AC-08 | `FakeClock` maju > 900 detik → `ACCESS_TOKEN_EXPIRED` → refresh → akses ulang sukses |
| AC-09 | Refresh, pakai token lama → 401; sesi `revoked_at` terisi alasan `refresh_reuse`; token pengganti dan access token ditolak |
| AC-10 | `Promise.all` dua refresh token sama; tepat satu 200; sesi akhirnya revoked |
| AC-11 | Logout dua kali → 204 keduanya; `/me` ditolak; token acak berbentuk valid → 204; body rusak → 400 |
| AC-12 | Dua login (dua sesi); logout satu; sesi lain tetap lolos `/me` dan refresh |
| AC-13 | Tutup dan buka ulang `createApp` pada file DB yang sama dengan secret sama; token lama masih valid |
| AC-14 | Transport key melempar error → 503 `AUTH_PROVIDER_UNAVAILABLE`; tidak ada baris baru |
| AC-15 | Body > 32 KiB → 413; request ke-21 dalam menit sama → 429 dengan `Retry-After` |
| AC-16 | Didokumentasikan di panduan Flutter dan diuji di client (tidak ada retry otomatis); backend: token lama setelah rotasi → 401 |
| AC-17 | Dump DB dan tangkap log selama suite: tidak mengandung token mentah, secret; `refresh_tokens.token_hash` bukan token mentah |
| AC-18 | Skrip: `auth-service backup` → buka salinan → `PRAGMA integrity_check` dan `foreign_key_check` → bandingkan jumlah baris |
| AC-19 | JWT valid secara signature dengan `sub` pengguna A dan `sid` sesi pengguna B → 401 |
| AC-20 | `FakeClock` melewati `expires_at` sesi dengan JWT yang dibuat belum expired (TTL dikonfigurasi panjang di test) → `/me` dan refresh ditolak |

Tambahan: unit hashing/generator token; unit pemetaan error; test migrasi (fresh DB dan idempoten); test config (variabel wajib hilang → gagal start).

Pengujian manual: login nyata di Android dengan akun uji development (PRD bagian 14).
Performa: skrip `bombardier`/`oha` atau skrip `fetch` konkuren terpisah untuk 20 koneksi bersamaan pada `/auth/me` dan login dengan `FakeGoogleVerifier`, hasil dicatat dengan spesifikasi mesin. Waktu Google dilaporkan terpisah.

## 13. Dokumentasi yang dihasilkan

- `src/docs/openapi.ts` (OpenAPI 3.0.3, disajikan di `/docs` lewat Swagger UI) dan `docs/API_CONTRACT.md`.
- `docs/google-cloud-setup.md`: project, consent screen, OAuth client Android (package + SHA-1 debug/release/Play App Signing), OAuth client Web (nilai `GOOGLE_WEB_CLIENT_ID`).
- `docs/flutter-integration.md`: inisialisasi `google_sign_in` dengan `serverClientId`; login; `flutter_secure_storage`; `AuthInterceptor` dengan satu `Future` refresh bersama (single-flight); aturan retry satu kali; logout dengan fallback lokal.
- `README.md`: menjalankan lokal, env, skrip `bun run`, backup/cleanup, reverse proxy.

Skrip `package.json` (dijalankan dengan `bun run`): `dev` (`bun --watch src/cli/main.ts`), `typecheck` (`tsc --noEmit`), `test`, `lint`, `build:native`, `build:docker`. Subcommand operasional dipanggil lewat binary: `auth-service migrate|backup|cleanup|healthcheck`.

## 14. Urutan implementasi

1. Scaffold Bun (`bun init`, tsconfig dengan `types: ["bun"]`), lint, `env.ts`, koneksi DB, migrasi, health, dan build image awal (11.5) sebagai smoke test native + Docker.
2. `GoogleVerifier` + `POST /auth/google` + repository user/sesi (AC-01..06, 14).
3. `token.service`, `requireAuth`, `GET /auth/me` (AC-07, 19, 20).
4. Refresh dan logout (AC-08..12, 16).
5. Rate limit, ukuran body, error handler lengkap, logging redaksi (AC-15, 17).
6. CLI backup/cleanup, test restore, dokumentasi, uji performa (AC-13, 18).

## 15. Catatan dan asumsi untuk ditinjau

1. **Runtime Bun dan `bun:sqlite`** menggantikan Node.js dan driver yang "dipilih saat implementasi" pada PRD. PRD menyebut Node.js; perlu persetujuan pemilik produk. Kehilangan Online Backup API diganti `VACUUM INTO`.
2. **Jalur 503 vs 401 pada verifikasi Google** bergantung pada pra-ambil key lewat `getFederatedSignonCertsAsync`. Perlu dibuktikan lewat test dengan transport terkontrol.
3. **Urutan pemeriksaan `ACCESS_TOKEN_EXPIRED`**: signature/`iss`/`aud` harus valid sebelum melaporkan expired. Implementasi harus memastikan ini; lihat 5.1.
4. **`logout` dengan token consumed** mencabut sesi dengan alasan `logout`, bukan `refresh_reuse`, karena itu tindakan pengguna.
5. **Sesi revoked tidak dibersihkan sebelum `expires_at + 7 hari`** mengikuti PRD, sehingga tabel bisa lebih besar dari yang minimal. Pembersihan lebih agresif dapat dipertimbangkan setelah ada data.
6. **Rate limit hanya di endpoint auth tanpa `/auth/me`.** Menambah limiter umum (mis. per IP untuk seluruh API) adalah perubahan kecil bila diperlukan.
7. **Di luar cakupan** (sesuai PRD): penghapusan akun, logout semua device, Redis/multi-replica, PostgreSQL, sinyal keamanan Google (RISC).
