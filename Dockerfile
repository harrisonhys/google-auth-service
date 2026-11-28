ARG BUN_VERSION=1.1.42
ARG ALPINE_VERSION=3.20

FROM oven/bun:${BUN_VERSION}-alpine AS build
WORKDIR /app
COPY package.json bun.lock* bun.lockb* ./
RUN bun install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
COPY test ./test
# Binary dikompilasi di musl asli (cross-compile target musl menghasilkan binary glibc pada Bun 1.1.42).
RUN bun test && bun build --compile --minify src/cli/main.ts --outfile /out/auth-service
RUN mkdir -p /out/data

FROM alpine:${ALPINE_VERSION}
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
