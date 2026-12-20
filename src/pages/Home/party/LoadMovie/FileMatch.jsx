import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { fingerprint, format } from './movieMatching';

export default function FileMatch({ file, digest, setDigest, people }) {
    const task = useRef(null);
    const [percent, setPercent] = useState(null);
    const [failed, setFailed] = useState(false);
    const loaded = people.filter(person => person.local.duration > 0);
    const lengths = loaded.map(person => person.local.duration);
    const different = Math.max(...lengths) - Math.min(...lengths) > 2;
    const hashes = people.map(person => person.local.digest).filter(Boolean);
    const distinct = new Set(hashes).size > 1;

    useEffect(() => () => task.current?.abort(), []);

    async function compare() {
        const controller = new AbortController();
        task.current = controller;
        setPercent(0);
        setFailed(false);
        try {
            const result = await fingerprint(file, controller.signal, setPercent);
            if (!controller.signal.aborted) setDigest(result);
        } catch {
            if (!controller.signal.aborted) setFailed(true);
        } finally {
            if (!controller.signal.aborted) setPercent(null);
        }
    }

    return <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
            {loaded.map(person => <span className="rounded-md bg-white/5 px-2 py-1 text-xs" key={person.id}>
                {person.name} · {format(person.local.duration)}
            </span>)}
        </div>
        {different ? <p role="alert">The videos differ by more than two seconds. Check the version or adjust your offset.</p>
            : loaded.length > 1 && <p>Similar durations. Different edits may still be out of sync.</p>}
        {file && crypto.subtle && <details>
            <summary className="cursor-pointer text-sm text-gray-300">Compare files</summary>
            <p className="my-2">Optional. Each person can read their file locally and share a fingerprint with the room. Large files may take a while.</p>
            {digest ? <button onClick={() => setDigest('')}>Stop sharing fingerprint</button>
                : percent === null ? <button onClick={compare}>Compare my file</button>
                    : <button onClick={() => { task.current.abort(); setPercent(null); }}>Cancel · {percent}%</button>}
            {failed && <p role="alert">This device could not finish the comparison.</p>}
        </details>}
        {distinct ? <p>Files differ. This is normal for different resolutions or encodings.</p>
            : hashes.length > 1 && <p>{hashes.length} files match exactly.</p>}
    </div>;
}

FileMatch.propTypes = {
    file: PropTypes.object, digest: PropTypes.string.isRequired,
    setDigest: PropTypes.func.isRequired, people: PropTypes.array.isRequired,
};
