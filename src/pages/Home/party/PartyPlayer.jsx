import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import PlayerFrame from '../PlayerFrame';
import { VIDEO_SOURCES } from '../videoSources';
import { position } from './room';
import { createPlaybackSync } from './playbackSync';
import { FaMicrophone, FaMicrophoneSlash, FaVideo, FaVideoSlash, FaRedo, FaSync } from 'react-icons/fa';
import CallTile, { VoiceControls } from './CallTile';
import PartySubtitles from './PartySubtitles';

const source = VIDEO_SOURCES.find(item => item.name === 'CineSrc');
const origin = new URL(source.movie(1)).origin;
const format = seconds => {
    const n = Math.floor(seconds);
    return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
};

export default function PartyPlayer({ state, canControl, dispatch, call, friend }) {
    const { media, revision, playing } = state;
    const frame = useRef(null);
    const subtitleDialog = useRef(null);
    const [captions, setCaptions] = useState(false);
    const clock = useRef(state);
    const current = useRef(0);
    const initialized = useRef(false);
    const timelineReady = useRef(false);
    const pendingSeek = useRef(false);
    const [time, setTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [volume, setVolume] = useState(0.8);
    const [ready, setReady] = useState(false);
    const [problem, setProblem] = useState('');
    const [unprotectedRevision, setUnprotectedRevision] = useState(null);
    const protectedMode = unprotectedRevision !== revision;
    const [attempt, setAttempt] = useState(0);
    const [draft, setDraft] = useState(null);
    const scrubbing = draft !== null;
    const [videoHidden, setVideoHidden] = useState(false);
    const [audioBlocked, setAudioBlocked] = useState(false);
    const url = new URL(source[media.type](media.id, media.season, media.episode));
    const options = { controls: false, autoplay: false, autonext: false, autoskip: false, continueprompt: false, t: 0 };
    for (const [key, value] of Object.entries(options)) url.searchParams.set(key, value);

    const send = useCallback((command, ...args) => {
        frame.current?.contentWindow?.postMessage({ type: 'cinesrc:command', command, args }, origin);
    }, []);
    const sync = useMemo(() => createPlaybackSync(send), [send]);

    const align = useCallback((force = false) => {
        sync.interrupt();
        const target = position(clock.current);
        // The iframe can announce readiness before the movie has a timeline.
        // For a late join, use the latest room position once seeking is possible.
        const seek = force || Math.abs(target - current.current) > 0.5;
        pendingSeek.current = seek && !timelineReady.current;
        if (seek && timelineReady.current) send('seek', target);
        send(clock.current.playing ? 'play' : 'pause');
    }, [send, sync]);

    const resetPlayer = useCallback(() => {
        sync.reset();
        initialized.current = false;
        timelineReady.current = false;
        pendingSeek.current = false;
        current.current = 0;
        setReady(false);
        setTime(0);
        setDraft(null);
        setDuration(0);
        setProblem('');
    }, [sync]);

    // Keep the room, fullscreen container and call mounted across title changes.
    // Only the movie iframe and the selected subtitle track belong to a revision.
    useLayoutEffect(() => {
        const previous = clock.current;
        clock.current = state;
        if (previous.revision !== state.revision) {
            resetPlayer();
            setCaptions(false);
        } else if (ready) {
            // Heartbeats and membership changes only update the reference clock.
            const seek = previous.seekId !== state.seekId;
            if (!initialized.current || seek || previous.playing !== state.playing) {
                initialized.current = true;
                align(seek);
            }
        }
    }, [state, ready, align, resetPlayer]);

    useEffect(() => {
        document.addEventListener('visibilitychange', sync.interrupt);
        return () => {
            document.removeEventListener('visibilitychange', sync.interrupt);
            sync.interrupt();
        };
    }, [sync]);

    useEffect(() => {
        if (ready) send('setVolume', volume);
    }, [ready, send, volume]);

    useEffect(() => {
        const timeout = ready ? null : setTimeout(() => setProblem('Player unavailable. Try reloading.'), 20000);
        function receive(event) {
            if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
            const { type, currentTime, duration: reportedDuration, result, command } = event.data || {};
            if (type === 'cinesrc:error') {
                sync.interrupt();
                setProblem('Stream unavailable. Try reloading or changing the title.');
                return;
            }
            if (['cinesrc:seeking', 'cinesrc:seeked', 'cinesrc:pause', 'cinesrc:ended',
                'cinesrc:waiting', 'cinesrc:stalled', 'cinesrc:loadedmetadata'].includes(type)) {
                sync.interrupt();
            }
            if (type === 'cinesrc:ready') send('getDuration');
            if (['cinesrc:ready', 'cinesrc:loadedmetadata', 'cinesrc:timeupdate', 'cinesrc:play'].includes(type)) {
                clearTimeout(timeout);
                setReady(true);
                setProblem('');
            }
            const length = type === 'cinesrc:response' && command === 'getDuration' ? result : reportedDuration;
            const hasDuration = Number.isFinite(length) && length > 0;
            if (hasDuration) setDuration(length);
            if (hasDuration || type === 'cinesrc:loadedmetadata' || type === 'cinesrc:timeupdate') {
                timelineReady.current = true;
                if (pendingSeek.current) {
                    pendingSeek.current = false;
                    send('seek', position(clock.current));
                }
            }
            if (Number.isFinite(currentTime) && currentTime >= 0) {
                current.current = currentTime;
                setTime(currentTime);
                if (type === 'cinesrc:timeupdate' && ready && clock.current.playing && !scrubbing && !document.hidden) {
                    sync.progress(currentTime, position(clock.current), hasDuration ? length : duration);
                }
            }
            if (type === 'cinesrc:play' && !clock.current.playing) send('pause');
            if (type === 'cinesrc:ended' && clock.current.playing && canControl) {
                dispatch({ type: 'playback', revision, playing: false, time: 0, seek: true });
            }
        }
        window.addEventListener('message', receive);
        return () => {
            clearTimeout(timeout);
            window.removeEventListener('message', receive);
        };
    }, [attempt, canControl, dispatch, duration, ready, revision, scrubbing, send, sync]);

    function control(nextTime, nextPlaying = playing) {
        if (!canControl) return;
        dispatch({ type: 'playback', revision, playing: nextPlaying, seek: nextPlaying === playing,
            time: Math.max(0, Math.min(duration || 86400, nextTime)) });
    }

    function seek(e) {
        if (draft !== null) control(Number(e.currentTarget.value));
        setDraft(null);
    }

    function reload() {
        resetPlayer();
        setAttempt(value => value + 1);
    }

    const tools = <>
        {friend && ['audio', 'video'].map(kind => {
            const live = call.local[kind] === 'live';
            const pending = call.local[kind] === 'pending';
            const label = kind === 'audio' ? 'Mic' : 'Camera';
            return (
                <button key={kind} aria-pressed={live} aria-busy={pending}
                    title={pending ? 'Cancel ' + label : label + ' for ' + friend.name}
                    onClick={() => call.toggle(kind)}>
                    {kind === 'audio' ? (live ? <FaMicrophone /> : <FaMicrophoneSlash />)
                        : (live ? <FaVideo /> : <FaVideoSlash />)}
                    {label + (pending ? '…' : live ? ' on' : ' off')}
                </button>
            );
        })}
        <button className="ml-auto" aria-label="Resync" title="Resync" onClick={() => { send('setMuted', false); align(true); }}><FaSync /></button>
        <button aria-label="Reload player" title="Reload player" onClick={reload}><FaRedo /></button>
        {friend && <div className={call.remote.audio || (videoHidden && call.remote.video) ? 'friend-tools' : 'hidden'}>
            <VoiceControls key={friend.id} remote={call.remote} name={friend.name} onBlocked={setAudioBlocked} />
            {videoHidden && call.remote.video && <button onClick={() => setVideoHidden(false)}>Show video</button>}
        </div>}
        {call.error && <button className="call-error" onClick={call.dismiss}>{call.error} ×</button>}
    </>;

    return (
        <PlayerFrame reloadKey={`${revision}-${attempt}`} frameRef={frame} src={url.href} title={media.title} protectedMode={protectedMode}
            playing={playing && ready && !problem && !call.error && !audioBlocked && draft === null}
            tools={tools} overlay={<>
                <PartySubtitles key={revision} media={media} time={time} dialog={subtitleDialog}
                    enabled={captions} setEnabled={setCaptions} />
                {friend && (call.local.audio || call.local.video) &&
                    <span className="sharing-indicator" role="status">
                        {call.local.audio && <FaMicrophone aria-label="Microphone active or connecting" />}
                        {call.local.video && <FaVideo aria-label="Camera active or connecting" />}
                    </span>}
                {friend && call.remote.video && <CallTile remote={call.remote} name={friend.name}
                    hidden={videoHidden} onHide={() => setVideoHidden(true)} />}
            </>}>
            <div className="w-full flex gap-2 items-center tabular-nums">
                <span>{format(draft ?? time)}</span>
                <input type="range" className="min-w-0 flex-1 accent-red-500" aria-label="Party timeline"
                    disabled={!canControl || !duration} max={duration || 1} step="0.1" value={draft ?? time}
                    onChange={e => { sync.interrupt(); setDraft(Number(e.target.value)); }} onPointerUp={seek} onKeyUp={seek}
                    onPointerCancel={() => setDraft(null)} onBlur={() => setDraft(null)} />
                <span>{format(duration)}</span>
            </div>
            {canControl ? <>
                <button disabled={!ready} onClick={() => control(time - 10)}>−10s</button>
                <button className="primary" disabled={!ready} onClick={() => control(time, !playing)}>
                    {playing ? 'Pause' : 'Play'}
                </button>
                <button disabled={!ready} onClick={() => control(time + 10)}>+10s</button>
            </> : <span>{playing ? 'Playing together' : 'Party paused'}</span>}
            <label className="flex items-center gap-1 flex-1 min-w-0 justify-end">
                <span className="hidden sm:inline">Volume</span>
                <input aria-label="Personal volume" type="range" min="0" max="1" step="0.05" value={volume}
                    className="w-full max-w-24 min-w-0 accent-red-500" onChange={e => {
                        setVolume(Number(e.target.value));
                        send('setMuted', false);
                    }} />
            </label>
            <button type="button" title="Subtitles" aria-label="Subtitles" aria-haspopup="dialog"
                aria-pressed={captions} className={captions ? 'primary' : ''}
                onClick={() => subtitleDialog.current.showModal()}>CC</button>
            {(problem || !protectedMode) && (
                <button onClick={() => { setUnprotectedRevision(protectedMode ? revision : null); reload(); }}>
                    {protectedMode ? 'Retry without pop-up protection' : 'Restore pop-up protection'}
                </button>
            )}
            {(problem || !ready) && <span role="status">{problem || 'Connecting to CineSrc…'}</span>}
        </PlayerFrame>
    );
}

PartyPlayer.propTypes = {
    state: PropTypes.object.isRequired,
    canControl: PropTypes.bool.isRequired,
    dispatch: PropTypes.func.isRequired,
    call: PropTypes.object.isRequired,
    friend: PropTypes.object,
};
