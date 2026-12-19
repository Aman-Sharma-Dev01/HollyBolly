import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { FaExpand, FaCompress } from 'react-icons/fa';

export default function PlayerFrame({ src, title, frameRef, protectedMode = true, children, playing, overlay, tools, reloadKey = 0 }) {
    const container = useRef(null);
    const [native, setNative] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const full = native || expanded;
    const [hidden, setHidden] = useState(false);
    const timeout = useRef();
    const holding = useRef(false);

    function wake() {
        setHidden(false);
        clearTimeout(timeout.current);
        if (playing && !holding.current) timeout.current = setTimeout(() => setHidden(true), 3000);
    }

    useEffect(() => {
        setHidden(false);
        if (playing) timeout.current = setTimeout(() => setHidden(true), 3000);
        return () => clearTimeout(timeout.current);
    }, [playing, full]);

    useEffect(() => {
        const changed = () => setNative(document.fullscreenElement === container.current);
        document.addEventListener('fullscreenchange', changed);
        return () => document.removeEventListener('fullscreenchange', changed);
    }, []);

    useEffect(() => {
        if (!expanded) return;
        const previous = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const escape = e => { if (e.key === 'Escape') setExpanded(false); };
        window.addEventListener('keydown', escape);
        return () => {
            document.body.style.overflow = previous;
            window.removeEventListener('keydown', escape);
        };
    }, [expanded]);

    async function toggle() {
        if (native) return document.exitFullscreen();
        if (expanded) return setExpanded(false);
        try {
            await container.current.requestFullscreen();
        } catch {
            setExpanded(true);
        }
    }

    return (
        <div ref={container}
            onPointerMove={children ? e => { if (e.pointerType === 'mouse' && !e.target.closest('.call-tile')) wake(); } : undefined}
            onFocus={children ? e => { if (e.target.matches(':focus-visible')) wake(); } : undefined}
            onKeyDown={children ? wake : undefined}
            className={`flex flex-col overflow-hidden bg-black text-white ${expanded ? 'fixed inset-0 z-[9999] h-[100dvh]' : 'relative w-full rounded-xl ring-1 ring-white/10'} ${children ? 'party-stage' : ''} ${full ? 'is-full' : ''}`}>
            <div className={full ? 'relative min-h-0 flex-1' : 'relative w-full aspect-video'}>
                <iframe
                    ref={frameRef}
                    key={src + protectedMode + reloadKey}
                    src={src}
                    title={title}
                    sandbox={protectedMode ? 'allow-scripts allow-same-origin allow-presentation' : undefined}
                    allow="fullscreen *; picture-in-picture *; autoplay *; encrypted-media *; screen-wake-lock *;"
                    allowFullScreen
                    referrerPolicy="origin"
                    tabIndex={children ? -1 : undefined}
                    className={`absolute inset-0 w-full h-full border-0 ${children ? 'pointer-events-none' : ''}`}
                />
                {children && <button type="button" className="party-surface" aria-label="Show player controls" onClick={wake} />}
            </div>
            <div className={children ? 'party-controls' : 'flex flex-wrap items-center gap-2 p-2 bg-[#10141e] text-xs'}
                data-hidden={hidden && playing}
                onPointerDown={e => {
                    holding.current = e.target.type === 'range';
                    wake();
                }}
                onPointerUp={() => { holding.current = false; wake(); }}
                onPointerCancel={() => { holding.current = false; wake(); }}
                onLostPointerCapture={() => { holding.current = false; wake(); }}>
                {children}
                <button type="button" onClick={toggle} aria-label={full ? 'Exit fullscreen' : 'Fullscreen'} className="ml-auto flex items-center gap-2 rounded-lg px-3 py-2 hover:bg-white/10">
                    {full ? <FaCompress /> : <FaExpand />} {!children && (full ? 'Exit fullscreen' : 'Fullscreen')}
                </button>
            </div>
            {tools && <div className="party-tools" data-hidden={hidden && playing} onClick={wake}
                onPointerDown={e => {
                    holding.current = e.target.type === 'range';
                    wake();
                }}
                onPointerUp={() => { holding.current = false; wake(); }}
                onPointerCancel={() => { holding.current = false; wake(); }}
                onLostPointerCapture={() => { holding.current = false; wake(); }}>{tools}</div>}
            {overlay}
        </div>
    );
}

PlayerFrame.propTypes = {
    src: PropTypes.string.isRequired,
    title: PropTypes.string.isRequired,
    frameRef: PropTypes.object,
    protectedMode: PropTypes.bool,
    children: PropTypes.node,
    playing: PropTypes.bool,
    overlay: PropTypes.node,
    tools: PropTypes.node,
    reloadKey: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
};
