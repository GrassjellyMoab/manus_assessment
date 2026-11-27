# MrLebron

A local AI agent harness with a CLI. The host has no built-in capabilities. Every capability is a plugin: an MCP server launched over stdio.

## Problem statement

> Build a local AI agent harness that supports plugins. Users can install, inspect, configure, enable and run plugins. Plugin developers can add new capabilities to the host by following a clear protocol. The product should be a CLI.
>
> Also provide at least two plugins that are meaningfully different, and use them to prove that the plugin mechanism really extends the host rather than hard-coding features into the main program.

The build also had to meet these extra requirements:

- Use MCP over stdio as the plugin protocol, and start with an empty plugin roster.
- Install plugins from a local config file, and from other sites such as GitHub, without changing host code.
- Make the agent aware of the harness so it can install new plugins itself.
- Ship pinned configs for two published servers: Time (`mcp-server-time`, default timezone `Asia/Singapore`) and Memory (`@modelcontextprotocol/server-memory`, stored in a dedicated demo file).
- Show every tool call in the terminal so it is clear which plugin did the work.

## Setup

```
npm install          # once, in this directory
node bin/mrlebron.js help      # or: npm link, then `mrlebron help`
```

Requires Node 20+. The Time plugin needs `uv` (`uvx`). The Memory plugin needs `npx`. `ask` needs an OpenAI-compatible endpoint with tool calling, for example Ollama (`ollama pull qwen3:8b`).

Then install and try the two shipped plugins, as shown in [The two shipped plugins](#the-two-shipped-plugins), or run `./demo.sh` for the whole flow in a throwaway home.

## Commands

| Command | What it does |
|---|---|
| `install <source> [--yes]` | Save a plugin, disabled. Prints the exact launch command and asks first. |
| `list` | Installed plugins and their state. Starts empty. |
| `inspect <plugin>` | Launch it and print its server info, tools and input schemas. |
| `config <plugin> [key=value ...]` | Show or set declared config keys. |
| `enable` / `disable` / `remove <plugin>` | Gate or forget a plugin. |
| `run <plugin> <tool> [key=value ...] [--json '{...}']` | Call one tool directly. |
| `ask "<prompt>" [--model m] [--base-url u] [--max-steps n] [--yes]` | A local model discovers and calls enabled tools. |

`ask` defaults to `qwen3:8b` at `http://localhost:11434/v1`. Override with flags or `MRLEBRON_MODEL` and `MRLEBRON_BASE_URL`. Every call prints as it happens:

```
→ [time] get_current_time {"timezone":"Asia/Tokyo"}
← {"timezone":"Asia/Tokyo","datetime":"2026-11-27T11:34:08+09:00", ...}
→ [memory] create_entities {...}
```

## Choosing a model

Any OpenAI-compatible endpoint with tool calling works. Presets:

```
export OPENROUTER_API_KEY=sk-or-...    # your key, never stored by MrLebron
mrlebron model openrouter              # minimax/minimax-m3 via https://openrouter.ai/api/v1
mrlebron model openrouter <model-id>   # any other OpenRouter model
mrlebron model ollama [name]           # local, default qwen3:8b
mrlebron model custom <baseUrl> <model> [KEY_ENV_VAR]
```

Inside the shell the same thing is `/model ...` and takes effect immediately. If `OPENROUTER_API_KEY` is set and you have not chosen anything, OpenRouter is used automatically. The choice is saved in `$MRLEBRON_HOME/settings.json` (the key's variable name only, never the key). Flags and `MRLEBRON_MODEL` / `MRLEBRON_BASE_URL` override it.

## Interactive shell

Run `mrlebron` with no arguments (in a terminal) to open a full-screen shell with a bouncing-basketball loader. Slash commands drop the `mrlebron` prefix (`/list`, `/install <source>`, `/inspect time`, `/enable time`, `/run time get_current_time`). Plain text goes to the agent, which keeps plugins connected and remembers the conversation. Plugin changes apply on the next message. Tab completes commands and plugin names. `/help` lists everything, `/exit` or Ctrl+D leaves.

### Guided demo

```
demo/reset.sh     # rebuild demo/project and wipe demo/home (your real ~/.mrlebron is never touched)
demo/start.sh     # open the shell against the demo home
/demo-workflow    # inside the shell: 15 steps, Enter runs each one
```

`demo/workflow.json` holds the steps. Re-run `demo/reset.sh` to start over from an empty roster.

## The two shipped plugins

| Config | Server | Pinned | Configured by |
|---|---|---|---|
| `plugins/time.json` | `mcp-server-time` (PyPI, via `uvx`) | 2026.11.18 | `timezone`, default `Asia/Singapore`, passed as `--local-timezone` |
| `plugins/memory.json` | `@modelcontextprotocol/server-memory` (npm, via `npx`) | 2.2.1 | `file`, default `$MRLEBRON_HOME/data/memory-demo.jsonl`, passed as `MEMORY_FILE_PATH` |

Both go through the same install, discovery and call path. Nothing in `src/` mentions time, memory or any tool name.

```
mrlebron install plugins/time.json
mrlebron install plugins/memory.json
mrlebron inspect time
mrlebron enable time && mrlebron enable memory
mrlebron run time get_current_time
mrlebron ask "What time is it in Tokyo? Remember that I like Tokyo."
```

`./demo.sh` runs the whole story in a throwaway home, including memory surviving across processes.

## Installing from GitHub, and the agent installing for itself

```
mrlebron install github:owner/repo          # repo with mrlebron-plugin.json
mrlebron install https://host/plugin.json   # raw config
```

Python MCP servers on GitHub need no manifest at all. MrLebron reads the repo's `pyproject.toml`, derives the `uvx --from git+...@<commit>` command and pins it. The guided demo has the agent install the `fetch` server from `https://github.com/modelcontextprotocol/servers/tree/main/src/fetch` this way. Other servers work with a one-file config that runs them from source (`uvx --from git+https://...`, `npx github:owner/repo`). See [docs/PLUGINS.md](docs/PLUGINS.md).

The agent knows this. Its system prompt explains the harness, and it has two host tools, `mrlebron_install_plugin` and `mrlebron_enable_plugin`. Ask for a capability it lacks and it can propose an install. You approve the printed command, the new tools appear in the same conversation, and it calls them. SKILL.md files shipped in a plugin repo are added to its prompt.

## Tests

`npm test` runs plugin lifecycle, validation and the agent self-extension flow against a git-installed plugin and a scripted model endpoint. It needs no network or model. The real Time and Memory servers are exercised by `demo.sh`.

## Layout

```
bin/mrlebron.js   entry
src/cli.js        commands
src/ops.js        install, enable, config (shared by CLI and agent)
src/install.js    local file, git, URL sources
src/store.js      state, config validation, template expansion
src/mcp.js        MCP stdio client wrapper
src/agent.js      tool-calling loop
plugins/          ready-to-install configs
examples/         a from-scratch plugin repo
```
