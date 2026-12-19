import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { FaUsers } from 'react-icons/fa';
import { DEFAULT_SOURCE, VIDEO_SOURCES } from './videoSources';
import PlayerFrame from './PlayerFrame';

// Keep the compact controls when a phone rotates to landscape.
const phoneLayout = '(max-width: 639px), (pointer: coarse) and (max-height: 639px)';

export default function StreamPlayer({ media }) {
    const [source, setSource] = useState(DEFAULT_SOURCE);
    const [unprotectedSrc, setUnprotectedSrc] = useState(null);
    const [compact, setCompact] = useState(() => window.matchMedia(phoneLayout).matches);
    const { id, type, season, episode, title } = media;
    const src = source[type](id, season, episode);
    const protectedMode = unprotectedSrc !== src;
    const needsPermission = protectedMode && source.supportsSandbox === false;

    useEffect(() => {
        const query = window.matchMedia(phoneLayout);
        const update = () => setCompact(query.matches);
        query.addEventListener('change', update);
        return () => query.removeEventListener('change', update);
    }, []);

    function selectSource(next) {
        if (next === source) return;
        setUnprotectedSrc(null);
        setSource(next);
    }

    const mobileHeader = compact && (
        <label className="flex min-w-0 flex-1 items-center gap-2 text-sm text-gray-300">
            Server
            <select className="min-w-0 flex-1 rounded-lg bg-gray-900 text-white text-base h-11 px-2"
                value={source.name} onChange={e => selectSource(VIDEO_SOURCES.find(item => item.name === e.target.value))}>
                {VIDEO_SOURCES.map((src, idx) => (
                    <option key={src.name} value={src.name}>{idx + 1} · {src.name}</option>
                ))}
            </select>
        </label>
    );

    return (
        <div className="w-full flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3 px-1">
                <Link to="/party" state={{ media }} className="inline-flex items-center gap-2 rounded-lg bg-red-600 hover:bg-red-500 px-4 py-2 text-sm text-white font-semibold">
                    <FaUsers /> Watch party
                </Link>
                {!needsPermission && <>
                    <label className="flex items-center gap-2 text-xs text-gray-300">
                        <input type="checkbox" className="accent-red-600" checked={protectedMode}
                            onChange={e => setUnprotectedSrc(e.target.checked ? null : src)} />
                        Block pop-ups
                    </label>
                    {protectedMode ? (
                        <span className="text-xs text-gray-400">
                            Seeing “Please Disable Sandbox”?{' '}
                            <button type="button" className="font-semibold text-white underline underline-offset-2"
                                onClick={() => setUnprotectedSrc(src)}>
                                Retry {source.name} with pop-ups allowed
                            </button>
                        </span>
                    ) : (
                        <span role="status" className="text-xs text-amber-300">
                            {source.name} can open new tabs or redirect you. Turn “Block pop-ups” back on or switch servers to restore protection.
                        </span>
                    )}
                </>}
            </div>
            {!compact && <div className="flex flex-wrap items-center gap-2 px-1">
                {VIDEO_SOURCES.map((src, idx) => (
                    <button type="button" key={src.name} aria-pressed={source === src}
                        onClick={() => selectSource(src)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${source === src
                            ? 'bg-red-600 text-white shadow-md'
                            : 'bg-white/5 text-gray-400 hover:bg-white/10 hover:text-white'}`}>
                        Server {idx + 1} ({src.name})
                    </button>
                ))}
            </div>}
            {needsPermission ? <>
                {mobileHeader}
                <div className="flex flex-col items-center justify-center gap-3 rounded-xl bg-black/60 px-4 py-8 text-center sm:aspect-video">
                    <h3 className="text-base font-semibold text-white">Play {source.name} without pop-up protection?</h3>
                    <p className="max-w-md text-sm text-gray-300">
                        {source.name} blocks protected playback. Without protection, it can open new tabs or redirect you.
                    </p>
                    <div className="mt-1 flex flex-wrap justify-center gap-2 text-sm font-semibold text-white">
                        <button type="button" className="min-h-11 rounded-lg bg-red-600 px-4 py-2 hover:bg-red-500"
                            onClick={() => selectSource(DEFAULT_SOURCE)}>
                            Use {DEFAULT_SOURCE.name} with protection
                        </button>
                        <button type="button" className="min-h-11 rounded-lg bg-white/10 px-4 py-2 hover:bg-white/20"
                            onClick={() => setUnprotectedSrc(src)}>
                            Allow {source.name} this time
                        </button>
                    </div>
                </div>
            </> : (
                <PlayerFrame mobileHeader={mobileHeader} src={src}
                    title={title || 'Video stream'} protectedMode={protectedMode} />
            )}
        </div>
    );
}

StreamPlayer.propTypes = { media: PropTypes.object.isRequired };
