import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

function fail(message) {
  console.error("[失败]", message);
  process.exitCode = 1;
}

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 18) || (major === 23 && minor < 6)) {
  fail("请安装 Node.js 24 LTS");
  process.exit(1);
}
console.log("[通过] Node", process.version);
if (existsSync(".env")) process.loadEnvFile();
const require = createRequire(import.meta.url);
const manifest = require("../package.json");
for (const name of Object.keys(manifest.dependencies)) {
  try {
    require.resolve(name === "@modelcontextprotocol/sdk" ? name + "/server/stdio.js" : name);
  } catch {
    fail(`缺少运行依赖 ${name}，请运行 npm ci`);
  }
}
try {
  const html = readFileSync("dist/index.html", "utf8");
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)];
  if (!assets.length || assets.some(([, file]) => !existsSync("dist" + file))) {
    fail("前端资源不完整，请运行 npm run build");
  } else console.log("[通过] 前端构建");
} catch {
  fail("无法读取 dist/index.html，请运行 npm run build");
}

const { resolveDbPath } = await import("../src/server/db.ts");
const file = resolveDbPath();
if (!existsSync(file)) {
  console.log("[提示] 数据库尚未创建，请确认路径", file);
} else {
  const { DatabaseSync } = await import("node:sqlite");
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    db.prepare("SELECT id FROM events LIMIT 1").get();
    console.log("[通过] 日程表可读", file);
  } catch {
    fail("无法读取日程表，请检查 DAYLINE_DB 和文件权限");
  } finally {
    db?.close();
  }
}

const port = Number(process.env.PORT ?? 5178);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  fail("PORT 应为 1 到 65535 的整数");
} else {
  const url = `http://127.0.0.1:${port}`;
  try {
    const response = await fetch(url + "/api/health", {
      signal: AbortSignal.timeout(3000), redirect: "error",
    });
    const body = await response.json();
    if (response.ok && body?.ok === true && body.name === "dayline") {
      console.log("[通过] Dayline 正在运行", url);
    } else if (response.status === 401 && body?.pinRequired) {
      console.log("[提示] 服务要求访问码，请在浏览器确认", url);
    } else fail(`端口 ${port} 未返回正常的 Dayline 健康状态`);
  } catch (error) {
    if (error.cause?.code === "ECONNREFUSED") {
      console.log("[提示] 服务未启动，构建后运行 npm start", url);
    } else fail(`端口 ${port} 响应异常，请检查服务日志或端口占用`);
  }
}
