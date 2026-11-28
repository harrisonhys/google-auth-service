# API Contract: Google Auth Service

Versi kontrak: **v1**.

## 0. URL dan lingkungan

| Lingkungan | Base URL | Dokumentasi interaktif (Swagger) | Spesifikasi OpenAPI |
|---|---|---|---|
| **Production** | `https://googleservice.nxt.my.id/api/v1` | `https://googleservice.nxt.my.id/docs` | `https://googleservice.nxt.my.id/docs/openapi.json` |
| Lokal (dev) | `http://localhost:3000/api/v1` | `http://localhost:3000/docs` | `http://localhost:3000/docs/openapi.json` |
| Android emulator | `http://10.0.2.2:3000/api/v1` | tidak relevan | tidak relevan |

Catatan:
- **Gunakan base URL production untuk integrasi Flutter.** Semua path endpoint di dokumen ini relatif terhadap base URL tersebut, misalnya `POST https://googleservice.nxt.my.id/api/v1/auth/google`.
- URL `http://` untuk dev lokal diblokir Android secara default (cleartext, API 28+). Untuk dev saja, izinkan lewat `android:usesCleartextTraffic="true"` di `AndroidManifest.xml` debug; jangan aktifkan di build release.
- Production wajib HTTPS. TLS diterminasi oleh Cloudflare; client tidak perlu konfigurasi khusus.
- Swagger UI dan `/docs/openapi.json` di production **hanya tersedia bila `ENABLE_DOCS=true`** di server. Bila `/docs` menjawab 404, dokumen ini yang menjadi acuan kontrak. Pada lingkungan lokal, `/docs` aktif otomatis.
- Swagger UI memuat aset dari CDN (`unpkg.com`), jadi browser butuh akses internet. Tombol Authorize menerima access token untuk mencoba `/auth/me`; "Try it out" mengirim request sungguhan ke server yang sedang dibuka.
- Spesifikasi OpenAPI dapat diimpor ke Postman, Insomnia, atau generator client dari URL `/docs/openapi.json` (OpenAPI 3.0.3).
- Health check untuk monitoring: `https://googleservice.nxt.my.id/api/v1/health/live` dan `/health/ready`.

Contoh konfigurasi Flutter:

```dart
const apiBaseUrl = String.fromEnvironment(
  'API_BASE_URL',
  defaultValue: 'https://googleservice.nxt.my.id/api/v1',
);
// Dev emulator: flutter run --dart-define=API_BASE_URL=http://10.0.2.2:3000/api/v1
```

Base path `/api/v1` adalah bagian dari versi kontrak. Kontrak ini stabil untuk v1. Penambahan field baru di response bersifat kompatibel, jadi client harus mengabaikan field yang tidak dikenal. Perubahan yang memutus kompatibilitas akan memakai `/api/v2`.

## 1. Konvensi

| Hal | Aturan |
|---|---|
| Transport | HTTPS wajib di production |
| Request body | `application/json`, maksimal 32 KiB. Field yang tidak dikenal ditolak (400) |
| Waktu | ISO 8601 UTC, contoh `2026-11-14T01:00:00.000Z` |
| ID | UUID |
| Token | Hanya di body atau header `Authorization`, tidak pernah di query string |
| Header response | Semua response membawa `X-Request-Id` (sama dengan `request_id` di body). Response `/auth/*` membawa `Cache-Control: no-store` |
| Request ID masuk | Header `X-Request-Id` dari client dipakai hanya bila berupa UUID, selain itu server membuat sendiri |

### Bentuk response

Sukses (kecuali 204):

```json
{ "data": { }, "request_id": "<uuid>" }
```

Error:

```json
{
  "error": { "code": "GOOGLE_TOKEN_INVALID", "message": "Login Google tidak dapat diverifikasi. Silakan login kembali." },
  "request_id": "<uuid>"
}
```

Client harus memakai `error.code` untuk logika, bukan `message`. `message` boleh berubah. Sertakan `request_id` saat melaporkan masalah.

### Objek

`User`

| Field | Tipe | Catatan |
|---|---|---|
| `id` | string (UUID) | ID pengguna aplikasi |
| `email` | string \| null | |
| `email_verified` | boolean | Diteruskan dari Google; `false` bila tidak ada |
| `name` | string \| null | |
| `picture_url` | string \| null | Backend tidak mengambil gambar |
| `created_at` | string (date-time) | |

`Tokens`

