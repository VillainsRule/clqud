import { configure, makeAutoObservable } from 'mobx';

import { getFileSize } from '@/lib/utils';

import api, { errorFrom } from '@/lib/eden';

import type { TreeNode } from '@/types';

export interface UploadTask {
    id: string;
    label: string;
    progress: number;
    status: 'queued' | 'uploading' | 'done' | 'error';
    error?: string;
    shownAt: number;
}

const MAX_CONCURRENT_UPLOADS = 3;
const MAX_VISIBLE_UPLOADS = 3;
const MIN_SHOWN_MS = 2000;
const CHUNK_SIZE = 80 * 1024 * 1024;
const DOCS_HASH = '#&docs';

configure({ enforceActions: 'never' });

class FileManager {
    tree: TreeNode = { name: '/', fullPath: '/', type: 'folder', children: [] };
    fileHistory: string[] = [];
    size: string = '0 bytes';
    usedBytes: number = 0;

    numFiles: number = 0;
    maxSizeGB: number = 1;

    currentFilePath: string = '';
    docsOpen: boolean = false;

    dragHoverPath: string | null = null;
    isDraggingExternal: boolean = false;

    internalDragPath: string | null = null;

    creatingType: 'file' | 'folder' | null = null;
    creatingPath: string | null = null;

    sidebarOpen: boolean = false;

    pendingShortcut: string = '';

    uploads: UploadTask[] = [];
    private activeUploads: number = 0;
    private uploadWaiters: (() => void)[] = [];

    constructor() {
        makeAutoObservable(this);
        setInterval(() => this.sweepUploads(), 500);

        if (window.USER) this.fetchTree();

        this.syncFromHash();
        window.addEventListener('hashchange', () => this.syncFromHash());
        window.addEventListener('popstate', () => this.syncFromHash());
    }

    private sweepUploads() {
        const now = Date.now();
        while (this.uploads.length > MAX_VISIBLE_UPLOADS) {
            const idx = this.uploads.findIndex(t => (t.status === 'done' || t.status === 'error') && now - t.shownAt >= MIN_SHOWN_MS);
            if (idx === -1) break;
            this.uploads.splice(idx, 1);
        }
    }

    setCreating(type: 'file' | 'folder' | null, path?: string) {
        this.creatingType = type;
        this.creatingPath = path ?? null;
    }

    setPendingShortcut(url: string) {
        this.pendingShortcut = url;
    }

    setDragHover(path: string | null) {
        this.dragHoverPath = path;
    }

    async moveFile(draggedPath: string, targetFolderPath: string) {
        const fileName = draggedPath.split('/').pop()!;
        const newPath = targetFolderPath === '/' ? `/${fileName}` : `${targetFolderPath}/${fileName}`;
        if (newPath === draggedPath) return;

        const res = await api.file.rename.post({ oldPath: draggedPath, newPath });
        if (res.error) return alert('error moving file: ' + errorFrom(res));
        await this.fetchTree();

        this.followRename(draggedPath, newPath);
    }

    async renameFile(oldPath: string, newName: string) {
        const lastSlash = oldPath.lastIndexOf('/');
        const newPath = lastSlash >= 0 ? oldPath.slice(0, lastSlash + 1) + newName : newName;

        const res = await api.file.rename.post({ oldPath, newPath });
        if (res.error) return alert('error renaming file: ' + errorFrom(res));
        await this.fetchTree();

        this.followRename(oldPath, newPath);
    }

    private followRename(oldPath: string, newPath: string) {
        const remap = (path: string) => path === oldPath || path.startsWith(`${oldPath}/`) ? newPath + path.slice(oldPath.length) : path;

        this.fileHistory = this.fileHistory.map(remap);
        if (remap(this.currentFilePath) !== this.currentFilePath) this.select(remap(this.currentFilePath), true);
    }

    private sendChunk(uploadId: string, path: string, chunkIndex: number, totalChunks: number, chunk: Blob, onProgress: (loaded: number) => void): Promise<void> {
        return new Promise((resolve, reject) => {
            const formData = new FormData();
            formData.append('uploadId', uploadId);
            formData.append('path', path);
            formData.append('chunkIndex', String(chunkIndex));
            formData.append('totalChunks', String(totalChunks));
            formData.append('chunk', chunk);

            const xhr = new XMLHttpRequest();
            xhr.open('POST', '/api/file/upload/chunk');

            xhr.upload.onprogress = (e) => {
                if (e.lengthComputable) onProgress(e.loaded);
            };

            xhr.onload = () => {
                if (xhr.status >= 200 && xhr.status < 300) resolve();
                else {
                    try {
                        reject(new Error(JSON.parse(xhr.responseText)?.error || 'upload failed'));
                    } catch {
                        reject(new Error('upload failed'));
                    }
                }
            };

            xhr.onerror = () => reject(new Error('network error'));

            xhr.send(formData);
        });
    }

