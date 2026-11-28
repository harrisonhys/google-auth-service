export const ERROR_CATALOG = {
  VALIDATION_ERROR: [400, "Request tidak valid."],
  GOOGLE_TOKEN_INVALID: [401, "Login Google tidak dapat diverifikasi. Silakan login kembali."],
  ACCESS_TOKEN_EXPIRED: [401, "Sesi akses telah kedaluwarsa."],
  UNAUTHENTICATED: [401, "Autentikasi diperlukan."],
  REFRESH_TOKEN_INVALID: [401, "Sesi tidak lagi berlaku. Silakan login kembali."],
  ACCOUNT_DISABLED: [403, "Akun tidak dapat digunakan."],
  NOT_FOUND: [404, "Endpoint tidak ditemukan."],
  PAYLOAD_TOO_LARGE: [413, "Ukuran request terlalu besar."],
  UNSUPPORTED_MEDIA_TYPE: [415, "Gunakan Content-Type application/json."],
  RATE_LIMITED: [429, "Terlalu banyak permintaan. Coba lagi nanti."],
  AUTH_PROVIDER_UNAVAILABLE: [503, "Layanan verifikasi Google sedang tidak tersedia. Coba lagi."],
  SERVICE_UNAVAILABLE: [503, "Layanan sedang sibuk. Coba lagi."],
  INTERNAL_ERROR: [500, "Terjadi kesalahan. Sertakan request ID saat melapor."],
} as const;

export type ErrorCode = keyof typeof ERROR_CATALOG;

export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    options?: { cause?: unknown },
  ) {
    super(ERROR_CATALOG[code][1], options);
    this.name = "AppError";
    this.status = ERROR_CATALOG[code][0];
  }
}