| Field | Tipe | Catatan |
|---|---|---|
| `token_type` | `"Bearer"` | |
| `access_token` | string | JWT, berlaku `expires_in` detik |
| `expires_in` | integer | Default 900 |
| `refresh_token` | string | Opaque, 43 karakter base64url. Hanya dikirim sekali |
| `refresh_expires_at` | string (date-time) | Batas absolut sesi (default 30 hari sejak login). Tidak bertambah saat refresh |

Field `google_sub`, hash token, dan data sesi internal tidak pernah dikembalikan.

## 2. Endpoint

### 2.1 `POST /auth/google`

Login dan registrasi dalam satu alur. Identitas diambil dari Google ID token yang terverifikasi, bukan dari field lain.

Request:

```json
{ "id_token": "<google_id_token>", "device_name": "Pixel 8" }
```

| Field | Wajib | Aturan |
|---|---|---|
| `id_token` | ya | String tidak kosong, maksimal 16 KiB |
| `device_name` | tidak | Maksimal 100 karakter. Metadata tampilan; string kosong diperlakukan sebagai tidak ada |

Response `200`:

```json
{
  "data": {
    "user": {
      "id": "0b0f6f1e-6f0b-4c43-9f06-0f9a3c1a2b10",
      "email": "hari@example.com",
      "email_verified": true,
      "name": "Hari",
      "picture_url": null,
      "created_at": "2026-11-14T01:00:00.000Z"
    },
    "tokens": {
      "token_type": "Bearer",
      "access_token": "<app_access_token>",
      "expires_in": 900,
      "refresh_token": "<app_refresh_token>",
      "refresh_expires_at": "2026-12-14T01:00:00.000Z"
    },
    "is_new_user": true
  },
  "request_id": "<uuid>"
}
```

`is_new_user` bernilai `true` hanya pada request yang membuat pengguna. Setiap login membuat sesi baru, sehingga satu pengguna dapat punya beberapa sesi (misalnya dua device).

Error: `400 VALIDATION_ERROR`, `401 GOOGLE_TOKEN_INVALID`, `403 ACCOUNT_DISABLED`, `413`, `415`, `429`, `503 AUTH_PROVIDER_UNAVAILABLE` / `SERVICE_UNAVAILABLE`.

### 2.2 `POST /auth/refresh`

Menukar refresh token dengan pasangan token baru. **Token lama langsung tidak berlaku.**

Request: `{ "refresh_token": "<current_app_refresh_token>" }` (wajib 43 karakter `[A-Za-z0-9_-]`).

Response `200`: `{ "data": { "tokens": { ... } }, "request_id": "..." }`. `refresh_expires_at` sama dengan sebelumnya.

Aturan penting:
- Memakai ulang refresh token yang sudah dikonsumsi **mencabut seluruh sesi tersebut** (termasuk token penggantinya) dan mengembalikan `401 REFRESH_TOKEN_INVALID`. Sesi lain milik pengguna tidak terpengaruh.
- Dua refresh bersamaan dengan token yang sama: paling banyak satu berhasil, lalu sesi dicabut.
- Bila response refresh hilang setelah server merotasi token, token baru tidak dapat dipulihkan. Client harus meminta login ulang, bukan mengulang request.

Error: `400`, `401 REFRESH_TOKEN_INVALID`, `403 ACCOUNT_DISABLED`, `413`, `415`, `429`, `503 SERVICE_UNAVAILABLE`.

### 2.3 `GET /auth/me`

Header: `Authorization: Bearer <access_token>`.

Response `200`: `{ "data": { "user": { ... } }, "request_id": "..." }`.

Setiap request memeriksa JWT dan juga status sesi serta pengguna di database, sehingga logout berlaku segera walau JWT belum kedaluwarsa.

Error:
- `401 ACCESS_TOKEN_EXPIRED`: token otentik tetapi kedaluwarsa. Lakukan refresh satu kali.
- `401 UNAUTHENTICATED`: token hilang, salah, atau sesi dicabut/berakhir. Kembali ke login.
- `403 ACCOUNT_DISABLED`.
- `503 SERVICE_UNAVAILABLE`.

### 2.4 `POST /auth/logout`

Mencabut sesi saat ini. Memakai refresh token supaya logout tetap bisa dilakukan saat access token sudah habis.

Request: `{ "refresh_token": "<app_refresh_token>" }`.

Response `204` tanpa body, juga bila token berbentuk valid tetapi tidak dikenal atau sesinya sudah dicabut (idempotent, tidak mengungkap keberadaan sesi). Token yang sudah dikonsumsi tetap mencabut sesi terkait. Sesi lain tidak terpengaruh.

