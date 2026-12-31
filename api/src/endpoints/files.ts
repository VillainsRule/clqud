import fs from 'node:fs';
import path from 'node:path';

import { Elysia, status, t } from 'elysia';

import sessionStore from '../stores/sessionStore';
import { createVerifier } from '../stores/verify';

import { FolderNode, TreeNode } from '../../../shared/types';
import { getNameExt, isReservedName, isValidName } from '../../../shared/pathUtil';

const GB = 1000 ** 3;
const UPLOAD_TTL_MS = 60 * 60 * 1000;

const fileDir = path.join(import.meta.dirname, '..', '..', 'files');
const tmpDir = path.join(fileDir, '.tmp-uploads');
const tempDir = path.join(fileDir, 'tmp');
const maxSizePath = path.join(fileDir, '.maxsize');

if (!fs.existsSync(fileDir)) fs.mkdirSync(fileDir, { recursive: true });
fs.rmSync(tmpDir, { recursive: true, force: true });

const signingKey = process.env.VOAUTH_SIGNING_KEY;

const verifyKey = createVerifier(signingKey ? { [Number(process.env.VOAUTH_SIGNING_VERSION || 1)]: signingKey } : {}, signingKey ? {
    url: process.env.VOAUTH_HOST!,
    id: process.env.VOAUTH_CLIENT_ID!,
    secret: process.env.VOAUTH_CLIENT_SECRET!
} : undefined);

const isTmpPath = (absPath: string) => (absPath.toLowerCase() + path.sep).startsWith(tmpDir.toLowerCase() + path.sep);

const isAssetPath = (absPath: string) => path.relative(fileDir, absPath).split(path.sep)[0].toLowerCase() === '__';

export const isReservedPath = (absPath: string) => isTmpPath(absPath) || isAssetPath(absPath) || path.relative(fileDir, absPath).split(path.sep).some(isReservedName);

const scanFiles = () => fs.readdirSync(fileDir, { withFileTypes: true, recursive: true })
    .filter(e => e.isFile())
    .map(e => path.join(e.parentPath, e.name));

const sumSize = (paths: string[]) => paths.reduce((sum, p) => sum + fs.statSync(p).size, 0);

const countsTowardUsage = (absPath: string) => isTmpPath(absPath) || !isReservedPath(absPath);

const recalcUsage = () => usedBytes = sumSize(scanFiles().filter(countsTowardUsage));

const uploadExpiry = new Map<string, number>();

export const removeExpired = (absPath: string) => {
    const expiresPath = absPath + '.expires';
    if (!fs.existsSync(expiresPath) || Number(fs.readFileSync(expiresPath, 'utf-8')) > Date.now()) return;

    for (const target of [absPath, absPath + '.auth', expiresPath]) fs.rmSync(target, { force: true });

    let dir = path.dirname(absPath);
    while (dir.startsWith(tempDir + path.sep) && !fs.readdirSync(dir).length) {
        fs.rmdirSync(dir);
        dir = path.dirname(dir);
    }
};

const sweepExpired = () => scanFiles().filter(p => p.endsWith('.expires')).forEach(p => removeExpired(p.slice(0, -'.expires'.length)));

sweepExpired();

let maxSizeGB = 1;

if (fs.existsSync(maxSizePath)) {
    const maxSizeStr = fs.readFileSync(maxSizePath, 'utf-8').trim();
    const maxSizeNum = Number(maxSizeStr);
    if (Number.isFinite(maxSizeNum) && maxSizeNum > 0) maxSizeGB = maxSizeNum;
    else console.warn(`invalid value in .maxsize file: ${maxSizeStr}. using default of 1GB.`);
}

const maxBytes = () => maxSizeGB * GB;

let usedBytes = 0;
recalcUsage();

console.log(`${(usedBytes / GB).toFixed(2)}GB used of ${maxSizeGB}GB max`);

setInterval(() => {
    if (!fs.existsSync(tmpDir)) return;

    for (const name of fs.readdirSync(tmpDir)) {
        const tmpFile = path.join(tmpDir, name);
        if (Date.now() - fs.statSync(tmpFile).mtimeMs > UPLOAD_TTL_MS) fs.unlinkSync(tmpFile);
    }

    for (const uploadId of uploadExpiry.keys()) if (!fs.existsSync(path.join(tmpDir, `${uploadId}.tmp`))) uploadExpiry.delete(uploadId);

    recalcUsage();
}, 5 * 60 * 1000);

setInterval(() => {
    sweepExpired();
    recalcUsage();
}, 60 * 1000);

