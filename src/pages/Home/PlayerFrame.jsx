import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { FaExpand, FaCompress } from 'react-icons/fa';

export default function PlayerFrame({ src, title, frameRef, protectedMode = true, children }) {
    const container = useRef(null);
    const [native, setNative] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const full = native || expanded;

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
        <div ref={container} className={`flex flex-col overflow-hidden bg-black text-white ${expanded ? 'fixed inset-0 z-[9999] h-[100dvh]' : 'w-full rounded-xl ring-1 ring-white/10'}`}>
            <div className={full ? 'relative min-h-0 flex-1' : 'relative w-full aspect-video'}>
                <iframe
                    ref={frameRef}
                    key={src + protectedMode}
                    src={src}
                    title={title}
                    sandbox={protectedMode ? 'allow-scripts allow-same-origin allow-presentation' : undefined}
                    allow="fullscreen *; picture-in-picture *; autoplay *; encrypted-media *; screen-wake-lock *;"
                    allowFullScreen
                    referrerPolicy="origin"
                    tabIndex={children ? -1 : undefined}
                    className={`absolute inset-0 w-full h-full border-0 ${children ? 'pointer-events-none' : ''}`}
                />
            </div>
            <div className="flex flex-wrap items-center gap-2 p-2 bg-[#10141e] text-xs">
                {children}
                <button type="button" onClick={toggle} className="ml-auto flex items-center gap-2 rounded-lg px-3 py-2 hover:bg-white/10">
                    {full ? <FaCompress /> : <FaExpand />} {full ? 'Exit fullscreen' : 'Fullscreen'}
                </button>
            </div>
        </div>
    );
}

PlayerFrame.propTypes = {
    src: PropTypes.string.isRequired,
    title: PropTypes.string.isRequired,
    frameRef: PropTypes.object,
    protectedMode: PropTypes.bool,
    children: PropTypes.node,
};
