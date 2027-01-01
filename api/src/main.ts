import { Elysia, t } from 'elysia';

import fs from 'node:fs';
import path from 'node:path';

import mime from 'mime/lite';

import auth from './endpoints/auth';
import files, { isReservedPath, removeExpired } from './endpoints/files';

import sessionStore from './stores/sessionStore';

import { getNameExt } from '../../shared/pathUtil';

const serve = new Elysia({ name: 'serve' });

const distDir = path.resolve(import.meta.dirname, '../../app/dist');
const cachedIndex = fs.readFileSync(path.join(distDir, 'index.html'), 'utf-8');

const USER_PLACEHOLDER = 'window.USER = null;';

const renderIndex = (username?: string) => username
    ? cachedIndex.replace(USER_PLACEHOLDER, `window.USER = ${JSON.stringify({ username, apiKeys: !!process.env.VOAUTH_SIGNING_KEY }).replace(/</g, '\\u003c')};`)
    : cachedIndex;

const assetDir = path.join(distDir, '__');
const assets = fs.readdirSync(assetDir);

for (const a of assets) serve.get(`/__/${a}`, () => new Response(
    fs.createReadStream(path.join(assetDir, a)),
    { headers: { 'content-type': mime.getType(a) || 'application/octet-stream' } }
));

const fileDir = path.join(import.meta.dirname, '..', 'files');
if (!fs.existsSync(fileDir)) fs.mkdirSync(fileDir);

const scanForSymlinks = (dir: string, baseDir: string = dir) => {
    try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isSymbolicLink()) {
                console.warn(`symlink removed (this is BAD): ${path.relative(baseDir, fullPath)}`);
                fs.unlinkSync(fullPath);
            } else if (entry.isDirectory()) scanForSymlinks(fullPath, baseDir);
        }
    } catch (error) {
        console.warn(`Failed to scan directory ${dir}:`, error);
    }
};

scanForSymlinks(fileDir);

const isText = (filePath: string) => {
    const sample = Buffer.alloc(8192);
    const fd = fs.openSync(filePath, 'r');
    const read = fs.readSync(fd, sample, 0, sample.length, 0);
    fs.closeSync(fd);

    if (sample.subarray(0, read).includes(0)) return false;

    try {
        new TextDecoder('utf-8', { fatal: true }).decode(sample.subarray(0, read), { stream: true });
        return true;
    } catch {
        return false;
    }
};

const app = new Elysia()
    .get('/', ({ cookie: { session } }) => {
        const username = session.value ? sessionStore.getUser(session.value) : undefined;
        return new Response(renderIndex(username), { headers: { 'Content-Type': 'text/html' } });
    }, { cookie: t.Object({ session: t.Optional(t.String()) }) })
    .get('/&', () => new Response(null, { status: 301, headers: { Location: '/' } }))
    .get('/&/file', () => new Response(null, { status: 301, headers: { Location: '/' } }))
    .get('/&/config', () => new Response(null, { status: 301, headers: { Location: '/' } }))
    .all('/*', ({ path: p, cookie: { cp }, query: { d, x }, headers: { accept, range: rangeHeader } }) => {
        const requestedPath = path.join(fileDir, decodeURIComponent(p));
        if (!requestedPath.startsWith(fileDir + path.sep)) return new Response(null, { status: 404 });
        if (isReservedPath(requestedPath)) return new Response(null, { status: 404 });

        removeExpired(requestedPath);

        if (fs.existsSync(requestedPath) && fs.statSync(requestedPath).isFile()) {
            const authPath = requestedPath + '.auth';

            if (fs.existsSync(authPath)) {
                const password = fs.readFileSync(authPath, 'utf8');

                if (!x) {
                    cp.value = 'a';
                    cp.expires = new Date(Date.now() + 5 * 60 * 1000);
                    cp.path = '/';
                    cp.httpOnly = false;
                    return new Response(cachedIndex, { status: 401 });
                }

                try {
                    if (atob(x) !== password) throw 'haha!';
                } catch {
                    cp.value = 'i';
                    cp.expires = new Date(Date.now() + 5 * 60 * 1000);
                    cp.path = '/';
                    cp.httpOnly = false;
                    return new Response(cachedIndex, { status: 401 });
                }
            }

            const size = fs.statSync(requestedPath).size;
            const range = rangeHeader?.match(/^bytes=(\d*)-(\d*)$/);

            let start = 0;
            let end = size - 1;

            if (range) {
                if (range[1]) {
                    start = Number(range[1]);
                    if (range[2]) end = Math.min(Number(range[2]), size - 1);
                } else if (range[2]) start = Math.max(size - Number(range[2]), 0);

                if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
            }

            const type = mime.getType(requestedPath) || 'application/octet-stream';
            const canRunScript = /html|xml/.test(type);
            const isAsset = /^(text\/(css|javascript)|application\/(json|pdf))$/.test(type) || (/^(image|audio|video|font)\//.test(type) && !(type === 'video/mp2t' && isText(requestedPath)));
            const showAsText = !canRunScript && !isAsset && isText(requestedPath);
            const download = typeof d === 'string' || canRunScript || (!isAsset && !showAsText);

            const headers: Record<string, string> = {
                'content-type': showAsText ? 'text/plain; charset=utf-8' : type,
                'content-disposition': download ? `attachment; filename*=UTF-8''${encodeURIComponent(getNameExt(requestedPath))}` : 'inline',
                'x-content-type-options': 'nosniff',
                'accept-ranges': 'bytes',
                'content-length': String(size ? end - start + 1 : 0)
            };

            if (range) headers['content-range'] = `bytes ${start}-${end}/${size}`;

            return new Response(size ? fs.createReadStream(requestedPath, { start, end }) : null, { status: range ? 206 : 200, headers });
        }

        if (accept?.includes('text/html')) return new Response(
            fs.createReadStream(path.join(import.meta.dirname, '../../app/dist/404.html')),
            { status: 404, headers: { 'Content-Type': 'text/html' } }
        );

        return new Response(null, { status: 404 });
    }, { query: t.Object({ x: t.Optional(t.String()), d: t.Optional(t.String()) }), cookie: t.Object({ cp: t.Optional(t.String()) }) })
    .get('/favicon.ico', ({ set }) => {
        set.headers['Cache-Control'] = 'public, max-age=31536000, immutable, no-transform';
        set.headers['Content-Type'] = 'image/x-icon';
        return new Response(fs.createReadStream(path.join(import.meta.dirname, '../../app/dist/favicon.ico')), { headers: { 'Content-Type': 'image/x-icon' } });
    })
    .get('/robots.txt', () => new Response('User-agent: *\nDisallow: /', { headers: { 'Content-Type': 'text/plain' } }))
    .use(serve)
    .use(auth)
    .use(files)
    .listen(4456, () => console.log('in the clquds... http://localhost:4456'));

export type App = typeof app;