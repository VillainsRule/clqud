import { useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';

import { MinusIcon, PlusIcon } from 'lucide-react';

import fileManager from '@/managers/FileManager';
import { Separator } from '@/components/ui/separator';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Input } from '@/components/ui/input';
import api, { errorFrom } from '@/lib/eden';

const getTOD = () => {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 12) return 'morning';
    else if (hour >= 12 && hour < 18) return 'afternoon';
    else return 'evening';
}

const THRESHOLDS = [1, 2, 5, 10, 20, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];

const round = (n: number) => Math.round(n * 100) / 100;

const Dashboard = observer(function Dashboard() {
    const [timeOfDay, setTimeOfDay] = useState<'morning' | 'afternoon' | 'evening'>(getTOD());

    useEffect(() => {
        const interval = setInterval(() => {
            setTimeOfDay(getTOD());
        }, 60 * 1000);

        return () => clearInterval(interval);
    }, []);

    const [draft, setDraft] = useState<string | null>(null);

    const unit = fileManager.maxSizeGB >= 1000 ? 1000 : 1;

    const updateMaxSize = () => api.file.setMaxSize.post({ maxSizeGB: fileManager.maxSizeGB }).then((res) => {
        if (res.error) alert('error setting max size: ' + errorFrom(res));
    });

    const commitDraft = () => {
        if (draft === null) return;
        const n = Number(draft);
        setDraft(null);
        if (!draft.trim() || !Number.isFinite(n)) return;
        fileManager.maxSizeGB = Math.min(Math.max(n * unit, 1), 1_000_000);
        updateMaxSize();
    };

    return (
        <div className='flex items-center flex-col md:justify-center h-full w-full mt-2 md:mt-16'>
            <h1 className='text-4xl font-bold mb-1.5'>good {timeOfDay}, admin!</h1>
            <h3 className='text-2xl font-medium'>clqud has {fileManager.numFiles} files totaling {fileManager.size}</h3>

            <Separator orientation='horizontal' className='my-4 max-w-90' />

            <div className='flex justify-between w-90'>
                <span>instance size:</span>
                <div className='flex gap-2'>
                    <Button
                        size='icon'
                        variant='outline'
                        className='size-8'
                        disabled={fileManager.maxSizeGB <= 1}
                        onClick={() => {
                            const next = [...THRESHOLDS].reverse().find((t) => t < fileManager.maxSizeGB / unit);
                            if (next) fileManager.maxSizeGB = next * unit;
                            else if (unit === 1000) fileManager.maxSizeGB = 900;
                            else return;
                            updateMaxSize();
                        }}
                    >
                        <MinusIcon />
                    </Button>
                    <Input
                        className='h-8 w-16 text-center tabular-nums'
                        inputMode='numeric'
                        value={draft ?? round(fileManager.maxSizeGB / unit)}
                        maxLength={4}
                        onChange={(e) => setDraft(e.currentTarget.value)}
                        onBlur={commitDraft}
                        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                    />
                    <ToggleGroup
                        type='single'
                        size='sm'
                        variant='outline'
                        value={fileManager.maxSizeGB >= 1000 ? 'TB' : 'GB'}
                        onValueChange={(v) => {
                            if (v === 'TB' && unit === 1) fileManager.maxSizeGB = Math.min(fileManager.maxSizeGB * 1000, 1_000_000);
                            else if (v === 'GB' && unit === 1000) fileManager.maxSizeGB = Math.max(fileManager.maxSizeGB / 1000, 1);
                            else return;
                            updateMaxSize();
                        }}
                    >
                        <ToggleGroupItem value='GB'>GB</ToggleGroupItem>
                        <ToggleGroupItem value='TB'>TB</ToggleGroupItem>
                    </ToggleGroup>
                    <Button
                        size='icon'
                        variant='outline'
                        className='size-8'
                        disabled={fileManager.maxSizeGB >= 1_000_000}
                        onClick={() => {
                            const next = THRESHOLDS.find((t) => t > fileManager.maxSizeGB / unit);
                            if (!next) return;
                            fileManager.maxSizeGB = next * unit;
                            updateMaxSize();
                        }}
                    >
                        <PlusIcon />
                    </Button>
                </div>
            </div>
        </div>
    )
});

export default Dashboard;