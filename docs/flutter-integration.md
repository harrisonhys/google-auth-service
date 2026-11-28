# Integrasi Flutter (Android)

Paket: `google_sign_in`, `flutter_secure_storage`, `http` atau `dio`. Cek dokumentasi versi `google_sign_in` yang dipakai; API inisialisasi berubah antar versi mayor. Contoh di bawah adalah pola, bukan kode yang sudah dikompilasi.

Base URL production: `https://googleservice.nxt.my.id/api/v1` (lihat bagian 0 di [API_CONTRACT.md](API_CONTRACT.md)). Emulator Android ke backend lokal memakai `http://10.0.2.2:3000/api/v1`.

## Login

```dart
final googleSignIn = GoogleSignIn(
  serverClientId: const String.fromEnvironment('GOOGLE_WEB_CLIENT_ID'), // Web Client ID
  scopes: ['email'],
);

Future<void> login() async {
  final account = await googleSignIn.signIn();
  if (account == null) return;                       // dibatalkan pengguna, tidak memanggil backend
  final idToken = (await account.authentication).idToken;
  if (idToken == null) throw StateError('ID token kosong: periksa serverClientId');
  final res = await api.post('/auth/google', {'id_token': idToken, 'device_name': deviceName});
  await tokenStore.save(res.data['tokens']);         // satu unit: access + refresh + refresh_expires_at
}
```

Nonaktifkan tombol saat loading untuk mencegah tap ganda.

## Penyimpanan token

Refresh token di `flutter_secure_storage`. Access token cukup di memori. Simpan pasangan token baru sebagai satu unit; saat logout hapus semuanya.

## Refresh bersama (single-flight)

```dart
Future<void>? _refreshing;

Future<void> refreshOnce() {
  return _refreshing ??= _doRefresh().whenComplete(() => _refreshing = null);
}

Future<Response> authedRequest(Future<Response> Function() send) async {
  var res = await send();
  if (res.statusCode == 401 && res.data['error']['code'] == 'ACCESS_TOKEN_EXPIRED') {
    await refreshOnce();          // semua request paralel menunggu Future yang sama
    res = await send();           // ulang tepat satu kali
  }
  return res;
}
```

Aturan `_doRefresh`:
- 200: simpan pasangan token baru.
- 401 `REFRESH_TOKEN_INVALID`: hapus sesi lokal, tampilkan login.
- 403 `ACCOUNT_DISABLED`: hentikan refresh, tampilkan pesan akun tidak dapat digunakan.
- Error jaringan atau 503: jangan hapus token, tawarkan coba lagi.
- Jangan retry refresh otomatis secara buta. Bila response refresh hilang setelah server merotasi token, token lama sudah dianggap terpakai dan pemakaian ulangnya mencabut sesi; minta login ulang.

## Logout

```dart
Future<void> logout() async {
  final refresh = await tokenStore.refreshToken();
  try {
    if (refresh != null) await api.post('/auth/logout', {'refresh_token': refresh}); // 204
  } catch (_) {
    // Backend tidak terjangkau: sesi server belum terkonfirmasi dicabut. Jangan klaim sebaliknya di UI.
  }
  await tokenStore.clear();
  await googleSignIn.signOut();
}
```

## Flutter Web (CORS)

Browser memblokir request lintas origin kecuali server mengizinkannya. Isi `CORS_ALLOWED_ORIGINS` di `.env` server dengan origin web app (pisahkan koma, tanpa path atau garis miring akhir), lalu deploy ulang:

```
CORS_ALLOWED_ORIGINS=http://localhost:5000,https://app.domainanda.com
```

Origin yang sama harus didaftarkan sebagai Authorized JavaScript origins di Web Client ID Google Cloud. Android tidak terpengaruh CORS. Kosong berarti CORS mati.
