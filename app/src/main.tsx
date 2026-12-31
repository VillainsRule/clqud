import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { observer } from 'mobx-react-lite'

import { Editor } from '@monaco-editor/react'

import Check from 'lucide-react/icons/check'
import Copy from 'lucide-react/icons/copy'

import { Button } from './components/ui/button'
import { Checkbox } from './components/ui/checkbox'
import { Label } from './components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './components/ui/dialog'

import fileManager from './managers/FileManager'

import Unlock from './components/Unlock'
import Welcome from './components/Welcome'

import Dashboard from './components/Dashboard'
import Docs from './components/Docs'
import SideBar from './components/navi/SideBar'
import TopBar, { Breadcrumb } from './components/navi/TopBar'

import FileSwitch from './components/file/Switch'
import UploadQueue from './components/navi/UploadQueue'

import { TooltipProvider } from '@/components/ui/tooltip'

import { ShaddProvider } from './lib/shadd'

import './index.css'

const Container = observer(function Container() {
    const dragCounterRef = useRef(0);
    const bodyDragCounterRef = useRef(0);
    const shortcutContinueRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        const check = () => fileManager.checkSession();
        const interval = setInterval(check, 30_000);
        window.addEventListener('focus', check);

        return () => {
            clearInterval(interval);
            window.removeEventListener('focus', check);
        };
    }, []);

    useEffect(() => {
        const applyForWidth = () => {
            if (window.innerWidth < 768 && !fileManager.currentFilePath && !fileManager.docsOpen) fileManager.sidebarOpen = true;
        };

        applyForWidth();
        window.addEventListener('resize', applyForWidth);
        return () => window.removeEventListener('resize', applyForWidth);
    }, []);

    const [bodyDraggedOver, setBodyDraggedOver] = useState(false);
    const [hideShortcutHelp, setHideShortcutHelp] = useState(true);
    const [scriptCopied, setScriptCopied] = useState(false);

    const handleDragEnter = (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        dragCounterRef.current++;
        fileManager.isDraggingExternal = true;
    };

    const handleDragLeave = (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        dragCounterRef.current--;
        if (dragCounterRef.current === 0) {
            fileManager.isDraggingExternal = false;
            fileManager.dragHoverPath = null;
            bodyDragCounterRef.current = 0;
            setBodyDraggedOver(false);
        }
    };

    const handleDragOver = (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        dragCounterRef.current = 0;
        bodyDragCounterRef.current = 0;
        setBodyDraggedOver(false);

        const files = Array.from(e.dataTransfer.files);
        if (!files.length) return;

        const targetPath = fileManager.dragHoverPath ?? '/';

        fileManager.isDraggingExternal = false;
        fileManager.dragHoverPath = null;

        fileManager.uploadFiles(files, targetPath);
    };

    return (
        <div
            className='flex gap-3 md:gap-4 h-screen w-screen p-3 md:p-5 bg-background'
            onDragEnter={handleDragEnter}
            onDragLeave={handleDragLeave}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
        >
            <div className='hidden'><Editor /></div>

            {fileManager.sidebarOpen && (
                <div className='fixed inset-0 bg-black/50 z-40 md:hidden' onClick={() => fileManager.sidebarOpen = false} />
            )}

            <div className={`fixed md:static bottom-0 left-0 right-0 md:top-0 z-50 h-[85.5vh] md:h-full w-full md:w-84 md:min-w-84 md:max-w-84 bg-card border rounded-t-2xl md:rounded-2xl shadow-lg overflow-hidden transition-transform duration-200 ease-out md:translate-y-0 md:translate-x-0 ${fileManager.sidebarOpen ? 'translate-y-0' : 'translate-y-full'}`}>
                <SideBar />
            </div>

            <div className='flex flex-col w-full h-full gap-3 min-w-0'>
                <div className='shrink-0 bg-card border rounded-2xl shadow-lg px-4 md:px-6 py-3'>
                    <TopBar />
                </div>

                <div
                    className={`relative flex flex-col w-full flex-1 min-h-0 bg-card border rounded-2xl shadow-lg p-3 ${fileManager.currentFilePath ? 'overflow-hidden' : 'overflow-y-auto custom-scrollbar'}`}
                    onDragEnter={(e: React.DragEvent) => {
                        if (!e.dataTransfer.types.includes('Files')) return;
                        bodyDragCounterRef.current++;
                        setBodyDraggedOver(true);
                    }}
                    onDragLeave={(e: React.DragEvent) => {
                        if (!e.dataTransfer.types.includes('Files')) return;
                        bodyDragCounterRef.current--;
                        if (bodyDragCounterRef.current <= 0) {
                            bodyDragCounterRef.current = 0;
                            setBodyDraggedOver(false);
                        }
                    }}
                    onDragOver={(e: React.DragEvent) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
                >
                    {fileManager.currentFilePath && <Breadcrumb />}

                    <div className={`flex flex-col items-center w-full ${fileManager.currentFilePath ? 'flex-1 min-h-0' : ''}`}>
                        {fileManager.currentFilePath ? <FileSwitch /> : fileManager.docsOpen ? <Docs /> : <Dashboard />}
                        {bodyDraggedOver && <div className='absolute inset-0 backdrop-blur-xs flex justify-center items-center rounded-2xl font-medium font-mono'>drop to upload...</div>}
                    </div>
                </div>
            </div>

            <UploadQueue />

            <Dialog open={!!fileManager.pendingShortcut} onOpenChange={(isOpen) => !isOpen && fileManager.setPendingShortcut('')}>
                <DialogContent onOpenAutoFocus={(e) => (e.preventDefault(), shortcutContinueRef.current?.focus())}>
                    <DialogHeader>
                        <DialogTitle>this needs a native shortcut</DialogTitle>
                        <DialogDescription>you only need to set this up once</DialogDescription>
                    </DialogHeader>

                    <ol className='list-decimal pl-5 text-sm text-left space-y-1 w-full'>
                        <li><a className='underline' href='shortcuts://create-shortcut'>create a new shortcut</a> and name it "copyvideo"</li>
                        <li>add the "Run Shell Script" action</li>
                        <li>set "Input" to Shortcut Input</li>
                        <li>paste in this script (turn on "Allow Running Scripts" in Shortcuts settings if asked)</li>
                    </ol>

                    <div className='relative w-full min-w-0'>
                        <pre className='overflow-x-auto rounded-md bg-muted p-3 pt-10 text-xs text-left'>{shortcutScript}</pre>
                        <Button variant='ghost' size='icon' className='absolute top-1 right-1 h-8 w-8' aria-label='copy script' onClick={() => navigator.clipboard.writeText(shortcutScript).then(() => {
                            setScriptCopied(true);
                            setTimeout(() => setScriptCopied(false), 1000);
                        })}>
                            {scriptCopied ? <Check className='w-3.75 h-3.75' /> : <Copy className='w-3.75 h-3.75' />}
                        </Button>
                    </div>

                    <div className='flex items-center gap-3'>
                        <Checkbox id='hideShortcutHelp' checked={hideShortcutHelp} onCheckedChange={(isChecked) => setHideShortcutHelp(!!isChecked)} />
                        <Label htmlFor='hideShortcutHelp'>don't show this again</Label>
                    </div>

                    <Button ref={shortcutContinueRef} onClick={() => {
                        if (hideShortcutHelp) localStorage.setItem('hideShortcutHelp', '1');
                        window.location.href = fileManager.pendingShortcut;
                        fileManager.setPendingShortcut('');
                    }}>continue</Button>
                </DialogContent>
            </Dialog>
        </div>
    )
});

const hasCookie = document.cookie.split(';').some((cookie) => cookie.trim().startsWith('cp='));

const shortcutScript = `url=$(cat)
case "$url" in ${location.origin}/*) ;; *) exit 1 ;; esac
file="$TMPDIR/$(basename "\${url%%\\?*}")"
curl -fsS "$url" -o "$file" && osascript -e 'on run argv' -e 'set the clipboard to POSIX file (item 1 of argv)' -e 'end run' "$file"`;

const App = observer(function App() {
    if (hasCookie) {
        document.cookie = 'cp=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;';
        return <Unlock />;
    }

    return window.USER ? <Container /> : <Welcome />;
});

createRoot(document.getElementById('root')!).render(<TooltipProvider><App /><ShaddProvider /></TooltipProvider>);