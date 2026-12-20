import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { deadline, localPosition } from './localRoom';
import { loadProgress, saveProgress } from './movieMatching';

export default function useLocalSync(state, me, dispatch, reconnecting) {
    const video = useRef(null);
    const control = useRef(null);
    const latest = useRef(null);
    const [file, setFile] = useState(null);
    const [phase, setPhase] = useState('picking');
    const [duration, setDuration] = useState(0);
    const [time, setTime] = useState(0);
    const [resume, setResume] = useState(0);
    const [offset, setOffset] = useState(0);
    const [digest, setDigest] = useState('');
    const [error, setError] = useState('');
    const [audioError, setAudioError] = useState('');
    const [hidden, setHidden] = useState(document.hidden);
    const { sequence, wait } = state.local;
    const reported = hidden && wait && file ? 'away' : phase;

    useLayoutEffect(() => {
        latest.current = { state, offset, reconnecting, duration, digest, host: me.role === 'host' };
    });

    // Report only readiness, duration and an optional comparison result.
    // Re-send after a reconnect if the host lost this participant's status.
    useEffect(() => {
        if (reconnecting || (me.local.phase === reported && me.local.duration === duration &&
            me.local.digest === digest)) return;
        dispatch({ type: 'local-status', revision: state.revision, phase: reported, duration, digest });
    }, [dispatch, reported, duration, digest, me.local, state.revision, reconnecting]);

    const choose = useCallback(next => {
        setFile(next);
        setPhase('loading');
        setTime(0);
        setDuration(0);
        setOffset(0);
        setDigest('');
        setError('');
        setAudioError('');
        setResume(loadProgress(next));
    }, []);

    useEffect(() => {
        if (!file) return;
        const element = video.current;
        const url = URL.createObjectURL(file);
        let alternate;
        let disposed = false;
        let unlocked = false;
        let starting = false;
        let buffering = false;
        let hasPlayed = false;
        let intentionalPause = false;
        let scheduled, waitingTimer;
        let lastSaved = 0;

        function pauseLocal() {
            if (element.paused) return;
            intentionalPause = true;
            element.pause();
        }

        function remember() {
            if (hasPlayed) saveProgress(file, element.currentTime, element.duration);
        }

        function fail(message) {
            unlocked = false;
            setError(message);
            setPhase('error');
        }

        function metadata() {
            intentionalPause = false;
            if (!Number.isFinite(element.duration) || element.duration <= 0) {
                fail('This file has no playable duration. Try another video.');
                return;
            }
            setDuration(element.duration);
            if (unlocked) align();
            if (!unlocked && !starting) setPhase('unlock');
        }

        function changeAudio(startTrack, fallback) {
            if (disposed || !element.readyState) return false;
            alternate?.dispose();
            alternate = null;
            setAudioError('');
            const failed = reason => {
                alternate = null;
                setAudioError((reason || 'This track could not play in sync.') + ' Restored the original audio.');
                fallback();
            };
            if (startTrack) {
                try {
                    alternate = startTrack(element, failed);
                } catch {
                    failed('Could not start the audio player on this device.');
                    return false;
                }
            }
            return true;
        }

        function setMuted(value) {
            if (alternate) alternate.setMuted(value);
            else element.muted = value;
        }

        function updateTime() {
            setTime(element.currentTime);
            if (hasPlayed && performance.now() - lastSaved > 5000) {
                remember();
                lastSaved = performance.now();
            }
        }

        function recover() {
            clearTimeout(waitingTimer);
            waitingTimer = null;
            if (!buffering) return;
            buffering = false;
            if (unlocked) setPhase('ready');
        }

        function waiting() {
            if (!unlocked || buffering || waitingTimer) return;
            waitingTimer = setTimeout(() => {
                waitingTimer = null;
                if (element.readyState >= 3 || !unlocked) return;
                buffering = true;
                setPhase('waiting');
            }, 1200);
        }

        async function start(gesture) {
            if (starting || disposed) return;
            starting = true;
            if (gesture) {
                unlocked = false;
                recover();
                setError('');
                setPhase('loading');
            }
            try {
                await element.play();
                if (disposed || !Number.isFinite(element.duration) || element.duration <= 0) return;
                unlocked = true;
                setPhase('ready');
                if (gesture) {
                    pauseLocal();
                    element.currentTime = Math.max(0, Math.min(element.duration, localPosition(latest.current.state) + latest.current.offset));
                }
            } catch (reason) {
                if (disposed || (!gesture && reason.name === 'AbortError')) return;
                unlocked = false;
                if (reason.name === 'NotSupportedError') fail('This browser cannot play the selected video. Try an MP4 file.');
                else setPhase('blocked');
            } finally {
                starting = false;
            }
        }

        // Play, pause and seek share one host deadline. The heartbeat updates
        // the target without replaying a command or continually seeking.
        function apply(force = false) {
            const { state: room, offset: adjustment, reconnecting: offline } = latest.current;
            if (!unlocked || disposed) return;
            if (offline || (document.hidden && room.local.wait)) {
                pauseLocal();
                return;
            }
            if (performance.now() < deadline(room) - 2) return;
            const target = localPosition(room) + adjustment;
            const speed = room.local.speed;
            const drift = target - element.currentTime;
            if (!room.playing || target < 0 || target >= element.duration) {
                pauseLocal();
                if (force || Math.abs(drift) > 0.08) {
                    const bounded = Math.max(0, Math.min(element.duration, target));
                    if (Math.abs(bounded - element.currentTime) > 0.01) element.currentTime = bounded;
                }
                if (target >= element.duration && room.playing) ended();
                return;
            }
            if (!force && (element.seeking || buffering || waitingTimer)) return;
            if (force || Math.abs(drift) > 1.25) {
                if (Math.abs(drift) > 0.04) element.currentTime = target;
                element.playbackRate = speed;
            } else {
                const correction = Math.abs(drift) > 0.12 ? Math.max(-0.06, Math.min(0.06, drift * 0.18)) : 0;
                const rate = speed + correction;
                if (Math.abs(element.playbackRate - rate) > 0.005) element.playbackRate = rate;
            }
            if (element.paused && !starting) start(false);
        }

        function align() {
            clearTimeout(scheduled);
            const delay = deadline(latest.current.state) - performance.now();
            if (delay > 0) scheduled = setTimeout(() => apply(true), Math.ceil(delay));
            else apply(true);
        }

        function visibility() {
            setHidden(document.hidden);
            if (document.hidden) {
                remember();
                // Mobile browsers may freeze this tab before React effects run.
                const current = latest.current;
                if (current.state.local.wait && !current.reconnecting) {
                    dispatch({ type: 'local-status', revision: current.state.revision, phase: 'away',
                        duration: current.duration, digest: current.digest });
                }
            }
            align();
        }

        let endedSequence = -1;
        function ended() {
            const { state: room, host } = latest.current;
            if (!unlocked || !room.playing || performance.now() < deadline(room) || endedSequence === room.local.sequence) return;
            endedSequence = room.local.sequence;
            setPhase('ended');
            saveProgress(file, 0, element.duration);
            hasPlayed = false;
            if (host) dispatch({ type: 'local-control', action: 'end', sequence: endedSequence, revision: room.revision });
        }

        function playing() {
            if (!unlocked) return;
            hasPlayed = true;
            recover();
            setPhase('ready');
        }

        function paused() {
            remember();
            if (intentionalPause) {
                intentionalPause = false;
                return;
            }
            const { state: room, reconnecting: offline, offset: adjustment } = latest.current;
            if (!unlocked || !element.paused || element.ended || starting || offline || document.hidden ||
                !room.playing || performance.now() < deadline(room)) return;
            const target = localPosition(room) + adjustment;
            if (target <= 0 || target >= element.duration) return;
            // A system interruption during playback requires a fresh user gesture.
            unlocked = false;
            setPhase('blocked');
        }

        const events = {
            loadedmetadata: metadata, timeupdate: updateTime, waiting, canplay: recover, playing,
            pause: paused, ended, error: () => fail('Could not read this video. Choose a file supported by your browser.'),
        };
        for (const [name, fn] of Object.entries(events)) element.addEventListener(name, fn);
        document.addEventListener('visibilitychange', visibility);
        window.addEventListener('pageshow', visibility);
        element.src = url;
        control.current = { align, unlock: () => start(true), changeAudio, setMuted };
        const interval = setInterval(() => apply(), 400);
        return () => {
            disposed = true;
            control.current = null;
            clearInterval(interval);
            clearTimeout(scheduled);
            alternate?.dispose();
            clearTimeout(waitingTimer);
            document.removeEventListener('visibilitychange', visibility);
            window.removeEventListener('pageshow', visibility);
            for (const [name, fn] of Object.entries(events)) element.removeEventListener(name, fn);
            remember();
            element.pause();
            element.removeAttribute('src');
            element.load();
            URL.revokeObjectURL(url);
        };
    }, [file, dispatch]);

    useEffect(() => {
        if (phase !== 'waiting') control.current?.align();
    }, [sequence, wait, offset, reconnecting, phase]);

    return { video, file, choose, phase, duration, time, resume, offset, setOffset, digest, setDigest, error, audioError,
        setMuted(value) {
            if (control.current) control.current.setMuted(value);
            else video.current.muted = value;
        },
        changeAudio: (startTrack, fallback) => control.current?.changeAudio(startTrack, fallback),
        unlock: () => control.current?.unlock(), resync: () => control.current?.align() };
}
