import { ERROR_CATALOG } from "../lib/errors.ts";

const errorCodes = Object.keys(ERROR_CATALOG);

const errorExample = (code: keyof typeof ERROR_CATALOG) => ({
  error: { code, message: ERROR_CATALOG[code][1] },
  request_id: "5f0d6f0e-3c63-4d58-9d0f-2f6f1f1b7a11",
});

const errorResponse = (description: string, code: keyof typeof ERROR_CATALOG, extraHeaders = {}) => ({
  description,
  headers: { "X-Request-Id": { $ref: "#/components/headers/XRequestId" }, ...extraHeaders },
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorResponse" },
      example: errorExample(code),
    },
  },
});

const noStoreHeader = { "Cache-Control": { $ref: "#/components/headers/CacheControlNoStore" } };
const okHeaders = { "X-Request-Id": { $ref: "#/components/headers/XRequestId" }, ...noStoreHeader };
const requestId = { type: "string", format: "uuid" };

export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "Google Auth Service",
    version: "0.1.0",
    description:
      "Layanan autentikasi untuk aplikasi mobile. Flutter mengirim Google ID token, backend memverifikasinya lalu menerbitkan " +
      "access token (JWT, 15 menit) dan refresh token (opaque, sesi maksimal 30 hari, dirotasi setiap refresh).\n\n" +
      "Kontrak lengkap dan aturan perilaku client: `docs/API_CONTRACT.md`.",
  },
  servers: [{ url: "/api/v1", description: "Base path relatif terhadap host layanan" }],
  tags: [
    { name: "Auth", description: "Login, refresh, profil, logout" },
    { name: "Health", description: "Pemeriksaan kesiapan proses" },
  ],
  paths: {
    "/auth/google": {
      post: {
        tags: ["Auth"],
        operationId: "loginWithGoogle",
        summary: "Login atau registrasi dengan Google ID token",
        description:
          "Memverifikasi ID token (signature, aud, iss, exp, sub), membuat atau menemukan pengguna berdasarkan `sub` Google, " +
          "lalu membuat sesi baru. Identitas diambil dari token terverifikasi, bukan dari field lain di request. " +
          "Rate limit gabungan dengan `/auth/refresh` dan `/auth/logout`.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/GoogleLoginRequest" },
              example: { id_token: "<google_id_token>", device_name: "Pixel 8" },
            },
          },
        },
        responses: {
          "200": {
            description: "Berhasil (registrasi maupun login)",
            headers: okHeaders,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/LoginResponse" },
                example: {
                  data: {
                    user: {
                      id: "0b0f6f1e-6f0b-4c43-9f06-0f9a3c1a2b10",
                      email: "hari@example.com",
                      email_verified: true,
                      name: "Hari",
                      picture_url: null,
                      created_at: "2026-11-14T01:00:00.000Z",
                    },
                    tokens: {
                      token_type: "Bearer",
                      access_token: "<app_access_token>",
                      expires_in: 900,
                      refresh_token: "<app_refresh_token>",
                      refresh_expires_at: "2026-12-14T01:00:00.000Z",
                    },
                    is_new_user: true,
                  },
                  request_id: "5f0d6f0e-3c63-4d58-9d0f-2f6f1f1b7a11",
                },
              },
            },
          },
          "400": errorResponse("Body tidak valid, field tidak dikenal, atau JSON rusak", "VALIDATION_ERROR"),
          "401": errorResponse("Google ID token tidak dapat diverifikasi", "GOOGLE_TOKEN_INVALID"),
          "403": errorResponse("Akun dinonaktifkan", "ACCOUNT_DISABLED"),
          "413": errorResponse("Body melebihi 32 KiB", "PAYLOAD_TOO_LARGE"),
          "415": errorResponse("Content-Type bukan application/json", "UNSUPPORTED_MEDIA_TYPE"),
          "429": errorResponse("Rate limit terlampaui", "RATE_LIMITED", { "Retry-After": { $ref: "#/components/headers/RetryAfter" } }),
          "503": errorResponse("Kunci publik Google tidak dapat diambil atau database sibuk", "AUTH_PROVIDER_UNAVAILABLE"),
        },
      },
    },
    "/auth/refresh": {
      post: {
        tags: ["Auth"],
        operationId: "refreshTokens",
        summary: "Rotasi refresh token",
        description:
          "Menukar refresh token dengan pasangan token baru. Token lama langsung tidak berlaku. " +
          "Memakai ulang token yang sudah dikonsumsi mencabut seluruh sesi terkait dan mengembalikan 401 `REFRESH_TOKEN_INVALID`. " +
          "Batas absolut sesi tidak diperpanjang. Jangan retry otomatis bila response hilang.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/RefreshRequest" },
              example: { refresh_token: "<current_app_refresh_token>" },
            },
          },
        },
        responses: {
          "200": {
            description: "Berhasil",
            headers: okHeaders,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/RefreshResponse" },
                example: {
                  data: {
                    tokens: {
                      token_type: "Bearer",
                      access_token: "<new_app_access_token>",
                      expires_in: 900,
                      refresh_token: "<new_app_refresh_token>",
                      refresh_expires_at: "2026-12-14T01:00:00.000Z",
                    },
                  },
                  request_id: "5f0d6f0e-3c63-4d58-9d0f-2f6f1f1b7a11",
                },
              },
            },
          },
          "400": errorResponse("Bentuk refresh token salah atau body tidak valid", "VALIDATION_ERROR"),
          "401": errorResponse("Token tidak dikenal, habis, sudah dipakai, atau sesi tidak aktif", "REFRESH_TOKEN_INVALID"),
          "403": errorResponse("Akun dinonaktifkan", "ACCOUNT_DISABLED"),
          "413": errorResponse("Body melebihi 32 KiB", "PAYLOAD_TOO_LARGE"),
          "415": errorResponse("Content-Type bukan application/json", "UNSUPPORTED_MEDIA_TYPE"),
          "429": errorResponse("Rate limit terlampaui", "RATE_LIMITED", { "Retry-After": { $ref: "#/components/headers/RetryAfter" } }),
          "503": errorResponse("Database sibuk", "SERVICE_UNAVAILABLE"),
        },
      },
    },
    "/auth/me": {
      get: {
        tags: ["Auth"],
        operationId: "getMe",
        summary: "Profil pengguna saat ini",
        description: "Memeriksa JWT, lalu status sesi dan pengguna di database pada setiap request.",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": {
            description: "Berhasil",
            headers: okHeaders,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/MeResponse" },
                example: {
                  data: {
                    user: {
                      id: "0b0f6f1e-6f0b-4c43-9f06-0f9a3c1a2b10",
                      email: "hari@example.com",
                      email_verified: true,
                      name: "Hari",
                      picture_url: null,
                      created_at: "2026-11-14T01:00:00.000Z",
                    },
                  },
                  request_id: "5f0d6f0e-3c63-4d58-9d0f-2f6f1f1b7a11",
                },
              },
            },
          },
          "401": {
            description:
              "`ACCESS_TOKEN_EXPIRED` (lakukan refresh satu kali) atau `UNAUTHENTICATED` (token hilang, salah, atau sesi dicabut)",
            headers: { "X-Request-Id": { $ref: "#/components/headers/XRequestId" } },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
                examples: {
                  expired: { value: errorExample("ACCESS_TOKEN_EXPIRED") },
                  unauthenticated: { value: errorExample("UNAUTHENTICATED") },
                },
              },
            },
          },
          "403": errorResponse("Akun dinonaktifkan", "ACCOUNT_DISABLED"),
          "503": errorResponse("Database sibuk", "SERVICE_UNAVAILABLE"),
        },
      },
    },
    "/auth/logout": {
      post: {
        tags: ["Auth"],
        operationId: "logout",
        summary: "Cabut sesi saat ini",
        description:
          "Idempotent. Memakai refresh token (agar logout tetap bisa dilakukan saat access token habis). " +
          "Token berbentuk valid tetapi tidak dikenal atau sesinya sudah dicabut tetap menghasilkan 204. " +
          "Hanya sesi terkait yang dicabut.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/RefreshRequest" },
              example: { refresh_token: "<app_refresh_token>" },
            },
          },
        },
        responses: {
          "204": { description: "Sesi dicabut atau token tidak dikenal (tanpa body)", headers: okHeaders },
          "400": errorResponse("Body salah format", "VALIDATION_ERROR"),
          "413": errorResponse("Body melebihi 32 KiB", "PAYLOAD_TOO_LARGE"),
          "415": errorResponse("Content-Type bukan application/json", "UNSUPPORTED_MEDIA_TYPE"),
          "429": errorResponse("Rate limit terlampaui", "RATE_LIMITED", { "Retry-After": { $ref: "#/components/headers/RetryAfter" } }),
          "503": errorResponse("Database sibuk", "SERVICE_UNAVAILABLE"),
        },
      },
    },
    "/health/live": {
      get: {
        tags: ["Health"],
        operationId: "healthLive",
        summary: "Proses hidup",
        responses: {
          "200": {
            description: "OK",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Health" }, example: { status: "ok" } } },
          },
        },
      },
    },
    "/health/ready": {
      get: {
        tags: ["Health"],
        operationId: "healthReady",
        summary: "Database siap dan migrasi lengkap",
        responses: {
          "200": {
            description: "Siap",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Health" }, example: { status: "ok" } } },
          },
          "503": {
            description: "Belum siap",
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/Health" }, example: { status: "unavailable" } },
            },
          },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT", description: "Access token aplikasi dari `/auth/google` atau `/auth/refresh`" },
    },
    headers: {
      XRequestId: { description: "ID request (UUID). Sama dengan `request_id` di body.", schema: requestId },
      CacheControlNoStore: { description: "Selalu `no-store` untuk endpoint /auth", schema: { type: "string", example: "no-store" } },
      RetryAfter: { description: "Detik sebelum boleh mencoba lagi", schema: { type: "integer", minimum: 1 } },
    },
    schemas: {
      GoogleLoginRequest: {
        type: "object",
        additionalProperties: false,
        required: ["id_token"],
        properties: {
          id_token: { type: "string", minLength: 1, maxLength: 16384, description: "Google ID token dari google_sign_in" },
          device_name: { type: "string", maxLength: 100, description: "Metadata tampilan, tidak dipakai untuk autentikasi" },
        },
      },
      RefreshRequest: {
        type: "object",
        additionalProperties: false,
        required: ["refresh_token"],
        properties: { refresh_token: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" } },
      },
      User: {
        type: "object",
        required: ["id", "email", "email_verified", "name", "picture_url", "created_at"],
        properties: {
          id: { type: "string", format: "uuid" },
          email: { type: "string", nullable: true },
          email_verified: { type: "boolean" },
          name: { type: "string", nullable: true },
          picture_url: { type: "string", nullable: true },
          created_at: { type: "string", format: "date-time" },
        },
      },
      Tokens: {
        type: "object",
        required: ["token_type", "access_token", "expires_in", "refresh_token", "refresh_expires_at"],
        properties: {
          token_type: { type: "string", enum: ["Bearer"] },
          access_token: { type: "string" },
          expires_in: { type: "integer", example: 900, description: "Detik" },
          refresh_token: { type: "string" },
          refresh_expires_at: { type: "string", format: "date-time", description: "Batas absolut sesi; tidak bertambah saat refresh" },
        },
      },
      LoginResponse: {
        type: "object",
        required: ["data", "request_id"],
        properties: {
          data: {
            type: "object",
            required: ["user", "tokens", "is_new_user"],
            properties: {
              user: { $ref: "#/components/schemas/User" },
              tokens: { $ref: "#/components/schemas/Tokens" },
              is_new_user: { type: "boolean" },
            },
          },
          request_id: requestId,
        },
      },
      RefreshResponse: {
        type: "object",
        required: ["data", "request_id"],
        properties: {
          data: { type: "object", required: ["tokens"], properties: { tokens: { $ref: "#/components/schemas/Tokens" } } },
          request_id: requestId,
        },
      },
      MeResponse: {
        type: "object",
        required: ["data", "request_id"],
        properties: {
          data: { type: "object", required: ["user"], properties: { user: { $ref: "#/components/schemas/User" } } },
          request_id: requestId,
        },
      },
      ErrorResponse: {
        type: "object",
        required: ["error", "request_id"],
        properties: {
          error: {
            type: "object",
            required: ["code", "message"],
            properties: { code: { type: "string", enum: errorCodes }, message: { type: "string" } },
          },
          request_id: requestId,
        },
      },
      Health: {
        type: "object",
        required: ["status"],
        properties: { status: { type: "string", enum: ["ok", "unavailable"] } },
      },
    },
  },
} as const;
