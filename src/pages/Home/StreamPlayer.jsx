import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { FaUsers } from 'react-icons/fa';
import { DEFAULT_SOURCE, VIDEO_SOURCES } from './videoSources';
import PlayerFrame from './PlayerFrame';

// Keep the same embed when a phone rotates to landscape.
const phoneLayout = '(max-width: 639px), (pointer: coarse) and (max-height: 639px)';

export default function StreamPlayer({ media }) {
    const [source, setSource] = useState(DEFAULT_SOURCE);
    const [protectedMode, setProtectedMode] = useState(true);
    const [compact, setCompact] = useState(() => window.matchMedia(phoneLayout).matches);
    const { id, type, season, episode, title } = media;
    const provider = compact && source.mobile ? source.mobile : source;

    useEffect(() => {
        const query = window.matchMedia(phoneLayout);
        const update = () => setCompact(query.matches);
        query.addEventListener('change', update);
        return () => query.removeEventListener('change', update);
    }, []);

    function selectSource(next) {
        setSource(next);
        setProtectedMode(true);
    }

    const mobileHeader = compact && (
        <label className="flex min-w-0 flex-1 items-center gap-2 text-sm text-gray-300">
            Server
            <select className="min-w-0 flex-1 rounded-lg bg-gray-900 text-white text-base h-11 px-2"
                value={source.name} onChange={e => selectSource(VIDEO_SOURCES.find(item => item.name === e.target.value))}>
                {VIDEO_SOURCES.map((src, idx) => (
                    <option key={src.name} value={src.name}>{idx + 1} · {src.mobile?.name ?? src.name}</option>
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
                <label className="flex items-center gap-2 text-xs text-gray-300">
                    <input type="checkbox" className="accent-red-600" checked={protectedMode}
                        onChange={e => setProtectedMode(e.target.checked)} />
                    Block pop-ups
                </label>
                <span className="text-xs text-gray-400">
                    {protectedMode ? 'If a player refuses to load, try another server.' : 'This player can open new tabs and redirect you.'}
                </span>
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
            <PlayerFrame mobileHeader={mobileHeader} src={provider[type](id, season, episode)}
                title={title || 'Video stream'} protectedMode={protectedMode} />
        </div>
    );
}

StreamPlayer.propTypes = { media: PropTypes.object.isRequired };
