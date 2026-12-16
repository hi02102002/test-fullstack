import { defineConfig } from "vitest/config";

// Các file test dùng chung một Postgres và tự reset dữ liệu: chạy tuần tự.
export default defineConfig({
	test: { fileParallelism: false },
});
