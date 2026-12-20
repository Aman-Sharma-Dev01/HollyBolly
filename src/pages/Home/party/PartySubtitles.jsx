import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { useQuery } from '@tanstack/react-query';
import { captionAt, findSubtitles, readSubtitles } from './subtitles';

export default function PartySubtitles({ media, time, dialog, enabled, setEnabled }) {
    const { type, id, season, episode } = media;
    const [search, setSearch] = useState(false);
    const [track, setTrack] = useState(null);
    const [offset, setOffset] = useState(0);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const request = useRef(null);
    const lookup = useQuery({
        queryKey: ['party-subtitles', type, id, season, episode],
        queryFn: ({ signal }) => findSubtitles(media, signal),
        enabled: search && type !== 'local',
        retry: false,
        refetchOnWindowFocus: false,
    });

    useEffect(() => () => request.current?.abort(), []);

    async function select(source, label) {
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        setLoading(true);
        setError('');
        try {
            const cues = await readSubtitles(source, controller.signal);
            if (controller.signal.aborted) return;
            setTrack({ label, cues });
            setOffset(0);
            setEnabled(true);
            dialog.current?.close();
        } catch {
            if (!controller.signal.aborted) setError('Could not read that track. Try another version or an SRT or VTT file up to 4 MB.');
        } finally {
            if (!controller.signal.aborted) setLoading(false);
        }
    }

    function cancel() {
        request.current?.abort();
        setLoading(false);
        setError('');
    }

    const caption = enabled && track && captionAt(track.cues, time - offset);
    return <>
        {caption && <div className="party-caption"><span dir="auto">{caption}</span></div>}
        <dialog ref={dialog} className="caption-menu panel text-white" aria-label="Your subtitles"
            onClose={cancel} onKeyDown={e => e.stopPropagation()}>
            <div className="flex justify-between items-center gap-3">
                <h2 className="text-lg font-semibold">Subtitles</h2>
                <button type="button" onClick={() => dialog.current.close()}>Done</button>
            </div>
            <p>Only you see these captions. Playback continues for everyone.</p>
            {track && <>
                <button className="primary w-full" aria-pressed={enabled} onClick={() => {
                    cancel();
                    setEnabled(!enabled);
                    dialog.current.close();
                }}>{enabled ? 'Turn off subtitles' : 'Turn on subtitles'} · {track.label}</button>
                <div className="flex items-center justify-between gap-2">
                    <button onClick={() => setOffset(value => value - 0.5)}>Earlier</button>
                    <span className="tabular-nums">Delay {offset.toFixed(1)}s</span>
                    <button onClick={() => setOffset(value => value + 0.5)}>Later</button>
                </div>
            </>}
            {type !== 'local' && <>
            {!search || lookup.isError ? (
                <button className="w-full" onClick={() => search ? lookup.refetch() : setSearch(true)}>
                    {lookup.isError ? 'Retry subtitle search' : 'Find online subtitles'}
                </button>
            ) : lookup.isFetching ? <p role="status">Looking for subtitles…</p>
                : lookup.data?.length ? (
                    <select className="bg-gray-900 p-3 rounded-lg w-full text-base" aria-label="Choose subtitle language"
                        value="" onChange={e => {
                            const option = lookup.data[Number(e.target.value)];
                            select(option.url, option.label);
                        }}>
                        <option value="" disabled>Choose a language or version</option>
                        {lookup.data.map((item, i) => <option value={i} key={i}>{item.label}</option>)}
                    </select>
                ) : <p>No online tracks found for this title.</p>}
            {!search && <p>Online search looks up this title through TMDB and the Stremio OpenSubtitles add-on.</p>}
            {lookup.isError && <p role="alert">Online search unavailable. You can still open a local file.</p>}
            </>}
            <label className="block">
                Open a local file (.srt or .vtt)
                <input className="block mt-1" type="file" accept=".srt,.vtt" onChange={e => {
                    const file = e.target.files[0];
                    if (file) select(file, file.name);
                    e.target.value = '';
                }} />
            </label>
            {loading && <p role="status">Loading captions…</p>}
            {error && <p role="alert">{error}</p>}
        </dialog>
    </>;
}

PartySubtitles.propTypes = {
    media: PropTypes.object.isRequired,
    time: PropTypes.number.isRequired,
    dialog: PropTypes.object.isRequired,
    enabled: PropTypes.bool.isRequired,
    setEnabled: PropTypes.func.isRequired,
};
