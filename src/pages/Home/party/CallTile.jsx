import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { FaVolumeMute, FaVolumeUp } from 'react-icons/fa';

function usePlayback(stream, ref) {
    const [blocked, setBlocked] = useState(false);
    useEffect(() => {
        const element = ref.current;
        setBlocked(false);
        if (!element || !stream) return;
        element.srcObject = stream;
        element.play().catch(() => {
            if (element.srcObject === stream) setBlocked(true);
        });
        return () => { element.srcObject = null; };
    }, [ref, stream]);

    return [blocked, () => ref.current.play().then(() => setBlocked(false)).catch(() => setBlocked(true))];
}

export default function CallTile({ remote, name }) {
    const tile = useRef(null);
    const audio = useRef(null);
    const video = useRef(null);
    const drag = useRef(null);
    const [muted, setMuted] = useState(false);
    const [audioBlocked, playAudio] = usePlayback(remote.audio, audio);
    const [videoBlocked, playVideo] = usePlayback(remote.video, video);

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
        <div ref={tile} className="call-tile" tabIndex={0} role="group"
            aria-label={name + ' · Drag or use the arrow keys to move'}
            onPointerDown={e => {
                if (!e.isPrimary || e.button !== 0 || e.target.closest('button')) return;
                const box = tile.current.getBoundingClientRect();
                drag.current = { x: e.clientX - box.left, y: e.clientY - box.top };
                tile.current.setPointerCapture(e.pointerId);
            }}
            onPointerMove={e => {
                if (drag.current && e.isPrimary) move(e.clientX - drag.current.x, e.clientY - drag.current.y);
            }}
            onLostPointerCapture={() => { drag.current = null; }}
            onKeyDown={e => {
                const delta = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowDown: [0, 16], ArrowUp: [0, -16] }[e.key];
                if (!delta) return;
                e.preventDefault();
                const box = tile.current.getBoundingClientRect();
                move(box.left + delta[0], box.top + delta[1]);
            }}>
            <audio ref={audio} autoPlay muted={muted} />
            {remote.video && <video ref={video} autoPlay muted playsInline disablePictureInPicture />}
            {videoBlocked && <button onClick={playVideo}>Show video</button>}
            <div className="flex items-center justify-between gap-1 px-2 min-h-9">
                <span className="truncate">{name}</span>
                {remote.audio && <button aria-label={muted || audioBlocked ? 'Hear friend' : 'Mute friend'}
                    onClick={() => {
                        if (audioBlocked) { setMuted(false); playAudio(); }
                        else setMuted(value => !value);
                    }}>
                    {audioBlocked ? 'Listen' : muted ? <FaVolumeMute /> : <FaVolumeUp />}
                </button>}
            </div>
        </div>
    );
}

CallTile.propTypes = { name: PropTypes.string.isRequired, remote: PropTypes.object.isRequired };
