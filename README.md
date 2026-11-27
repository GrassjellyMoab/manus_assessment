# Manus assessment

This repository holds seven projects built for the Manus assessment. Each project is a standalone folder with its own README. Each README states the original problem statement and gives a setup guide.

| Project | Problem | Stack | Setup guide |
|---|---|---|---|
| [chrome-agent](chrome-agent/) (Norbel) | A Chrome Side Panel agent that carries out tasks on real web pages | TypeScript, Chrome extension, Playwright | [chrome-agent/README.md](chrome-agent/README.md#setup) |
| [leaveby](leaveby/) | A macOS desktop app that tells Singapore commuters when to leave, from live bus, MRT, and weather data | Electron, React, TypeScript | [leaveby/README.md](leaveby/README.md#setup) |
| [mrlebron](mrlebron/) | A local AI agent harness with a CLI, where every capability is an MCP plugin | Node.js, MCP over stdio | [mrlebron/README.md](mrlebron/README.md#setup) |
| [p2p-chat](p2p-chat/) | An end-to-end encrypted group chat with a relay server that cannot read messages | React, Vite, Node.js, SQLite | [p2p-chat/README.md](p2p-chat/README.md#setup) |
| [squeak-circuit](squeak-circuit/) | A browser hamster-ball racing game, solo or two players on one keyboard | Canvas, Node.js | [squeak-circuit/README.md](squeak-circuit/README.md#setup) |
| [terminal-mcp](terminal-mcp/) | An MCP server that gives agents persistent, controllable terminal sessions | TypeScript, node-pty, MCP | [terminal-mcp/README.md](terminal-mcp/README.md#setup) |
| [voice-input](voice-input/) | A macOS menu bar app. Hold a key, talk, and the cleaned text appears in the focused field | Swift, SwiftPM | [voice-input/README.md](voice-input/README.md#setup-guide) |

## Common requirements

- Node 20 or later for the Node and Electron projects. `p2p-chat` needs Node 22.13 or later.
- macOS 13 or later and the Xcode command line tools for `voice-input`.
- An OpenRouter API key for `chrome-agent`, `voice-input`, the OpenRouter preset in `mrlebron`, and the AI adjustments in `leaveby`. `leaveby` can also use `LTA_ACCOUNT_KEY` and `GOOGLE_MAPS_API_KEY`.

Some scripts read keys from a `.env` file in the repository root. Copy [.env.example](.env.example) to `.env` and fill it in. The root `.gitignore` excludes `.env`.

## How this repository is built

The projects are developed in separate folders, some with their own git history. [publish.sh](publish.sh) copies each project into a clean checkout, applies each project's `.gitignore`, refuses to commit any key value from `.env`, and pushes. Run `PUSH=1 ./publish.sh` from the source folder to update this repository.
