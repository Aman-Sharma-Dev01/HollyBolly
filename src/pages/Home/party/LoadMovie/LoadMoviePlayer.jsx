import { useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { FaFolderOpen, FaPause, FaPlay, FaSync, FaVolumeMute, FaVolumeUp } from 'react-icons/fa';
import PlayerFrame from '../../PlayerFrame';
import { PartyCallOverlay, PartyCallTools } from '../PartyCallControls';
import MovieTracks from './MovieTracks';
import FileMatch from './FileMatch';
import { localPosition, speeds } from './localRoom';
import { format } from './movieMatching';
import useLocalSync from './useLocalSync';
import './loadMovie.css';

export default function LoadMoviePlayer({ state, dispatch, me, friend, call, reconnecting }) {
    const local = useLocalSync(state, me, dispatch, reconnecting);
    const { video, file, duration, phase, time, offset, setOffset, resume, error } = local;
    const picker = useRef(null);
    const dialog = useRef(null);
    const [captions, setCaptions] = useState(false);
    const [version, setVersion] = useState(0);
    const [draft, setDraft] = useState(null);
    const [volume, setVolume] = useState(1);
    const [muted, setMuted] = useState(false);
    const [systemVolume, setSystemVolume] = useState(false);
    const [videoHidden, setVideoHidden] = useState(false);
    const [audioBlocked, setAudioBlocked] = useState(false);
    const callProps = { call, friend, videoHidden, setVideoHidden };
    const host = me.role === 'host';
    const controller = host || me.role === 'admin';
    const limit = state.people[0].local.duration;
    const ready = phase === 'ready' || phase === 'ended';
    const { speed, waiting, wait } = state.local;
    const wantsPlay = state.playing || waiting;
    const missing = state.people.filter(person => !['ready', 'ended'].includes(person.local.phase));
    const roomTime = Math.min(limit, Math.max(0, ready && state.playing ? time - offset : localPosition(state)));
    const playDisabled = reconnecting || (!wantsPlay && (!limit || !ready || (wait && missing.length > 0)));

    function control(action, value) {
        if (controller && !reconnecting) dispatch({ type: 'local-control', revision: state.revision, action, value });
    }

    function seek(event) {
        if (draft !== null) control('seek', Number(event.currentTarget.value));
        setDraft(null);
    }

    function choose(event) {
        const next = event.target.files[0];
        event.target.value = '';
        if (!next) return;
        setDraft(null);
        setCaptions(false);
        setVersion(value => value + 1);
        local.choose(next);
    }

    function changeVolume(event) {
        const level = Number(event.target.value);
        const element = video.current;
        element.volume = level;
        local.setMuted(level === 0);
        setSystemVolume(Math.abs(element.volume - level) > 0.01);
        setVolume(element.volume);
        setMuted(level === 0);
    }

    const tools = <PartyCallTools {...callProps} setAudioBlocked={setAudioBlocked}>
        <button className="ml-auto" title="Resync my video" aria-label="Resync my video"
            disabled={!ready} onClick={local.resync}><FaSync /></button>
        <button title="Choose video" aria-label="Choose video" onClick={() => picker.current.click()}><FaFolderOpen /></button>
    </PartyCallTools>;

    const overlay = <>
        {!ready && <div className="load-prompt">
            {(!file || error) ? <button className="primary" onClick={() => picker.current.click()}>
                <FaFolderOpen /> {error ? 'Choose another video' : 'Choose video'}
            </button> : phase === 'loading' && duration > 0 ? <span role="status">Opening video…</span>
                : <button className="primary" onClick={local.unlock}>
                    <FaPlay /> {phase === 'waiting' ? 'Retry playback' : phase === 'loading' ? 'Load video' : 'Ready'}
                </button>}
        </div>}
        {ready && waiting && <div className="load-prompt"><span role="status">Waiting for everyone…</span></div>}
        {file && <MovieTracks key={version} local={local} dialog={dialog} setCaptions={setCaptions} />}
        <PartyCallOverlay {...callProps} />
    </>;

    return <div className="load-movie space-y-3">
        <input ref={picker} hidden type="file" aria-label="Select a video from your device"
            accept="video/*,.mkv,.mov,.m4v,.webm,.mp4,.avi" onChange={choose} />
        <PlayerFrame title="LoadMovie" tools={tools} overlay={overlay}
            surface={<video ref={video} className="absolute inset-0 h-full w-full object-contain"
                playsInline preload="auto" disablePictureInPicture aria-label="Local movie" />}
            playing={state.playing && ready && !audioBlocked && !call.error && draft === null}>
            <div className="w-full flex gap-2 items-center tabular-nums">
                <span>{format(draft ?? roomTime)}</span>
                <input type="range" aria-label="Room timeline" className="min-w-0 flex-1 accent-red-500"
                    disabled={!controller || !limit || reconnecting} min="0" max={limit || 1} step="0.1"
                    value={draft ?? roomTime} onChange={event => setDraft(Number(event.target.value))}
                    onPointerUp={seek} onKeyUp={seek} onPointerCancel={() => setDraft(null)} onBlur={() => setDraft(null)} />
                <span>{format(limit)}</span>
            </div>
            {controller ? <>
                <button disabled={!limit || reconnecting} aria-label="Back 10 seconds" onClick={() => control('seek', roomTime - 10)}>−10s</button>
                <button className="primary" disabled={playDisabled} aria-label={wantsPlay ? 'Pause everyone' : 'Play for everyone'}
                    onClick={() => control(wantsPlay ? 'pause' : 'play')}>{wantsPlay ? <FaPause /> : <FaPlay />}</button>
                <button disabled={!limit || reconnecting} aria-label="Forward 10 seconds" onClick={() => control('seek', roomTime + 10)}>+10s</button>
                <select className="rounded-md bg-gray-900 py-2" aria-label="Room playback speed" value={speed}
                    disabled={!limit || reconnecting} onChange={e => control('speed', Number(e.target.value))}>
                    {speeds.map(rate => <option key={rate} value={rate}>{rate}×</option>)}
                </select>
            </> : <span>{state.playing ? 'Playing' : 'Paused'} · {speed}×</span>}
            <button aria-label={muted ? 'Unmute movie' : 'Mute movie'} onClick={() => {
                local.setMuted(!muted);
                setMuted(!muted);
            }}>{muted ? <FaVolumeMute /> : <FaVolumeUp />}</button>
            {!systemVolume && <input type="range" aria-label="My movie volume" className="load-volume accent-red-500"
                min="0" max="1" step="0.05" value={muted ? 0 : volume} onChange={changeVolume} />}
            <button type="button" aria-label="Audio and subtitles" aria-haspopup="dialog" title="Audio and subtitles"
                className={captions ? 'primary' : ''} disabled={!file} onClick={() => dialog.current.showModal()}>Audio &amp; CC</button>
        </PlayerFrame>

        <div className="panel space-y-3">
            <div className="flex flex-wrap gap-2 items-center">
                <strong className="min-w-0 flex-1 truncate">{file?.name || 'Your local video'}</strong>
                <button onClick={() => picker.current.click()}>{file ? 'Change my file' : 'Select video'}</button>
            </div>
            {error && <p role="alert">{error}</p>}
            {local.audioError && <p role="alert">{local.audioError}</p>}
            {!file && <p>Choose the same movie or episode on each device. Video files stay on your device.</p>}
            {['unlock', 'blocked'].includes(phase) && <p>Tap Ready on the video to enable playback and sound.</p>}
            {systemVolume && <p>Use your device volume buttons to adjust the movie.</p>}
            <FileMatch key={version} file={file} digest={local.digest} setDigest={local.setDigest} people={state.people} />
            <div className="flex items-center justify-between flex-wrap gap-2 border-t border-white/10 pt-3">
                <span role="status" className="text-sm text-gray-300">
                    {missing.length && wait ? 'Waiting for ' + missing.map(person => person.name).join(', ')
                        : missing.length ? 'Waiting is off' : 'Everyone is ready'}
                </span>
                {host && <label className="flex gap-2 items-center text-sm">
                    <input className="accent-red-500" type="checkbox" checked={wait}
                        onChange={() => dispatch({ type: 'local-wait', revision: state.revision })} />
                    Wait for everyone
                </label>}
            </div>
            {host && wait && <p>Playback pauses when someone switches tabs or stalls, then resumes when everyone is ready.</p>}
            {controller && ready && resume >= 3 && resume < duration - 1 && !wantsPlay && roomTime < 2 &&
                <button disabled={playDisabled} onClick={() => control('resume', resume - offset)}>Resume together at {format(resume)}</button>}
            {file && <details>
                <summary className="cursor-pointer">My video offset · {offset > 0 ? '+' : ''}{offset.toFixed(1)}s</summary>
                <div className="flex gap-2 items-center flex-wrap mt-2">
                    {[-5, -0.5, 0, 0.5, 5].map(n => <button key={n}
                        onClick={() => setOffset(value => n ? Math.max(-3600, Math.min(3600, value + n)) : 0)}>
                        {n ? (n > 0 ? '+' : '') + n + 's' : 'Reset'}
                    </button>)}
                </div>
                <p className="mt-2">If your copy has a longer intro, add time to skip ahead on your device.</p>
            </details>}
        </div>
    </div>;
}

LoadMoviePlayer.propTypes = {
    state: PropTypes.object.isRequired, me: PropTypes.object.isRequired,
    dispatch: PropTypes.func.isRequired, friend: PropTypes.object,
    call: PropTypes.object.isRequired, reconnecting: PropTypes.bool.isRequired,
};
