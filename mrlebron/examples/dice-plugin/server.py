"""Minimal MCP server over stdio: newline-delimited JSON-RPC 2.0. No dependencies."""
import json, random, sys

rng = random.Random(int(sys.argv[sys.argv.index("--seed") + 1]) if "--seed" in sys.argv else None)

TOOLS = [{
    "name": "roll",
    "description": "Roll dice. Returns the individual rolls and their sum.",
    "inputSchema": {"type": "object", "properties": {
        "sides": {"type": "integer", "minimum": 2, "default": 6},
        "count": {"type": "integer", "minimum": 1, "maximum": 100, "default": 1}}},
}]


def handle(method, params):
    if method == "initialize":
        return {"protocolVersion": params.get("protocolVersion", "2025-03-26"),
                "capabilities": {"tools": {}}, "serverInfo": {"name": "dice", "version": "0.1.0"}}
    if method == "tools/list":
        return {"tools": TOOLS}
    if method == "tools/call":
        a = params.get("arguments") or {}
        rolls = [rng.randint(1, a.get("sides", 6)) for _ in range(a.get("count", 1))]
        return {"content": [{"type": "text", "text": json.dumps({"rolls": rolls, "sum": sum(rolls)})}]}
    if method == "ping":
        return {}
    raise KeyError(method)


for line in sys.stdin:
    msg = json.loads(line)
    if "id" not in msg:
        continue
    try:
        out = {"jsonrpc": "2.0", "id": msg["id"], "result": handle(msg["method"], msg.get("params", {}))}
    except KeyError:
        out = {"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32601, "message": "Method not found"}}
    print(json.dumps(out), flush=True)
