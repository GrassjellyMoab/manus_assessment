import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { resolve } from './store.js';

/** A live MCP-over-stdio connection to one installed plugin. */
export class Plugin {
  constructor(name, client, transport, stderrTail) {
    this.name = name;
    this.client = client;
    this.transport = transport;
    this.stderrTail = stderrTail;
  }

  static async connect(name, rec) {
    const r = resolve(rec);
    const transport = new StdioClientTransport({
      command: r.command,
      args: r.args,
      cwd: r.cwd,
      env: { ...process.env, ...r.env },
      stderr: 'pipe',
    });
    const tail = [];
    transport.stderr?.on('data', (d) => { tail.push(String(d)); if (tail.length > 20) tail.shift(); });
    const client = new Client({ name: 'mrlebron', version: '0.1.0' });
    try {
      await client.connect(transport, { timeout: 60_000 });
    } catch (e) {
      await transport.close().catch(() => {});
      throw new Error(`Plugin "${name}" failed to start (${r.command} ${r.args.join(' ')}): ${e.message}\n${tail.join('').trim()}`);
    }
    return new Plugin(name, client, transport, tail);
  }

  get serverInfo() { return this.client.getServerVersion(); }

  async listTools() {
    const tools = [];
    let cursor;
    do {
      const page = await this.client.listTools({ cursor });
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);
    return tools;
  }

  callTool(tool, args) {
    return this.client.callTool({ name: tool, arguments: args });
  }

  close() { return this.client.close(); }
}

export function resultText(result) {
  const text = (result.content ?? []).map((c) => (c.type === 'text' ? c.text : `[${c.type} content]`)).join('\n');
  return result.isError ? `ERROR: ${text}` : text;
}
