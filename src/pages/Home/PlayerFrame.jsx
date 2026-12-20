import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { FaExpand, FaCompress } from 'react-icons/fa';

export default function PlayerFrame({ src, surface, title, frameRef, protectedMode = true, children, playing, overlay, tools, reloadKey = 0, mobileHeader, interactive = false }) {
    const container = useRef(null);
    const [native, setNative] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const full = native || expanded;
    const mobileFull = Boolean(mobileHeader && full);
    const autoHide = playing || mobileFull;
    const cover = children && !interactive;
    const [hidden, setHidden] = useState(false);
    const timeout = useRef();
    const holding = useRef(false);

    function wake() {
        setHidden(false);
        clearTimeout(timeout.current);
        if (autoHide && !holding.current) timeout.current = setTimeout(() => setHidden(true), 3000);
    }

    useEffect(() => {
        setHidden(false);
        if (autoHide) timeout.current = setTimeout(() => setHidden(true), 3000);
        return () => clearTimeout(timeout.current);
    }, [autoHide, full]);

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

    return (<>
        {mobileHeader && !full && (
            <div className="flex items-center gap-2 min-w-0">
                {mobileHeader}
                <button type="button" onClick={toggle} aria-label="Fullscreen"
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-gray-900 text-white active:bg-gray-700">
                    <FaExpand />
                </button>
            </div>
        )}
        <div ref={container}
            data-interactive={interactive || undefined}
            onPointerMove={children ? e => { if (e.pointerType === 'mouse' && !e.target.closest('.call-tile')) wake(); } : undefined}
            onFocus={children ? e => { if (e.target.matches(':focus-visible')) wake(); } : undefined}
            onKeyDown={children ? wake : undefined}
            className={`flex flex-col overflow-hidden bg-black text-white ${expanded ? 'fixed inset-0 z-[9999] h-[100dvh]' : 'relative w-full rounded-xl ring-1 ring-white/10'} ${children ? 'party-stage' : ''} ${full ? 'is-full' : ''}`}>
            <div className={full ? 'relative min-h-0 flex-1' : 'relative w-full aspect-video'}>
                {surface ?? <iframe
                    ref={frameRef}
                    key={src + protectedMode + reloadKey}
                    src={src}
                    title={title}
                    sandbox={protectedMode ? 'allow-scripts allow-same-origin allow-presentation' : undefined}
                    allow="fullscreen *; picture-in-picture *; autoplay *; encrypted-media *; screen-wake-lock *;"
                    allowFullScreen
                    referrerPolicy="origin"
                    tabIndex={cover ? -1 : undefined}
                    className={`absolute inset-0 w-full h-full border-0 ${cover ? 'pointer-events-none' : ''}`}
                />}
                {cover && <button type="button" className="party-surface" aria-label="Show player controls" onClick={wake} />}
            </div>
            {/* Cross-origin iframe taps cannot bubble here. Leave only the top-center
                button area available to reveal the exit control, never cover the video. */}
            {mobileFull && (
                <button type="button" onClick={hidden ? wake : toggle}
                    onFocus={e => { if (e.target.matches(':focus-visible')) wake(); }}
                    aria-label={hidden ? 'Show fullscreen controls' : 'Exit fullscreen'}
                    style={{ top: 'max(8px, env(safe-area-inset-top))' }}
                    className={`absolute left-1/2 -translate-x-1/2 flex items-center justify-center gap-2 h-11 rounded-full bg-black/75 text-white text-xs transition-opacity motion-reduce:transition-none ${hidden ? 'w-16 opacity-0' : 'px-4 opacity-100'}`}>
                    <FaCompress /> {!hidden && 'Exit fullscreen'}
                </button>
            )}
            {!mobileHeader && <div className={children ? 'party-controls' : 'flex flex-wrap items-center gap-2 p-2 bg-[#10141e] text-xs'}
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
            </div>}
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
    </>);
}

PlayerFrame.propTypes = {
    src: PropTypes.string,
    surface: PropTypes.node,
    interactive: PropTypes.bool,
    title: PropTypes.string.isRequired,
    frameRef: PropTypes.object,
    protectedMode: PropTypes.bool,
    children: PropTypes.node,
    playing: PropTypes.bool,
    overlay: PropTypes.node,
    tools: PropTypes.node,
    mobileHeader: PropTypes.node,
    reloadKey: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
};
