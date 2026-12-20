import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { FaEyeSlash, FaMinus, FaPlus, FaVolumeMute, FaVolumeUp } from 'react-icons/fa';

function usePlayback(stream, ref) {
    const [blocked, setBlocked] = useState(false);
    const play = useCallback(() => {
        const element = ref.current;
        if (!element || !stream || element.srcObject !== stream) return;
        element.play().catch(error => {
            if (element.srcObject === stream && element.paused && error.name !== 'AbortError') setBlocked(true);
        });
    }, [ref, stream]);

    useEffect(() => {
        const element = ref.current;
        setBlocked(false);
        if (!element || !stream) return;
        const playing = () => setBlocked(false);
        const paused = () => {
            if (element.paused && stream.active) setBlocked(true);
        };
        const resume = () => {
            if (document.visibilityState === 'visible' && element.paused) play();
        };
        element.addEventListener('playing', playing);
        element.addEventListener('pause', paused);
        document.addEventListener('visibilitychange', resume);
        const tracks = stream.getTracks();
        tracks.forEach(track => track.addEventListener('unmute', resume));
        element.srcObject = stream;
        play();
        return () => {
            element.removeEventListener('playing', playing);
            element.removeEventListener('pause', paused);
            document.removeEventListener('visibilitychange', resume);
            tracks.forEach(track => track.removeEventListener('unmute', resume));
            element.srcObject = null;
        };
    }, [ref, stream, play]);
    return [blocked, play];
}

export function VoiceControls({ remote, name, onBlocked }) {
    const audio = useRef(null);
    const mixer = useRef(null);
    const [volume, setVolume] = useState(100);
    const [muted, setMuted] = useState(false);
    const [audioBlocked, playAudio] = usePlayback(remote.audio, audio);
    const [boostAvailable, setBoostAvailable] = useState(() => !!window.AudioContext);
    const maxVolume = boostAvailable ? 150 : 100;
    const audibleVolume = muted ? 0 : Math.min(volume, maxVolume);

    useEffect(() => {
        onBlocked(audioBlocked && !muted);
        return () => onBlocked(false);
    }, [audioBlocked, muted, onBlocked]);

    // Ordinary voice playback uses the native element. Mix only for a boost
    // or when the browser does not let the page lower the native volume.
    function enableMixer(next) {
        if (!boostAvailable || !remote.audio) return;
        if (next <= 100) {
            audio.current.volume = next / 100;
            if (Math.abs(audio.current.volume - next / 100) < 0.001) return;
        }
        if (mixer.current) {
            mixer.current.context.resume().catch(() => {});
            return;
        }
        let context;
        try {
            context = new AudioContext();
            const source = context.createMediaStreamSource(remote.audio);
            const gain = context.createGain();
            gain.gain.value = 0;
            source.connect(gain).connect(context.destination);
            mixer.current = { context, gain, source };
            context.onstatechange = applyVolume;
            applyVolume();
            context.resume().catch(() => {
                if (mixer.current?.context === context) setBoostAvailable(false);
            });
        } catch {
            context?.close();
            setBoostAvailable(false);
        }
    }

    const level = useRef(1);
    function applyVolume() {
        const element = audio.current;
        if (!element) return;
        const output = mixer.current;
        element.volume = Math.min(1, level.current);
        const mixing = output?.context.state === 'running' && Math.abs(element.volume - level.current) > 0.001;
        element.muted = mixing || level.current === 0;
        if (output) output.gain.gain.value = mixing ? level.current : 0;
    }

    useLayoutEffect(() => () => {
        const output = mixer.current;
        if (!output) return;
        mixer.current = null;
        output.context.onstatechange = null;
        output.context.close();
    }, [boostAvailable]);

    // A friend toggling their microphone creates a new incoming stream.
    useLayoutEffect(() => {
        const output = mixer.current;
        if (!output) return;
        output.source?.disconnect();
        output.source = null;
        if (remote.audio) {
            output.source = output.context.createMediaStreamSource(remote.audio);
            output.source.connect(output.gain);
        }
    }, [remote.audio]);

    useLayoutEffect(() => {
        level.current = audibleVolume / 100;
        applyVolume();
    }, [audibleVolume, remote.audio, boostAvailable]);

    return (
        <div className={remote.audio ? 'friend-volume' : 'hidden'}>
            <audio ref={audio} autoPlay playsInline />
            <button aria-label={muted || audioBlocked ? 'Hear friend' : 'Mute friend'}
                onClick={() => {
                    if (muted || audioBlocked) {
                        level.current = Math.min(volume, maxVolume) / 100;
                        enableMixer(volume);
                        setMuted(false);
                        applyVolume();
                        playAudio();
                    } else setMuted(true);
                }}>
                {audioBlocked ? 'Tap to hear' : muted ? <FaVolumeMute /> : <FaVolumeUp />}
            </button>
            <label className="flex flex-1 min-w-0 items-center gap-1 pr-2 tabular-nums">
                <input type="range" min="0" max={maxVolume} step="5"
                    className="min-w-0 flex-1 h-8 cursor-pointer accent-red-500"
                    aria-label={name + ' voice volume'}
                    aria-valuetext={audibleVolume + '%'}
                    value={audibleVolume}
                    onChange={e => {
                        const next = Number(e.target.value);
                        enableMixer(next);
                        if (next > 0) {
                            setVolume(next);
                            if (audioBlocked) playAudio();
                        }
                        setMuted(next === 0);
                    }} />
                <span>{audibleVolume}%</span>
            </label>
        </div>
    );
}

