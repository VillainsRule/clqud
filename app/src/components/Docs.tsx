import TriangleAlert from 'lucide-react/icons/triangle-alert';

const Docs = () => (
    <div className='w-full max-w-2xl p-4 space-y-8 text-sm leading-relaxed [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:mb-2 [&_p]:mb-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:text-xs [&_pre]:mb-2 [&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1'>
        <div className='text-center'>
            <h1 className='text-3xl font-bold mb-2'>uploading via the api</h1>
            <p>clqud supports api uploads. here's how!</p>
        </div>

        {!window.USER?.apiKeys && <div role='alert' className='flex gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3'>
            <TriangleAlert className='w-4 h-4 mt-0.5 shrink-0 text-destructive' />
            <div className='space-y-1'>
                <div className='font-medium text-destructive'>api keys don't work on this instance yet!</div>
                <div className='text-muted-foreground'>to correct this, add <code>VOAUTH_SIGNING_KEY</code> to <code>api/.env</code> and restart clqud.</div>
            </div>
        </div>}

        <section>
            <h2>1. get an api key</h2>
            <p>keys are provisioned by voauth. open <a className='underline' target='_blank' href='https://voauth.villainsrule.xyz/keys'>voauth.villainsrule.xyz/keys</a>, select clqud, then pick a name and expiry. the key is only shown once.</p>
            <p>send it as a header on every request:</p>
            <pre>Authorization: Bearer vk_...</pre>
            <p>the examples below read it from an environment variable:</p>
            <pre>export CLQUD_KEY='vk_...'</pre>
            <p>your key only works for uploading. it cannot enumerate the file tree, edit, rename or delete. additionally, deleting a key on voauth can take up to an hour to apply on clqud, so keep it safe!</p>
        </section>

        <section>
            <h2>2. upload a file</h2>
            <p>send a <code>POST</code> to <code>/api/file/upload/chunk</code> as multipart form data. set <code>path</code> to the file target. missing folders are recursively created for you.</p>
            <p>this uploads <code>fun.png</code> to <code>/concert/theweeknd.png</code>:</p>
            <pre>{`curl --fail-with-body ${location.origin}/api/file/upload/chunk \\
  -H "Authorization: Bearer $CLQUD_KEY" \\
  -F uploadId=$(uuidgen) \\
  -F path=/concert/theweeknd.png \\
  -F chunkIndex=0 \\
  -F totalChunks=1 \\
  -F chunk=@fun.png`}</pre>
            <p>the file is then available at <code>{location.origin}/concert/theweeknd.png</code>.</p>
            <ul>
                <li><code>uploadId</code>: any unique id made of letters, numbers and dashes. all chunks of one file share it</li>
                <li><code>path</code>: the full destination path, starting with <code>/</code></li>
                <li><code>chunkIndex</code>: the position of this chunk, starting at <code>0</code></li>
                <li><code>totalChunks</code>: how many chunks the file is split into</li>
                <li><code>chunk</code>: the bytes of this chunk</li>
            </ul>
        </section>

        <section>
            <h2>3. large files</h2>
            <p>split anything bigger than ~80mb into chunks and send them sequentially in order. the file is added to the tree once the last chunk shows up. the below example uses <code>fun.mp4</code>:</p>
            <pre>{`id=$(uuidgen)
dir=$(mktemp -d)
split -b 83886080 fun.mp4 "$dir/part-"

total=$(ls "$dir" | wc -l | tr -d ' ')
i=0

for part in "$dir"/part-*; do
  curl --fail-with-body ${location.origin}/api/file/upload/chunk \\
    -H "Authorization: Bearer $CLQUD_KEY" \\
    -F uploadId=$id \\
    -F path=/videos/theweeknd.mp4 \\
    -F chunkIndex=$i \\
    -F totalChunks=$total \\
    -F chunk=@"$part" || break
  i=$((i + 1))
done

rm -rf "$dir"`}</pre>
            <p>if you don't upload any chunks for a hour, the video is dropped.</p>
        </section>

        <section>
            <h2>4. temporary files</h2>
            <p>add <code>expiryHours</code> to the first chunk to have clqud delete the file later. it takes a whole number from <code>1</code> to <code>48</code>.</p>
            <p>temporary files always live under <code>/tmp</code>, so a <code>path</code> of <code>theweeknd.jpg</code> is uploaded to <code>/tmp/theweeknd.jpg</code>:</p>
            <pre>{`curl --fail-with-body ${location.origin}/api/file/upload/chunk \\
  -H "Authorization: Bearer $CLQUD_KEY" \\
  -F uploadId=$(uuidgen) \\
  -F path=theweeknd.jpg \\
  -F chunkIndex=0 \\
  -F totalChunks=1 \\
  -F expiryHours=24 \\
  -F chunk=@theweeknd.jpg`}</pre>
            <p>the last chunk responds with the final <code>path</code> and <code>expiresAt</code> (unix time in milliseconds). the countdown starts once the upload finishes.</p>
        </section>

        <section>
            <h2>path rules</h2>
            <ul>
                <li>existing files are NEVER overwritten</li>
                <li>the file name cannot contain spaces, start with a dot or end with a dot</li>
                <li><code>__</code> is reserved as a top-level folder. clqud needs somewhere to throw its own files!</li>
                <li><code>.DS_Store</code>, <code>.maxsize</code> and names ending in <code>.auth</code> or <code>.expires</code> are reserved everywhere</li>
            </ul>
        </section>

        <section>
            <h2>responses</h2>
            <ul>
                <li><code>200</code>: the file/chunk was saved!</li>
                <li><code>400</code>: bad path or upload id, the file already exists, or the upload expired</li>
                <li><code>401</code>: the key is missing, invalid, expired or deleted</li>
                <li><code>413</code>: the upload would go over the instance size limit</li>
                <li><code>422</code>: a field is missing or out of range, like an <code>expiryHours</code> of <code>49</code></li>
            </ul>
        </section>
    </div>
);

export default Docs;
