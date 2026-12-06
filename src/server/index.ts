import { createServer } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getRequestListener } from "@hono/node-server";
import type { ViteDevServer } from "vite";
import { createApi } from "./api.ts";
import { getDb, resolveDbPath } from "./db.ts";
import { authorized, lanAddress, lanEnabled } from "./net.ts";
import { startDigestScheduler } from "./scheduler.ts";
import { ensureSeriesHorizon } from "./service.ts";
import { getSettings, saveSettings } from "./settings.ts";

function ensurePin(): string {
  const existing = getSettings().lanPin;
  if (existing) return existing;
  const generated = String(Math.floor(100_000 + Math.random() * 900_000));
  saveSettings({ lanPin: generated });
  return generated;
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const isProd = process.argv.includes("--prod") || process.env.NODE_ENV === "production";
const port = Number(process.env.PORT ?? 5178);

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json",
};

const distDir = path.join(root, "dist");

function serveStatic(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) {
  const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
  let filePath = path.join(distDir, urlPath);
  if (!filePath.startsWith(distDir)) {
    res.statusCode = 403;
    res.end("Forbidden");
    return;
  }
  if (urlPath === "/" || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(distDir, "index.html");
  }
  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.statusCode = 404;
      res.end("Not found. 先运行 npm run build");
      return;
    }
    res.setHeader("content-type", MIME[path.extname(filePath)] ?? "application/octet-stream");
    res.end(data);
  });
}

async function main() {
  // 提前建表，避免 Web 和 MCP 两个进程同时首次初始化
  getDb();

  // 重复日程只预生成到一个滚动窗口，冷启动时补齐
  const added = ensureSeriesHorizon();
  if (added > 0) console.log(`[dayline] 补齐了 ${added} 次重复日程`);

  const app = createApi();
  const apiListener = getRequestListener(app.fetch);

  // 局域网访问是可选的：默认只绑回环地址，别人连不上。
  // 打开后要访问码，否则同一个 Wi-Fi 下谁都能改你的日历。
  const lan = lanEnabled();
  const pin = lan ? ensurePin() : "";
  const bindHost = lan ? "0.0.0.0" : "127.0.0.1";

  let vite: ViteDevServer | null = null;
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    vite = await createViteServer({
      configFile: path.join(root, "vite.config.ts"),
      server: { middlewareMode: true },
      appType: "spa",
    });
  }

  const server = createServer((req, res) => {
    const url = req.url ?? "/";
    if (url.startsWith("/api")) {
      if (lan && !authorized(req, pin)) {
        res.writeHead(401, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: "需要访问码", pinRequired: true }));
        return;
      }
      void apiListener(req, res);
      return;
    }
    if (vite) {
      vite.middlewares(req, res, () => {
        res.statusCode = 404;
        res.end("Not found");
      });
      return;
    }
    serveStatic(req, res);
  });

  server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      console.error(`端口 ${port} 已被占用。换一个端口：PORT=5179 npm run dev`);
      process.exit(1);
    }
    throw error;
  });

  server.listen(port, bindHost, () => {
    const mode = isProd ? "production" : "development";
    console.log(`\n  Dayline  ${mode}`);
    console.log(`  ➜  http://localhost:${port}`);
    console.log(`  ➜  db: ${resolveDbPath()}`);
    if (lan) {
      const address = lanAddress();
      console.log(`  ➜  手机访问：${address ? `http://${address}:${port}` : "没找到局域网地址"}`);
      console.log(`  ➜  访问码：${pin}`);
    }
    console.log("");
  });

  startDigestScheduler();

  const shutdown = async () => {
    await vite?.close();
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error("[dayline] 启动失败：", error);
  process.exit(1);
});