Error: `400` (body atau bentuk token salah), `413`, `415`, `429`, `503`.

### 2.5 `GET /health/live` dan `GET /health/ready`

Tanpa autentikasi. `live`: `200 {"status":"ok"}` selama proses hidup. `ready`: `200 {"status":"ok"}` bila database dapat diakses dan migrasi lengkap, selain itu `503 {"status":"unavailable"}`. Tanpa detail internal. Bentuknya tidak memakai amplop `data`/`request_id`.

## 3. Kode error

| HTTP | Code | Arti | Tindakan client |
|---|---|---|---|
| 400 | `VALIDATION_ERROR` | Body salah, field asing, JSON rusak, bentuk token salah | Perbaiki request, jangan retry otomatis |
| 401 | `GOOGLE_TOKEN_INVALID` | ID token gagal diverifikasi (signature, audience, issuer, kedaluwarsa, `sub` kosong) | Ulangi Google Sign-In |
| 401 | `ACCESS_TOKEN_EXPIRED` | Access token otentik tetapi kedaluwarsa | Refresh satu kali, ulangi request awal satu kali |
| 401 | `UNAUTHENTICATED` | Token hilang/salah, atau sesi dicabut/berakhir | Kembali ke login |
| 401 | `REFRESH_TOKEN_INVALID` | Refresh token tidak dikenal, habis, sudah dipakai, atau sesi tidak aktif | Hapus sesi lokal, kembali ke login |
| 403 | `ACCOUNT_DISABLED` | Akun dinonaktifkan | Hentikan refresh, tampilkan pesan akun tidak dapat digunakan |
| 404 | `NOT_FOUND` | Endpoint tidak ada | Perbaiki URL |
| 413 | `PAYLOAD_TOO_LARGE` | Body > 32 KiB | Kurangi ukuran |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Content-Type bukan `application/json` | Kirim JSON |
| 429 | `RATE_LIMITED` | Rate limit terlampaui. Header `Retry-After` (detik) | Tunggu sesuai header |
| 503 | `AUTH_PROVIDER_UNAVAILABLE` | Kunci publik Google tidak dapat diambil | Coba lagi nanti. Jangan hapus sesi lokal |
| 503 | `SERVICE_UNAVAILABLE` | Database sibuk melewati timeout | Coba lagi nanti. Jangan hapus sesi lokal |
| 500 | `INTERNAL_ERROR` | Kesalahan server | Tampilkan kegagalan umum dengan `request_id` |

Tidak ada detail exception, SQL, atau stack trace di response.

## 4. Batas dan kebijakan

| Hal | Nilai default |
|---|---|
| Access token | JWT HS256, 900 detik |
| Refresh token / sesi | Maksimal 30 hari sejak login, tidak diperpanjang saat refresh |
| Body | 32 KiB (`id_token` maksimal 16 KiB, `device_name` maksimal 100 karakter) |
| Rate limit | 20 request/menit/IP, gabungan `/auth/google`, `/auth/refresh`, `/auth/logout`. `/auth/me` tidak dibatasi. Memakai memori, reset saat server restart |

Nilai default dapat diubah lewat konfigurasi server tanpa mengubah kontrak.

## 5. Alur client

```
Login        Google Sign-In -> POST /auth/google -> simpan tokens (refresh di secure storage)
Request      GET ... Authorization: Bearer <access>
  401 ACCESS_TOKEN_EXPIRED -> POST /auth/refresh (satu proses bersama untuk semua request paralel)
                           -> simpan tokens baru -> ulangi request awal tepat satu kali
  401 UNAUTHENTICATED / REFRESH_TOKEN_INVALID -> hapus token lokal -> layar login
  403 ACCOUNT_DISABLED -> berhenti, tampilkan pesan
  Error jaringan / 503 -> jangan hapus token, tawarkan coba lagi
Buka ulang   Ada refresh token -> (access hilang) langsung refresh; tidak ada -> layar login
Logout       POST /auth/logout (refresh token) -> hapus token lokal -> googleSignIn.signOut()
             Backend tidak terjangkau: logout lokal tetap dijalankan; jangan klaim sesi server sudah dicabut
```

Aturan tambahan:
- Simpan pasangan token baru sebagai satu unit.
- Jangan retry refresh secara otomatis dan buta (lihat 2.2).
- Logout aplikasi tidak mengeluarkan akun Google dari device lain.
- Detail contoh kode Flutter: [flutter-integration.md](flutter-integration.md).
