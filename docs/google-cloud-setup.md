# Setup Google Cloud

Pisahkan project/konfigurasi development dan production.

1. Buat project di Google Cloud Console, lalu konfigurasi OAuth consent screen (Google Auth Platform).
2. Buat **OAuth client ID bertipe Android**: isi package name dan SHA-1 signing certificate. Daftarkan satu client per fingerprint: debug, release, dan Play App Signing (bila dipakai).
   - Debug SHA-1: `keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android`
3. Buat **OAuth client ID bertipe Web** di project yang sama. Nilainya adalah `GOOGLE_WEB_CLIENT_ID` backend dan `serverClientId` di Flutter.
4. Backend tidak memerlukan client secret. Jangan menanamnya di Flutter.

Nilai yang dibutuhkan dari aplikasi: package name Android, fingerprint, Web Client ID, URL backend.

Jika package/fingerprint tidak cocok, login Android biasanya gagal dengan error 10 atau 12500 sebelum token sampai ke backend. Lakukan smoke test di device development lebih dulu.