const participantProps = { name: PropTypes.string.isRequired, remote: PropTypes.object.isRequired };
VoiceControls.propTypes = { ...participantProps, onBlocked: PropTypes.func.isRequired };

export default function CallTile({ remote, name, onHide, hidden }) {
    const tile = useRef(null);
    const video = useRef(null);
    const drag = useRef(null);
    const timer = useRef(null);
    const [showTools, setShowTools] = useState(false);
    const [playingStream, setPlayingStream] = useState(null);
    const [videoBlocked, playVideo] = usePlayback(hidden ? null : remote.video, video);
    const visible = !hidden && (videoBlocked || playingStream === remote.video);

    function reveal() {
        clearTimeout(timer.current);
        setShowTools(true);
        timer.current = setTimeout(() => setShowTools(false), 2500);
    }

    useEffect(() => () => clearTimeout(timer.current), []);

    function resize(delta) {
        const element = tile.current;
        const limit = Math.min(480, window.innerWidth - 24, window.innerHeight * 0.9);
        element.style.width = Math.max(128, Math.min(limit, element.offsetWidth + delta)) + 'px';
        reveal();
    }

    function move(x, y) {
        const element = tile.current;
        const viewport = window.visualViewport;
        const width = viewport?.width ?? window.innerWidth;
        const height = viewport?.height ?? window.innerHeight;
        const left = viewport?.offsetLeft ?? 0;
        const top = viewport?.offsetTop ?? 0;
        const { marginLeft, marginRight, marginTop, marginBottom } = getComputedStyle(element);
        const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
        // Fixed positioning includes the safe-area margins in the final offset.
        element.style.left = clamp(x - parseFloat(marginLeft), left,
            left + width - element.offsetWidth - parseFloat(marginRight) - parseFloat(marginLeft)) + 'px';
        element.style.top = clamp(y - parseFloat(marginTop), top,
            top + height - element.offsetHeight - parseFloat(marginBottom) - parseFloat(marginTop)) + 'px';
    }

    useLayoutEffect(() => {
        const fit = () => {
            const box = tile.current.getBoundingClientRect();
            move(box.left, box.top);
        };
        fit();
        const observer = new ResizeObserver(fit);
        observer.observe(tile.current);
        window.addEventListener('resize', fit);
        window.visualViewport?.addEventListener('resize', fit);
        window.visualViewport?.addEventListener('scroll', fit);
        document.addEventListener('fullscreenchange', fit);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', fit);
            window.visualViewport?.removeEventListener('resize', fit);
            window.visualViewport?.removeEventListener('scroll', fit);
            document.removeEventListener('fullscreenchange', fit);
        };
    }, []);

    return (
        <div ref={tile} className="call-tile" tabIndex={visible ? 0 : -1} role="group"
            style={{ visibility: hidden ? 'hidden' : 'visible', opacity: visible ? 1 : 0, pointerEvents: visible ? 'auto' : 'none' }}
            aria-label={name + ' · Arrow keys move the video, plus and minus resize it'}
            onFocus={reveal}
            onPointerDown={e => {
                if (!e.isPrimary || e.button !== 0 || e.target.closest('button')) return;
                reveal();
                const box = tile.current.getBoundingClientRect();
                drag.current = { x: e.clientX - box.left, y: e.clientY - box.top, start: e.clientX };
                tile.current.setPointerCapture(e.pointerId);
            }}
            onPointerMove={e => {
                if (e.pointerType === 'mouse') reveal();
                if (!drag.current || !e.isPrimary) return;
                const x = e.clientX - drag.current.x;
                const y = e.clientY - drag.current.y;
                tile.current.style.transform = '';
                move(x, y);
                const box = tile.current.getBoundingClientRect();
                const beyondEdge = Math.abs(x - box.left) > Math.min(44, box.width / 4);
                drag.current.hide = beyondEdge && Math.abs(e.clientX - drag.current.start) > 24;
                tile.current.style.transform = drag.current.hide ? 'translateX(' + (x - box.left) + 'px)' : '';
            }}
            onPointerUp={e => { if (e.isPrimary && drag.current?.hide) onHide(); }}
            onLostPointerCapture={e => {
                if (e.target !== tile.current) return;
                drag.current = null;
                tile.current.style.transform = '';
            }}
            onKeyDown={e => {
                if (e.target !== e.currentTarget) return;
                if (e.key === '+' || e.key === '=') return resize(40);
                if (e.key === '-') return resize(-40);
                const delta = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowDown: [0, 16], ArrowUp: [0, -16] }[e.key];
                if (!delta) return;
                e.preventDefault();
                const box = tile.current.getBoundingClientRect();
                move(box.left + delta[0], box.top + delta[1]);
            }}>
            <video ref={video} autoPlay muted playsInline disablePictureInPicture
                onLoadedData={event => setPlayingStream(event.currentTarget.srcObject)}
                onPlaying={event => setPlayingStream(event.currentTarget.srcObject)} onEmptied={() => setPlayingStream(null)} />
            {videoBlocked && <button className="absolute inset-0" onClick={playVideo}>Show video</button>}
            <div className="tile-actions" data-visible={showTools}>
                <button aria-label="Shrink video" onClick={() => resize(-40)}><FaMinus /></button>
                <button aria-label="Enlarge video" onClick={() => resize(40)}><FaPlus /></button>
                <button aria-label="Hide friend's video" onClick={onHide}><FaEyeSlash /></button>
            </div>
        </div>
    );
}

CallTile.propTypes = {
    ...participantProps,
    hidden: PropTypes.bool.isRequired,
    onHide: PropTypes.func.isRequired,
};
