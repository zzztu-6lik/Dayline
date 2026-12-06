import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcpServer } from "../server/mcp.ts";

// 注意：stdio 模式下 stdout 是协议通道，日志一律走 stderr。
async function main() {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[dayline] MCP server ready on stdio");
}

main().catch((error) => {
  console.error("[dayline] MCP server failed:", error);
  process.exit(1);
});
