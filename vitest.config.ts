import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // 用线程池而不是子进程池：更快，也不会在受限环境里被 spawn 拦住
    pool: "threads",
  },
});
