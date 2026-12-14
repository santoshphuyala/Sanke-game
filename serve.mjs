/**
 * Minimal static file server for local development.
 *
 * The page uses ES modules, so it cannot be opened straight from the
 * filesystem: browsers block module loads over file:// with a CORS error.
 * `npm start` runs this instead, which keeps the project dependency-free.
 * (NFRS Lease Calculator)
 */

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';

const ROOT = resolve(import.meta.dirname);
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.md': 'text/markdown; charset=utf-8',
};

/** Map a URL path to a file inside ROOT, or null if it escapes the root. */
function resolvePath(urlPath) {
    const decoded = decodeURIComponent(urlPath.split('?')[0]);
    const relative = normalize(decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, ''));
    const full = resolve(join(ROOT, relative));
    if (full !== ROOT && !full.startsWith(ROOT + sep)) return null;
    return full;
}

const server = createServer(async (req, res) => {
    const file = resolvePath(req.url ?? '/');

    if (file === null) {
        res.writeHead(403, { 'content-type': 'text/plain' }).end('Forbidden');
        return;
    }

    try {
        const body = await readFile(file);
        res.writeHead(200, {
            'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
            'cache-control': 'no-store',
        });
        res.end(body);
    } catch (error) {
        const missing = error.code === 'ENOENT' || error.code === 'EISDIR';
        res.writeHead(missing ? 404 : 500, { 'content-type': 'text/plain' });
        res.end(missing ? 'Not found' : 'Internal error');
    }
});

server.listen(PORT, HOST, () => {
    console.log(`NFRS Lease Calculator running at http://localhost:${PORT}`);
});
