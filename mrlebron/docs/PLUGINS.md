# Plugin protocol

A MrLebron plugin is any MCP server that speaks JSON-RPC over stdio. The host never imports plugin code and has no knowledge of what a plugin does. It launches the command, runs `initialize`, calls `tools/list`, and calls `tools/call`. Tool names, descriptions, input schemas and behavior come from the server.

## Config format

One JSON file describes how to launch a server.

```json
{
  "name": "time",
  "version": "2026.11.18",
  "description": "Current time and timezone conversion.",
  "command": "uvx",
  "args": ["mcp-server-time==2026.11.18", "--local-timezone", "${config.timezone}"],
  "env": { "SOME_VAR": "${config.something}" },
  "config": {
    "timezone": { "default": "Asia/Singapore", "description": "IANA timezone" }
  }
}
```

| Field | Required | Meaning |
|---|---|---|
| `name` | yes | Unique id, `[a-z0-9][a-z0-9_-]*`. Becomes the tool prefix `name__tool` in `ask`. |
| `command` | yes | Executable to spawn. |
| `args` | no | Argument array. |
| `env` | no | Extra environment, merged over the host's environment. |
| `config` | no | User-settable keys. Each needs a string `default`. |
| `version`, `description` | no | Shown by `list` and `inspect`. |

Templates expand in `args` and `env` values.

- `${config.key}` is the user's value (`mrlebron config <plugin> key=value`) or the declared default.
- `${home}` is `$MRLEBRON_HOME` (default `~/.mrlebron`).
- `${dir}` is the directory holding the config, or the cloned repo for git installs. It is also the working directory.

Pin versions in `args` (`pkg==1.2.3`, `pkg@1.2.3`). The host does not resolve or update dependencies. `uvx`, `npx`, `node`, `python3` or any binary does that on launch.

## Install sources

```
mrlebron install ./plugins/time.json                 # local file
mrlebron install github:owner/repo[/sub/dir][#ref]   # manifest in the repo, or a Python MCP server
mrlebron install https://github.com/owner/repo        # same
mrlebron install git:<any git url>[#ref]             # GitLab, self-hosted, file://
mrlebron install https://example.com/plugin.json     # raw config URL
```

Git installs clone to `$MRLEBRON_HOME/src/`, record the commit SHA, and read `mrlebron-plugin.json` from the repo root, or from the sub directory when the link has one (`github:owner/repo/src/fetch`, or a `/tree/main/src/fetch` URL).

If the repo has no `mrlebron-plugin.json` but is a Python package with a `[project.scripts]` entry, MrLebron derives the launch command itself: `uvx --from git+<repo>@<commit>#subdirectory=<path> <script>`. The plugin is pinned to the commit it cloned, and the install prompt says the command was derived. Example, a real third-party server with no manifest:

```
mrlebron install https://github.com/modelcontextprotocol/servers/tree/main/src/fetch
``` If the repo has a `SKILL.md`, its text is added to the agent's system prompt while the plugin is enabled.

Every install prints the exact command, args, env and cwd and asks for confirmation. Non-interactive runs need `--yes`. Installed plugins are **disabled** until `mrlebron enable`.

### Existing MCP servers that ship no manifest

Python servers need nothing. For Node servers and others with no `mrlebron-plugin.json`, write a config whose command runs the server straight from its source.

```json
{
  "name": "time-from-git",
  "command": "uvx",
  "args": ["--from", "git+https://github.com/modelcontextprotocol/servers@<commit>#subdirectory=src/time", "mcp-server-time"]
}
```

```json
{
  "name": "some-node-server",
  "command": "npx",
  "args": ["-y", "github:owner/repo#<commit>"]
}
```

Host the file in a gist or repo and install it by raw URL, or keep it local. No host code changes either way.

## Writing a server from scratch

`examples/dice-plugin/` is a complete plugin in 40 lines of dependency-free Python. A server needs to answer `initialize`, `tools/list` and `tools/call` with newline-delimited JSON-RPC on stdin and stdout, and must write logs to stderr only. Any MCP SDK does this for you.

Install it from a git repo and the host picks it up:

```
mrlebron install git:file://$PWD/examples/dice-plugin --yes
mrlebron enable dice
mrlebron run dice roll sides=20 count=3
```

## Lifecycle

`install` saves disabled. `inspect` launches the server and prints its tools and schemas, whether enabled or not. `config` shows or sets declared keys. `enable` and `disable` gate `run` and `ask`. `remove` forgets the plugin and keeps its data files. State lives in `$MRLEBRON_HOME/plugins.json`.

## Trust model

Plugins run with your user's permissions and the host's environment. Review the printed command before confirming. The agent can install and enable plugins through the only two host-owned tools, `mrlebron_install_plugin` and `mrlebron_enable_plugin`, and each asks you first.
