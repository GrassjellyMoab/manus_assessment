#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";
import { SessionManager } from "./session.js";

const num = (name: string, fallback: number) => Number(process.env[name]) || fallback;
const { server, manager } = createServer(
  new SessionManager({
    maxRunning: num("TERMINAL_MCP_MAX_RUNNING", 16),
    maxRetained: num("TERMINAL_MCP_MAX_RETAINED", 64),
    bufferCap: num("TERMINAL_MCP_BUFFER_CHARS", 1_000_000),
  }),
);

let closing = false;
const shutdown = (code: number) => {
  if (closing) return;
  closing = true;
  manager.shutdown();
  process.exit(code);
};

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
process.on("SIGHUP", () => shutdown(0));
process.stdin.on("end", () => shutdown(0));
process.stdin.on("close", () => shutdown(0));
process.on("exit", () => manager.shutdown());
process.on("uncaughtException", (e) => {
  console.error("terminal-mcp fatal:", e);
  shutdown(1);
});

await server.connect(new StdioServerTransport());
console.error("terminal-mcp ready (stdio)");
