import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import PlayerFrame from '../PlayerFrame';
import { partySources } from './partySources';
import { position } from './room';
import { createPlaybackSync } from './playbackSync';
import { FaRedo, FaSync } from 'react-icons/fa';
import { PartyCallTools, PartyCallOverlay } from './PartyCallControls';
import PartySubtitles from './PartySubtitles';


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
    const [started, setStarted] = useState(false);
    const [problem, setProblem] = useState('');
    const [selection, setSelection] = useState(null);
    const sourceIndex = selection?.revision === revision ? selection.index : 0;
    const source = partySources[sourceIndex];
    const nextProtected = partySources.findIndex((item, index) => index > sourceIndex && !item.requiresUnsandboxed);
    const [unprotectedSrc, setUnprotectedSrc] = useState(null);
    const [launch, setLaunch] = useState(null);
    const progressed = useRef(false);
    const firstSample = useRef(null);
    const [attempt, setAttempt] = useState(0);
    const [draft, setDraft] = useState(null);
    const scrubbing = draft !== null;
    const [videoHidden, setVideoHidden] = useState(false);
    const [audioBlocked, setAudioBlocked] = useState(false);
    const url = new URL(source.url(media));
    for (const [key, value] of Object.entries(source.options)) url.searchParams.set(key, value);
    const origin = url.origin;
    const permissionKey = revision + url.href;
    const protectedMode = unprotectedSrc !== permissionKey;
    const needsPermission = protectedMode && !!source.requiresUnsandboxed;
    const restart = !!source.restartOnControl;
    const launchId = restart && playing && !needsPermission ? [revision, state.seekId, attempt].join('-') : null;
    const launching = launchId !== null && launch?.id !== launchId;
    if (launchId && !launching) url.searchParams.set('startAt', String(launch.seconds));
    const awaitingStart = !!source.interactiveStart && !started && !needsPermission && (!restart || playing);
    const allowTap = awaitingStart && (canControl || playing);
    const displayTime = restart && !started ? state.time : time;

    const send = useCallback((command, ...args) => {
        const message = source.command?.(command, ...args);
        if (message) frame.current?.contentWindow?.postMessage(message, origin);
    }, [source, origin]);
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
        progressed.current = false;
        firstSample.current = null;
        timelineReady.current = false;
        pendingSeek.current = false;
        current.current = 0;
        setReady(false);
        setStarted(false);
        setTime(0);
        setDraft(null);
        setDuration(0);
        setProblem('');
    }, [sync]);

    const switchSource = useCallback(index => {
        resetPlayer();
        setUnprotectedSrc(null);
        setSelection({ revision, index });
    }, [resetPlayer, revision]);

    const unavailable = useCallback(() => {
        sync.interrupt();
        // Automatic fallback must never remove pop-up protection for the viewer.
        if (nextProtected !== -1) switchSource(nextProtected);
        else {
            setStarted(false);
            setProblem(source.name + ' could not start. Tap Play on the video or switch sources.');
        }
    }, [nextProtected, source, switchSource, sync]);

    // Keep the room, fullscreen container and call mounted across title changes.
    // Only the movie iframe and the selected subtitle track belong to a revision.
    useLayoutEffect(() => {
        const previous = clock.current;
        clock.current = state;
        if (previous.revision !== state.revision) {
            resetPlayer();
            setCaptions(false);
        } else if (ready && !restart) {
            // Heartbeats and membership changes only update the reference clock.
            const seek = previous.seekId !== state.seekId;
            if (!initialized.current || seek || previous.playing !== state.playing) {
                initialized.current = true;
                // Sending pause as the poster initializes can cancel the first real click.
                if (!awaitingStart || state.playing || seek || previous.playing) align(seek);
            }
        }
    }, [state, ready, align, resetPlayer, awaitingStart, restart]);

    // Freeze the embed URL between explicit commands. A moving room timestamp
    // in the URL would reload the entire movie on every heartbeat.
    useLayoutEffect(() => {
        if (!launchId && !launch) return;
        if (launchId === launch?.id) return;
        const target = position(clock.current);
        setLaunch(launchId ? { id: launchId, seconds: Math.floor(target) } : null);
        if (!restart) return;
        current.current = target;
        progressed.current = false;
        firstSample.current = null;
        setTime(target);
        setReady(false);
        setStarted(false);
        setProblem('');
        setDraft(null);
    }, [launch, launchId, restart]);

    useEffect(() => {
        if (!source.probeStatus) return;
        const element = frame.current;
        const probe = () => send('getDuration');
        element?.addEventListener('load', probe);
        return () => element?.removeEventListener('load', probe);
    }, [source, send, revision, attempt, protectedMode]);

    useEffect(() => {
        function visibility() {
            sync.interrupt();
            if (!document.hidden && initialized.current && clock.current.playing) send('play');
        }
        document.addEventListener('visibilitychange', visibility);
        return () => {
            document.removeEventListener('visibilitychange', visibility);
            sync.interrupt();
        };
    }, [sync, send]);

    useEffect(() => {
        if (ready) send('setVolume', volume);
    }, [ready, send, volume]);

    useEffect(() => {
        // Remove keyboard focus along with pointer access after the initial tap.
        if (source.interactiveStart && !allowTap && document.activeElement === frame.current) {
            frame.current?.blur();
        }
    }, [allowTap, source]);

    useEffect(() => {
        // Some embeds announce readiness but never start the requested title.
        // Only time out startup while visible, never an ordinary mid-movie stall.
        if (needsPermission || problem || launching || (restart && !playing) || (awaitingStart && !allowTap) ||
            (ready && (!playing || progressed.current))) return;
        let timer;
        function arm() {
            clearTimeout(timer);
            if (!document.hidden) timer = setTimeout(() => {
                if (document.hidden || progressed.current) return;
                if (source.interactiveStart) {
                    setStarted(false);
                    setProblem('Tap Play inside ' + source.name + ' or switch sources if it won’t load.');
                } else unavailable();
            }, ready ? 30000 : 20000);
        }
        arm();
        document.addEventListener('visibilitychange', arm);
        return () => {
            clearTimeout(timer);
            document.removeEventListener('visibilitychange', arm);
        };
    }, [attempt, playing, problem, ready, revision, unavailable, source, awaitingStart, allowTap, needsPermission, restart, launching, launchId]);

    useEffect(() => {
        function receive(event) {
            if (!frame.current || event.origin !== origin || event.source !== frame.current.contentWindow) return;
            let data = event.data;
            if (typeof data === 'string') {
                try { data = JSON.parse(data); } catch { return; }
            }
            const { type, currentTime, duration: reportedDuration, result, command, paused } = source.event(data) || {};
            if (source.probeStatus && paused === false && !clock.current.playing) send('pause');
            if (type === 'cinesrc:error') return unavailable();
            if (restart && type === 'cinesrc:pause' && clock.current.playing) {
                setStarted(false);
                setProblem('VidLink paused on this device. Tap Play or Resync.');
            }
            if (['cinesrc:seeking', 'cinesrc:seeked', 'cinesrc:pause', 'cinesrc:ended',
                'cinesrc:waiting', 'cinesrc:stalled', 'cinesrc:loadedmetadata'].includes(type)) {
                sync.interrupt();
            }
            if (type === 'cinesrc:ready') send('getDuration');
            if (['cinesrc:ready', 'cinesrc:loadedmetadata', 'cinesrc:timeupdate', 'cinesrc:play'].includes(type)) {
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
                // A one-off timestamp after a seek doesn't mean the poster is gone.
                if (type === 'cinesrc:timeupdate' && awaitingStart && clock.current.playing) {
                    if (firstSample.current !== null && currentTime > firstSample.current &&
                        currentTime - firstSample.current < 4) setStarted(true);
                    firstSample.current = currentTime;
                }
                if (type === 'cinesrc:timeupdate' && !awaitingStart && currentTime > current.current &&
                    currentTime - current.current < 4 && clock.current.playing) {
                    progressed.current = true;
                }
                current.current = currentTime;
                setTime(currentTime);
                if (!restart && type === 'cinesrc:timeupdate' && ready && clock.current.playing && !scrubbing && !document.hidden) {
                    sync.progress(currentTime, position(clock.current), hasDuration ? length : duration);
                }
            }
            if (type === 'cinesrc:play') {
                if (awaitingStart) setStarted(true);
                if (!clock.current.playing) {
                    if (allowTap && canControl) {
                        // A first click inside the iframe is also the controller's Play action.
                        initialized.current = true;
                        dispatch({ type: 'playback', revision, playing: true, time: clock.current.time, seek: false });
                    } else send('pause');
                } else if (!restart && awaitingStart && initialized.current) {
                    // A viewer may have spent several seconds on the poster.
                    const target = position(clock.current);
                    if (Math.abs(target - current.current) > 0.5) send('seek', target);
                }
            }
            if (type === 'cinesrc:ended' && clock.current.playing && canControl) {
                dispatch({ type: 'playback', revision, playing: false, time: 0, seek: true });
            }
        }
        window.addEventListener('message', receive);
        return () => window.removeEventListener('message', receive);
    }, [attempt, canControl, dispatch, duration, ready, revision, scrubbing, send, sync, source, origin, unavailable, awaitingStart, allowTap, restart]);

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

    function toggleProtection() {
        setUnprotectedSrc(protectedMode ? permissionKey : null);
        reload();
    }

    const surface = needsPermission ? (
        <div className="party-permission">
            <p>{source.name} needs pop-up protection turned off and may redirect you.
                Seeking or resuming reloads the player and may restore saved progress.</p>
            <div className="flex flex-wrap justify-center gap-2">
                {nextProtected !== -1 && <button type="button" onClick={() => switchSource(nextProtected)}>
                    Use {partySources[nextProtected].name}
                </button>}
                <button type="button" className="primary" onClick={toggleProtection}>Allow {source.name} once</button>
            </div>
        </div>
    ) : restart && !playing ? (
        <div className="party-permission">
            <p>{source.name} · Paused at {format(state.time)}</p>
            {canControl ? <button className="primary" onClick={() => control(state.time, true)}>Play for everyone</button>
                : <p>Waiting for the host to start playback.</p>}
        </div>
    ) : launching ? <span /> : undefined;

    const tools = <PartyCallTools call={call} friend={friend} videoHidden={videoHidden} setVideoHidden={setVideoHidden}
        setAudioBlocked={setAudioBlocked}>
        <button className="ml-auto" disabled={needsPermission || (restart && !playing)} aria-label="Resync" title="Resync" onClick={() => {
            if (restart) return reload();
            send('setMuted', false);
            align(true);
        }}><FaSync /></button>
        <button disabled={needsPermission} aria-label="Reload player" title="Reload player" onClick={reload}><FaRedo /></button>
    </PartyCallTools>;

    return (
        <PlayerFrame reloadKey={`${revision}-${attempt}`} frameRef={frame} src={url.href} title={media.title} protectedMode={protectedMode}
            surface={surface} interactive={!!surface || allowTap}
            playing={playing && ready && !awaitingStart && !problem && !call.error && !call.enableAudio && !audioBlocked && draft === null}
            tools={tools} overlay={<>
                <PartySubtitles key={revision} media={media} time={time} dialog={subtitleDialog}
                    enabled={captions} setEnabled={setCaptions} />
                <PartyCallOverlay call={call} friend={friend} videoHidden={videoHidden} setVideoHidden={setVideoHidden} />
            </>}>
            <div className="w-full flex gap-2 items-center tabular-nums">
                <select aria-label="My playback source" value={sourceIndex}
                    className="min-w-0 max-w-24 rounded-md bg-gray-900 p-1 text-white"
                    onChange={e => switchSource(Number(e.target.value))}>
                    {partySources.map((item, index) => <option key={item.name} value={index}>{item.name}</option>)}
                </select>
                <span>{format(draft ?? displayTime)}</span>
                <input type="range" className="min-w-0 flex-1 accent-red-500" aria-label="Party timeline"
                    disabled={!canControl || !duration} max={duration || 1} step="0.1" value={draft ?? displayTime}
                    onChange={e => { sync.interrupt(); setDraft(Number(e.target.value)); }} onPointerUp={seek} onKeyUp={seek}
                    onPointerCancel={() => setDraft(null)} onBlur={() => setDraft(null)} />
                <span>{format(duration)}</span>
            </div>
            {canControl ? <>
                <button disabled={!ready && !(restart && duration)} onClick={() => control(displayTime - 10)}>−10s</button>
                <button className="primary" disabled={needsPermission || (!restart && !ready && !allowTap)} onClick={() => {
                    if (restart) return control(started ? time : position(clock.current), !playing);
                    if (allowTap && !playing && !ready) send('play');
                    else control(awaitingStart ? position(clock.current) : time, !playing);
                }}>
                    {playing ? 'Pause' : 'Play'}
                </button>
                <button disabled={!ready && !(restart && duration)} onClick={() => control(displayTime + 10)}>+10s</button>
            </> : <span>{playing ? 'Playing together' : 'Party paused'}</span>}
            {source.volume && <label className="flex items-center gap-1 flex-1 min-w-0 justify-end">
                <span className="hidden sm:inline">Volume</span>
                <input aria-label="Personal volume" type="range" min="0" max="1" step="0.05" value={volume}
                    className="w-full max-w-24 min-w-0 accent-red-500" onChange={e => {
                        setVolume(Number(e.target.value));
                        send('setMuted', false);
                    }} />
            </label>}
            <button type="button" title="Subtitles" aria-label="Subtitles" aria-haspopup="dialog"
                aria-pressed={captions} className={captions ? 'primary' : ''}
                onClick={() => subtitleDialog.current.showModal()}>CC</button>
            {!needsPermission && (problem || !protectedMode) && (
                <button onClick={toggleProtection}>
                    {protectedMode ? 'Retry without pop-up protection' : 'Restore pop-up protection'}
                </button>
            )}
            {!surface && (problem || !ready || allowTap) && <span role="status">
                {problem || (allowTap ? 'Tap Play inside ' + source.name + ' to start.' :
                    awaitingStart ? 'Waiting for the host to start.' : 'Connecting to ' + source.name + '…')}
            </span>}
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
