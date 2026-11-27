import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const MOUNTS = { '/shared/': join(ROOT, 'shared'), '/': join(ROOT, 'public') };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

async function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x');
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const mount = pathname.startsWith('/shared/') ? '/shared/' : '/';
  const base = MOUNTS[mount];
  const file = normalize(join(base, pathname.slice(mount.length)));
  if (!file.startsWith(base + sep)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  }
}

// The whole game runs in the browser; the server only hands out files.
export function startServer({ port = Number(process.env.PORT) || 6767, host = process.env.HOST || '0.0.0.0', log = console.log } = {}) {
  const server = http.createServer((req, res) => {
    if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}'); return; }
    serveStatic(req, res);
  });
  return new Promise((resolveStart, rejectStart) => {
    server.once('error', rejectStart);
    server.listen(port, host, () => {
      server.off('error', rejectStart);
      const actual = server.address().port;
      log(`Squeak Circuit on http://localhost:${actual}`);
      resolveStart({
        port: actual,
        close: () => new Promise((done) => { server.close(() => done()); server.closeAllConnections(); }),
      });
    });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().catch((err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${err.port} is already in use. Stop the other process (lsof -nP -iTCP:${err.port} -sTCP:LISTEN) or pick another port: PORT=7000 npm start`);
    } else {
      console.error('Server failed to start:', err.message);
    }
    process.exit(1);
  });
}
