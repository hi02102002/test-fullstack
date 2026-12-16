# GoFind AI Assistant — một image cho web (UI + API). Postgres chạy ở service riêng.
FROM node:24-alpine AS base
RUN corepack enable
WORKDIR /app

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile
# varlock kiểm tra env lúc build; giá trị thật được đọc lúc chạy (compose). Giá trị này không vào bundle.
RUN DATABASE_URL=postgresql://build-only:build-only@localhost:5432/build-only pnpm --filter web build

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app /app
WORKDIR /app/apps/web
EXPOSE 3000
# Khi khởi động: áp migration SQL, nạp dữ liệu mẫu nếu DB trống (xem apps/web/src/services.ts).
CMD ["node", "/app/apps/web/node_modules/srvx/bin/srvx.mjs", "serve", "--prod", "--host", "0.0.0.0", "--port", "3000", "--entry", "dist/server/server.js", "--static", "../client"]
