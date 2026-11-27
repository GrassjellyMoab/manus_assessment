import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { home, parseSpec } from './store.js';

export const MANIFEST = 'mrlebron-plugin.json';

/**
 * Fetches a plugin from a local file, a git repo, or a raw URL.
 * @returns {Promise<{spec, source, dir?, sha?, skill?, note?}>}
 */
export async function fetchPlugin(source) {
  const git = parseGit(source);
  if (git) return fromGit(git, source);
  if (/^https?:\/\//.test(source)) {
    const res = await fetch(source);
    if (!res.ok) throw new Error(`GET ${source} failed: ${res.status}`);
    return { spec: parseSpec(await res.json()), source };
  }
  const file = path.resolve(source.replace(/^~(?=\/|$)/, os.homedir()));
  if (!fs.existsSync(file)) throw new Error(`Not a file, URL or git source: ${source}`);
  const dir = path.dirname(file);
  return { spec: parseSpec(JSON.parse(fs.readFileSync(file, 'utf8'))), source: file, dir, skill: readSkill(dir) };
}

/**
 * github:owner/repo[/sub/path][#ref], https://github.com/owner/repo[/tree/ref[/sub/path]],
 * or git:<any git url>[#ref].
 */
export function parseGit(source) {
  const gh = (owner, repo, ref, sub) => ({ url: `https://github.com/${owner}/${repo}.git`, key: [owner, repo, sub].filter(Boolean).join('-').replace(/[^\w.-]/g, '_'), ref, sub });
  let m = source.match(/^github:([\w.-]+)\/([\w.-]+?)(?:\/([^#]+?))?\/?(?:#(.+))?$/);
  if (m) return gh(m[1], m[2], m[4], m[3]);
  m = source.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^/]+)(?:\/(.+?))?)?\/?$/);
  if (m) return gh(m[1], m[2], m[3], m[4]);
  m = source.match(/^git:(.+?)(?:#(.+))?$/);
  if (m) return { url: m[1], key: path.basename(m[1], '.git').replace(/[^\w.-]/g, '_'), ref: m[2] };
  return null;
}

function clone({ url, key, ref }) {
  const dir = path.join(home(), 'src', key);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const git = (...a) => execFileSync('git', a, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  try {
    git('clone', '--depth', '1', ...(ref ? ['--branch', ref] : []), url, dir);
  } catch (e) {
    if (!ref) throw new Error(`git clone ${url} failed: ${e.stderr?.toString().trim() || e.message}`);
    fs.rmSync(dir, { recursive: true, force: true });
    git('clone', url, dir);
    git('-C', dir, 'checkout', ref);
  }
  return { dir, sha: git('-C', dir, 'rev-parse', 'HEAD') };
}

function fromGit(src, source) {
  const { dir: repoDir, sha } = clone(src);
  const dir = src.sub ? path.join(repoDir, src.sub) : repoDir;
  if (!fs.existsSync(dir)) throw new Error(`${source}: path "${src.sub}" does not exist in the repo`);
  const skill = readSkill(dir);
  const manifest = path.join(dir, MANIFEST);
  if (fs.existsSync(manifest)) {
    return { spec: parseSpec(JSON.parse(fs.readFileSync(manifest, 'utf8'))), source, dir, sha, skill };
  }
  const derived = deriveFromPackage(dir, src, sha);
  if (!derived) {
    throw new Error(`${source} has no ${MANIFEST} and no recognizable Python package. Write a config that runs it (see docs/PLUGINS.md).`);
  }
  return { spec: parseSpec(derived.raw), source, dir, sha, skill, note: derived.note };
}

/** A Python MCP server on GitHub needs no manifest: its console script is the launch command, pinned to the cloned commit. */
function deriveFromPackage(dir, { url, sub }, sha) {
  const file = path.join(dir, 'pyproject.toml');
  if (!fs.existsSync(file)) return null;
  const toml = fs.readFileSync(file, 'utf8');
  const script = toml.match(/\[project\.scripts\]\s*\n(?:\s*#.*\n)*\s*"?([\w.-]+)"?\s*=/)?.[1];
  if (!script) return null;
  const field = (k) => toml.match(new RegExp(`^${k}\\s*=\\s*"([^"]*)"`, 'm'))?.[1] ?? '';
  const name = script.replace(/^mcp-server-/, '').toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  const from = `git+${url}@${sha}${sub ? `#subdirectory=${sub}` : ''}`;
  return {
    raw: { name, version: field('version') || sha.slice(0, 7), description: field('description'), command: 'uvx', args: ['--from', from, script] },
    note: `no ${MANIFEST} in the repo; launch command derived from pyproject.toml and pinned to ${sha.slice(0, 10)}`,
  };
}

function readSkill(dir) {
  const f = path.join(dir, 'SKILL.md');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : undefined;
}