    async uploadFiles(files: FileList | File[], targetPath: string, useRelativePath = false) {
        const fileArray = Array.from(files).filter(file => file.name !== '.DS_Store');
        if (!fileArray.length) return;

        const entries = fileArray.map(file => {
            const relativePath = useRelativePath && (file as any).webkitRelativePath
                ? (file as any).webkitRelativePath
                : file.name;
            return { file, path: targetPath === '/' ? `/${relativePath}` : `${targetPath}/${relativePath}` };
        });

        const totalBytes = entries.reduce((sum, e) => sum + e.file.size, 0) || 1;

        this.uploads.push({
            id: crypto.randomUUID(),
            label: fileArray.length === 1 ? fileArray[0].name : `${fileArray.length} files`,
            progress: 0,
            status: 'queued',
            shownAt: Date.now()
        });
        const task = this.uploads[this.uploads.length - 1];

        if (this.activeUploads >= MAX_CONCURRENT_UPLOADS) await new Promise<void>(resolve => this.uploadWaiters.push(resolve));

        this.activeUploads++;
        task.status = 'uploading';

        let doneBytes = 0;
        const errors: string[] = [];

        for (const entry of entries) {
            try {
                if (this.usedBytes + entry.file.size > this.maxSizeGB * 1000 ** 3) throw new Error(`uploading ${entry.path} would exceed the ${this.maxSizeGB}GB limit`);

                const uploadId = crypto.randomUUID();
                const totalChunks = Math.max(1, Math.ceil(entry.file.size / CHUNK_SIZE));
                let fileLoaded = 0;

                for (let i = 0; i < totalChunks; i++) {
                    const chunk = entry.file.slice(i * CHUNK_SIZE, Math.min((i + 1) * CHUNK_SIZE, entry.file.size));
                    await this.sendChunk(uploadId, entry.path, i, totalChunks, chunk, (loaded) => {
                        task.progress = Math.round(((doneBytes + fileLoaded + loaded) / totalBytes) * 100);
                    });
                    fileLoaded += chunk.size;
                }

                this.usedBytes += entry.file.size;
            } catch (err) {
                errors.push(err instanceof Error ? err.message : 'upload failed');
            }

            doneBytes += entry.file.size;
        }

        task.progress = 100;
        task.status = errors.length ? 'error' : 'done';
        if (errors.length) task.error = entries.length === 1 ? errors[0] : `${errors.length} of ${entries.length} failed: ${errors[0]}`;

        task.shownAt = Date.now();

        this.activeUploads--;
        this.uploadWaiters.shift()?.();

        await this.fetchTree();
    }

    async checkSession() {
        const res = await api.auth.status.get();
        if (res.data && !res.data.loggedIn) location.reload();
    }

    async fetchTree() {
        const tree = await api.file.tree.get();
        if (tree.data) {
            this.tree = tree.data.node;
            this.numFiles = this.countFiles(this.tree);
            this.size = getFileSize(tree.data.size);
            this.usedBytes = tree.data.size;
            this.maxSizeGB = tree.data.maxSize;
        } else await this.checkSession();
    }

    countFiles(node: TreeNode): number {
        if (node.type === 'file') return 1;
        if (!node.children) return 0;
        return node.children.reduce((sum, child) => sum + this.countFiles(child), 0);
    }

    select(file: string, replace = false) {
        const hash = file.replace(/^\//, '').split('/').map(encodeURIComponent).join('/');

        if (location.hash.slice(1) !== hash) history[replace ? 'replaceState' : 'pushState'](null, '', location.pathname + location.search + (hash ? `#${hash}` : ''));

        this.setCurrent(file);
    }

    openDocs() {
        if (location.hash !== DOCS_HASH) history.pushState(null, '', location.pathname + location.search + DOCS_HASH);
        this.syncFromHash();
    }

    syncFromHash() {
        this.docsOpen = location.hash === DOCS_HASH;
        if (this.docsOpen) return this.currentFilePath = '';

        let hashPath = '';
        try {
            hashPath = decodeURIComponent(location.hash.slice(1));
        } catch { }

        const file = hashPath ? (hashPath.startsWith('/') ? hashPath : `/${hashPath}`) : '';
        if (file !== this.currentFilePath) this.setCurrent(file);
    }

    private setCurrent(file: string) {
        this.currentFilePath = file;
        this.docsOpen = false;
        if (file) this.fileHistory.push(file);
    }
}

const fileManager = new FileManager();
export default fileManager;