import { useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';

import { Editor } from '@monaco-editor/react';

import fileManager from '@/managers/FileManager';

import api, { errorFrom } from '@/lib/eden';

const CodeViewer = observer(function CodeViewer() {
    const [file, setFile] = useState<{ path: string, content: string } | null>(null);
    const [saveError, setSaveError] = useState('');

    useEffect(() => {
        const requestedPath = fileManager.currentFilePath;
        setFile(null);
        setSaveError('');

        fetch('/api/file/pull/contents', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: requestedPath })
        }).then(async (res) => {
            if (fileManager.currentFilePath !== requestedPath) return;

            if (res.status >= 300) return fileManager.select('', true);

            const content = await res.text();
            if (fileManager.currentFilePath === requestedPath) setFile({ path: requestedPath, content });
        });
    }, [fileManager.currentFilePath]);

    return (
        <div className='flex flex-col w-full h-full'>
            {saveError && <div className='text-sm text-destructive mb-2'>not saved: {saveError}</div>}

            <div className='flex-1 min-h-0'>
                {file?.path === fileManager.currentFilePath && <Editor key={file.path} className='h-full' theme={document.body.classList.contains('dark') ? 'vs-dark' : 'light'} path={file.path} options={{ minimap: { enabled: false } }} defaultValue={file.content} onChange={(value) => {
                    if (value === undefined) return;

                    api.file.edit.post({ path: file.path, contents: value }).then((res) => {
                        if (fileManager.currentFilePath === file.path) setSaveError(res.error ? errorFrom(res) : '');
                        else if (res.error) alert(`error saving ${file.path}: ${errorFrom(res)}`);
                    }).catch(() => {
                        if (fileManager.currentFilePath === file.path) setSaveError('network error');
                        else alert(`error saving ${file.path}: network error`);
                    });
                }} />}
            </div>
        </div>
    )
});

export default CodeViewer;