const files = new Elysia({ name: 'files' })
    .get('/api/file/tree', async ({ cookie: { session } }) => {
        if (!sessionStore.has(session.value)) return status(401);

        sweepExpired();

        const allFiles = scanFiles();
        const fileSet = new Set(allFiles);

        const fileTree: TreeNode = { name: '/', type: 'folder', fullPath: '', children: [] };

        let size = 0;

        allFiles.forEach(abs => {
            const isFolderMarker = path.basename(abs) === '.DS_Store';
            if (isTmpPath(abs) || (isReservedPath(abs) && !isFolderMarker)) return;

            const e = path.relative(fileDir, abs).split(path.sep).join('/');
            const parts = e.split('/');

            let treeSegment: FolderNode = fileTree;

            while (parts.length > 1) {
                const part = parts.shift()!;
                let seg = treeSegment.children.find((c) => c.name === part && c.type === 'folder') as FolderNode | undefined;
                if (!seg) {
                    seg = { name: part, type: 'folder', fullPath: treeSegment.fullPath + '/' + part, children: [] };
                    treeSegment.children.push(seg);
                }
                treeSegment = seg;
            }

            if (isFolderMarker) return;

            const fullPath = treeSegment.fullPath + '/' + parts[0];
            treeSegment.children.push({ type: 'file', name: parts[0], fullPath, locked: fileSet.has(abs + '.auth') });

            size += fs.statSync(abs).size;
        });

        usedBytes = size + sumSize(allFiles.filter(isTmpPath));

        return { node: fileTree, size, maxSize: maxSizeGB };
    }, { cookie: t.Object({ session: t.String() }) })

    .post('/api/file/pull/url', ({ body, cookie: { session } }) => {
        if (!sessionStore.has(session.value)) return status(401);

        const filePath = path.join(fileDir, body.path);
        if (!filePath.startsWith(fileDir + path.sep)) return status(400, 'invalid file path');
        if (isReservedPath(filePath)) return status(400, 'invalid file path');
        if (!fs.existsSync(filePath)) return status(400, 'file does not exist');

        const passwordPath = filePath + '.auth';
        if (fs.existsSync(passwordPath)) {
            const password = fs.readFileSync(passwordPath, 'utf8');
            return { url: `${body.path}?x=${btoa(password)}` };
        } else return { url: body.path };
    }, { body: t.Object({ path: t.String() }), cookie: t.Object({ session: t.String() }) })

    .post('/api/file/pull/contents', ({ body, cookie: { session } }) => {
        if (!sessionStore.has(session.value)) return status(401);

        const filePath = path.join(fileDir, body.path);
        if (!filePath.startsWith(fileDir + path.sep)) return status(400, 'invalid file path');
        if (isReservedPath(filePath)) return status(400, 'invalid file path');
        if (!fs.existsSync(filePath)) return status(400, 'file does not exist');

        const fileContents = fs.readFileSync(filePath, 'utf-8');
        return new Response(fileContents, { headers: { 'content-type': 'text/plain' } });
    }, { body: t.Object({ path: t.String() }), cookie: t.Object({ session: t.String() }) })

    .post('/api/file/edit', ({ body, cookie: { session } }) => {
        if (!sessionStore.has(session.value)) return status(401);

        const filePath = path.join(fileDir, body.path);
        if (!filePath.startsWith(fileDir + path.sep)) return status(400, { error: 'invalid file path' });
        if (isReservedPath(filePath)) return status(400, { error: 'invalid file path' });
        if (!fs.existsSync(filePath)) return status(400, { error: 'file does not exist' });

        const currentSize = fs.statSync(filePath).size;
        const newSize = Buffer.byteLength(body.contents, 'utf-8');

        if (newSize > currentSize && usedBytes - currentSize + newSize > maxBytes())
            return status(413, { error: `file would exceed the ${maxSizeGB}GB limit` });

        fs.writeFileSync(filePath, body.contents);
        usedBytes += newSize - currentSize;

        return {};
    }, { body: t.Object({ path: t.String(), contents: t.String() }), cookie: t.Object({ session: t.String() }) })

    .post('/api/file/rename', ({ body, cookie: { session } }) => {
        if (!sessionStore.has(session.value)) return status(401);

        const oldPath = path.join(fileDir, body.oldPath);
        const newPath = path.join(fileDir, body.newPath);

        if (!oldPath.startsWith(fileDir + path.sep) || !newPath.startsWith(fileDir + path.sep)) return status(400, { error: 'invalid file path' });
        if (isReservedPath(oldPath) || isReservedPath(newPath)) return status(400, { error: 'invalid file path' });

        const ne = getNameExt(newPath);
        if (!isValidName(ne, body.newPath.includes('.') ? 'file' : 'folder')) return status(400, { error: 'invalid file path' });

        if (!fs.existsSync(oldPath)) return status(400, { error: 'file does not exist' });
        if (fs.existsSync(newPath)) return status(400, { error: 'new file already exists' });
        if (newPath.length > 5000) return status(400, { error: 'new file path is too long' });

        fs.renameSync(oldPath, newPath);
        if (fs.existsSync(oldPath + '.auth')) fs.renameSync(oldPath + '.auth', newPath + '.auth');
        if (fs.existsSync(oldPath + '.expires')) fs.renameSync(oldPath + '.expires', newPath + '.expires');

        return {};
    }, { body: t.Object({ oldPath: t.String(), newPath: t.String() }), cookie: t.Object({ session: t.String() }) })

    .post('/api/file/create', ({ body, cookie: { session } }) => {
        if (!sessionStore.has(session.value)) return status(401);

        const filePath = path.join(fileDir, body.path);
        if (!filePath.startsWith(fileDir + path.sep)) return status(400, { error: 'invalid file path' });
        if (isReservedPath(filePath)) return status(400, { error: 'invalid file path' });

        if (!isValidName(getNameExt(filePath), body.type)) return status(400, { error: 'invalid file path' });
        if (fs.existsSync(filePath)) return status(400, { error: 'file already exists' });

        if (body.type === 'folder') {
            fs.mkdirSync(filePath, { recursive: true });
            fs.writeFileSync(path.join(filePath, '.DS_Store'), '');
        } else {
            fs.mkdirSync(path.dirname(filePath), { recursive: true });
            fs.writeFileSync(filePath, '');
        }

        return {};
    }, { body: t.Object({ path: t.String(), type: t.Union([t.Literal('file'), t.Literal('folder')]) }), cookie: t.Object({ session: t.String() }) })

    .post('/api/file/delete', ({ body, cookie: { session } }) => {
        if (!sessionStore.has(session.value)) return status(401);

        const filePath = path.join(fileDir, body.path);
        if (!filePath.startsWith(fileDir + path.sep)) return status(400, { error: 'invalid file path' });
        if (isReservedPath(filePath)) return status(400, { error: 'invalid file path' });
        if (!fs.existsSync(filePath)) return status(400, { error: 'file does not exist' });

        const ne = getNameExt(filePath);
        if (!isValidName(ne, body.path.includes('.') ? 'file' : 'folder')) return status(400, { error: 'invalid file path' });

        if (fs.statSync(filePath).isDirectory()) fs.rmSync(filePath, { recursive: true });
        else fs.unlinkSync(filePath);

        fs.rmSync(filePath + '.auth', { force: true });
        fs.rmSync(filePath + '.expires', { force: true });

        recalcUsage();

        return {};
    }, { body: t.Object({ path: t.String() }), cookie: t.Object({ session: t.String() }) })

    .post('/api/file/size', ({ body, cookie: { session } }) => {
        if (!sessionStore.has(session.value)) return status(401);

        const filePath = path.join(fileDir, body.path);
        if (!filePath.startsWith(fileDir + path.sep)) return status(400, { error: 'invalid file path' });
        if (isReservedPath(filePath)) return status(400, { error: 'invalid file path' });

        const ne = getNameExt(filePath);
        if (!isValidName(ne, body.path.includes('.') ? 'file' : 'folder')) return status(400, { error: 'invalid file path' });

        if (!fs.existsSync(filePath)) return status(400, { error: 'file does not exist' });

        const size = fs.statSync(filePath).size;
        return { size };
    }, { body: t.Object({ path: t.String() }), cookie: t.Object({ session: t.String() }) })

    .post('/api/file/upload/chunk', async ({ body, cookie: { session }, headers: { authorization } }) => {
        if (!sessionStore.has(session.value ?? '') && !(authorization?.startsWith('Bearer ') && verifyKey(authorization.slice(7)))) return status(401);

        const { uploadId, path: relPath, chunkIndex, totalChunks, chunk } = body;

        if (!/^[a-zA-Z0-9-]+$/.test(uploadId)) return status(400, { error: 'invalid upload id' });

        const expiryHours = chunkIndex === 0 ? body.expiryHours : uploadExpiry.get(uploadId);
        const rootDir = expiryHours ? tempDir : fileDir;

        const filePath = path.join(rootDir, relPath);
        if (!filePath.startsWith(rootDir + path.sep)) return status(400, { error: 'invalid file path' });
        if (isReservedPath(filePath)) return status(400, { error: 'invalid file path' });

        const ne = getNameExt(filePath);
        if (!isValidName(ne, relPath.includes('.') ? 'file' : 'folder')) return status(400, { error: 'invalid file path' });

        removeExpired(filePath);

        if (chunkIndex === 0 && fs.existsSync(filePath) && fs.statSync(filePath).isFile())
            return status(400, { error: `file ${relPath} already exists` });

        if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

        const tmpFile = path.join(tmpDir, `${uploadId}.tmp`);
        const chunkData = Buffer.from(await chunk.arrayBuffer());

        if (chunkIndex > 0 && !fs.existsSync(tmpFile)) return status(400, { error: `upload of ${relPath} expired, try again` });

        if (usedBytes + chunkData.byteLength > maxBytes()) {
            if (fs.existsSync(tmpFile)) {
                usedBytes -= fs.statSync(tmpFile).size;
                fs.unlinkSync(tmpFile);
            }
            return status(413, { error: `uploading ${relPath} would exceed the ${maxSizeGB}GB limit` });
        }

        fs.appendFileSync(tmpFile, chunkData);
        usedBytes += chunkData.byteLength;

        if (chunkIndex === 0) {
            if (expiryHours) uploadExpiry.set(uploadId, expiryHours);
            else uploadExpiry.delete(uploadId);
        }

        if (chunkIndex !== totalChunks - 1) return {};

        const dirPath = path.dirname(filePath);
        if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
        fs.renameSync(tmpFile, filePath);
        uploadExpiry.delete(uploadId);

        if (!expiryHours) {
            fs.rmSync(filePath + '.expires', { force: true });
            return {};
        }

        const expiresAt = Date.now() + expiryHours * 60 * 60 * 1000;
        fs.writeFileSync(filePath + '.expires', String(expiresAt));

        return { path: '/' + path.relative(fileDir, filePath).split(path.sep).join('/'), expiresAt };
    }, {
        parse: 'formdata',
        body: t.Object({
            uploadId: t.String(),
            path: t.String(),
            chunkIndex: t.Numeric(),
            totalChunks: t.Numeric(),
            chunk: t.File(),
            expiryHours: t.Optional(t.Numeric({ minimum: 1, maximum: 48, multipleOf: 1 }))
        }),
        cookie: t.Object({ session: t.Optional(t.String()) })
    })

    .post('/api/file/password/set', ({ body, cookie: { session } }) => {
        if (!sessionStore.has(session.value)) return status(401);

        if (body.password.length > 64) return status(413, { error: 'password is too long' });
        if (body.password.length < 2) return status(403, { error: 'password is too short' });

        const filePath = path.join(fileDir, body.path);
        if (!filePath.startsWith(fileDir + path.sep)) return status(400, { error: 'invalid file path' });
        if (isReservedPath(filePath)) return status(400, { error: 'invalid file path' });

        const ne = getNameExt(filePath);
        if (!isValidName(ne, body.path.includes('.') ? 'file' : 'folder')) return status(400, { error: 'invalid file path' });

        if (!fs.existsSync(filePath)) return status(400, { error: 'file does not exist' });

        const passwordPath = filePath + '.auth';
        fs.writeFileSync(passwordPath, body.password);

        return {};
    }, { body: t.Object({ path: t.String(), password: t.String() }), cookie: t.Object({ session: t.String() }) })

    .post('/api/file/password/remove', ({ body, cookie: { session } }) => {
        if (!sessionStore.has(session.value)) return status(401);

        const filePath = path.join(fileDir, body.path);
        if (!filePath.startsWith(fileDir + path.sep)) return status(400, { error: 'invalid file path' });
        if (isReservedPath(filePath)) return status(400, { error: 'invalid file path' });

        const ne = getNameExt(filePath);
        if (!isValidName(ne, body.path.includes('.') ? 'file' : 'folder')) return status(400, { error: 'invalid file path' });

        if (!fs.existsSync(filePath)) return status(400, { error: 'file does not exist' });

        const passwordPath = filePath + '.auth';
        if (fs.existsSync(passwordPath)) fs.unlinkSync(passwordPath);

        return {};
    }, { body: t.Object({ path: t.String() }), cookie: t.Object({ session: t.String() }) })

    .post('/api/file/setMaxSize', async ({ body, cookie: { session } }) => {
        if (!sessionStore.has(session.value)) return status(401, { error: 'not logged in' });

        if (!Number.isFinite(body.maxSizeGB)) return status(400, { error: 'invalid max size' });

        fs.writeFileSync(maxSizePath, String(body.maxSizeGB));
        maxSizeGB = body.maxSizeGB;

        return {};
    }, { body: t.Object({ maxSizeGB: t.Number({ minimum: 1, maximum: 1_000_000 }) }), cookie: t.Object({ session: t.String() }) })

export default files;