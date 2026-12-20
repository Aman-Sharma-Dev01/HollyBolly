import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { captionAt, readSubtitles } from '../subtitles';
import { fileTracks, audioOnly } from './fileTracks';
import { alternateAudio } from './alternateAudio';

function nameOf(track, index) {
    const code = track.language?.trim();
    let language = code && code !== 'und' ? code : '';
    try {
        if (language) language = new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code;
    } catch { /* Keep the file's original language code. */ }
    const label = track.label?.trim();
    return (index + 1) + ' · ' + ([language, label !== language && label].filter(Boolean).join(' · ') || 'Track');
}

const captionTracks = element => Array.from(element.textTracks || [])
    .filter(track => track.kind === 'captions' || track.kind === 'subtitles');

export default function MovieTracks({ local, dialog, setCaptions }) {
    const { video, file, time, changeAudio } = local;
    const [native, setNative] = useState({ audio: [], subtitles: [], active: -1 });
    const [parsed, setParsed] = useState(null);
    const [audio, setAudio] = useState('');
    const [subtitle, setSubtitle] = useState('');
    const [external, setExternal] = useState(null);
    const [cues, setCues] = useState([]);
    const [offset, setOffset] = useState(0);
    const [line, setLine] = useState('');
    const [message, setMessage] = useState('');
    const [loading, setLoading] = useState('');
    const request = useRef(null);
    const useNativeAudio = native.audio.length > 1;
    const audioTracks = useNativeAudio ? native.audio : parsed?.audio || [];
    const embedded = native.subtitles.length ? native.subtitles : parsed?.subtitles || [];
    const nativeCaption = subtitle.startsWith('native-') ? Number(subtitle.slice(7)) : -1;

    useEffect(() => {
        const controller = new AbortController();
        fileTracks(file, controller.signal).catch(() => null).then(result => {
            if (!controller.signal.aborted) setParsed(result || { audio: [], subtitles: [] });
        });
        return () => {
            controller.abort();
            request.current?.abort();
        };
    }, [file]);

    useEffect(() => {
        const element = video.current;
        function refresh() {
            const audio = Array.from(element.audioTracks || []);
            const subtitles = captionTracks(element);
            subtitles.forEach((track, index) => {
                const mode = index === nativeCaption ? 'showing' : 'disabled';
                if (track.mode !== mode) track.mode = mode;
            });
            setNative({ audio, subtitles, active: audio.findIndex(track => track.enabled) });
        }
        const lists = [element.audioTracks, element.textTracks].filter(Boolean);
        const events = ['addtrack', 'removetrack', 'change'];
        for (const list of lists) for (const name of events) list.addEventListener(name, refresh);
        element.addEventListener('loadedmetadata', refresh);
        refresh();
        return () => {
            for (const list of lists) for (const name of events) list.removeEventListener(name, refresh);
            element.removeEventListener('loadedmetadata', refresh);
        };
    }, [video, nativeCaption]);

    function selectAudio(value) {
        setMessage('');
        const selected = audioTracks[Number(value)];
        try {
            if (useNativeAudio) {
                const previous = native.audio.filter(track => track.enabled);
                try {
                    selected.enabled = true;
                    if (!selected.enabled) throw new Error();
                    for (const track of previous) if (track !== selected && track.enabled) track.enabled = false;
                    if (!selected.enabled) throw new Error();
                } catch (error) {
                    for (const track of previous) track.enabled = true;
                    throw error;
                }
                setNative({ ...native, active: Number(value) });
                return;
            }
            const start = value === '' ? null : selected.play || ((element, fail) =>
                alternateAudio(element, audioOnly(file, parsed, selected), fail));
            if (!changeAudio(start, () => setAudio(''))) {
                if (!video.current?.readyState) setMessage('Wait for the video to finish loading, then try again.');
                return;
            }
            setAudio(value);
        } catch {
            setMessage('This browser could not switch to that audio track.');
        }
    }

    async function selectSubtitle(value, source) {
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        const { signal } = controller;
        setMessage('');
        setLoading('Loading captions…');
        try {
            let next = [];
            if (source) {
                next = await readSubtitles(source, signal);
                if (!signal.aborted) setExternal({ label: source.name, cues: next });
            } else if (value === 'file') next = external.cues;
            else if (value.startsWith('text-')) {
                next = await embedded[Number(value.slice(5))].read(signal, percent =>
                    setLoading('Reading embedded subtitles · ' + percent + '%'));
            }
            if (signal.aborted) return;
            setCues(next);
            setOffset(0);
            setSubtitle(value);
            setCaptions(!!value);
        } catch {
            if (!signal.aborted) setMessage('Could not read this track. Try an SRT or VTT file up to 4 MB.');
        } finally {
            if (!signal.aborted) setLoading('');
        }
    }

    function importCaptions(event) {
        const source = event.target.files[0];
        event.target.value = '';
        if (source) selectSubtitle('file', source);
    }

    const cue = captionAt(cues, time - offset);
    useEffect(() => {
        let live = true;
        setLine('');
        if (typeof cue === 'function') {
            cue().then(text => { if (live) setLine(text); }).catch(() => {
                if (live) setMessage('Could not read this subtitle. Try an SRT or VTT file.');
            });
        }
        return () => { live = false; };
    }, [cue]);

    const caption = typeof cue === 'function' ? line : cue;
    return <>
        {caption && <div className="party-caption"><span dir="auto">{caption}</span></div>}
        <dialog ref={dialog} className="caption-menu panel text-white" aria-label="Audio and subtitles"
            onKeyDown={event => event.stopPropagation()}>
            <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold">Audio &amp; subtitles</h2>
                <button type="button" onClick={() => dialog.current.close()}>Done</button>
            </div>
            <p>These choices apply only to your video.</p>
            <label className="block">Audio
                <select value={useNativeAudio ? String(native.active) : audio}
                    disabled={audioTracks.length < 2} onChange={event => selectAudio(event.target.value)}>
                    {!useNativeAudio && <option value="">Original audio</option>}
                    {useNativeAudio && native.active < 0 && <option value="-1" disabled>Choose audio</option>}
                    {audioTracks.length > 1 && audioTracks.map((track, i) =>
                        <option key={i} value={i}>{nameOf(track, i)}{track.format && ' · ' + track.format}</option>)}
                </select>
            </label>
            {audioTracks.length < 2 && <p>{parsed?.audioError ? 'Could not read the audio tracks in this file.'
                : parsed ? 'No other audio tracks detected.' : 'Checking for additional tracks…'}</p>}
            {local.audioError && <p role="alert">{local.audioError}</p>}
            <label className="block">Subtitles
                <select value={subtitle} disabled={!!loading} onChange={event => selectSubtitle(event.target.value)}>
                    <option value="">Off</option>
                    {embedded.map((track, i) => <option key={i} value={(native.subtitles.length ? 'native-' : 'text-') + i}>
                        {nameOf(track, i)}
                    </option>)}
                    {external && <option value="file">{external.label}</option>}
                </select>
            </label>
            {parsed && !embedded.length && <p>No embedded subtitles detected. You can add a separate file below.</p>}
            {cues.length > 0 && <div className="flex items-center justify-between gap-2">
                <button onClick={() => setOffset(value => value - 0.5)}>Earlier</button>
                <span className="tabular-nums">Delay {offset.toFixed(1)}s</span>
                <button onClick={() => setOffset(value => value + 0.5)}>Later</button>
            </div>}
            <label className="block">Add subtitles (.srt or .vtt)
                <input type="file" className="block mt-1" accept=".srt,.vtt" onChange={importCaptions} />
            </label>
            {loading && <div className="flex items-center justify-between gap-2">
                <p role="status">{loading}</p>
                <button type="button" onClick={() => { request.current?.abort(); setLoading(''); }}>Cancel</button>
            </div>}
            {message && <p role="alert">{message}</p>}
        </dialog>
    </>;
}

MovieTracks.propTypes = {
    local: PropTypes.object.isRequired,
    dialog: PropTypes.object.isRequired,
    setCaptions: PropTypes.func.isRequired,
};
