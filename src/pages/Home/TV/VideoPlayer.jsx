import { memo, useState, useEffect } from 'react';
import PropTypes from 'prop-types';
import { FaServer } from 'react-icons/fa';
import { DEFAULT_SOURCE, VIDEO_SOURCES } from '../videoSources';

const VideoPlayer = ({ tvId, season = 1, episode = 1 }) => {
    const [shouldRender, setShouldRender] = useState(false);
    const [source, setSource] = useState(DEFAULT_SOURCE);

    useEffect(() => {
        setShouldRender(false);
        const timer = setTimeout(() => setShouldRender(true), 150);
        return () => clearTimeout(timer);
    }, [tvId, season, episode, source]);

    if (!tvId) return null;

    const iframeSrc = source.tv(tvId, season, episode);
    
    return (
        <div className="w-full flex flex-col gap-3">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center gap-2 px-1">
                <FaServer className="text-gray-400 text-sm mr-1" />
                <span className="text-sm text-gray-400 font-medium mr-2">Source:</span>
                {VIDEO_SOURCES.map((src, idx) => (
                    <button
                        key={src.name}
                        aria-pressed={source === src}
                        onClick={() => setSource(src)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                            source === src
                                ? 'bg-red-600 text-white shadow-md' 
                                : 'bg-white/5 text-gray-400 hover:bg-white/10 hover:text-white'
                        }`}
                    >
                        Server {idx + 1} ({src.name})
                    </button>
                ))}
            </div>

            {/* Player */}
            <div className="relative w-full aspect-video bg-black rounded-xl overflow-hidden ring-1 ring-white/10 shadow-[0_0_40px_rgba(0,0,0,0.5)]">
                {shouldRender && (
                    <iframe
                        key={iframeSrc}
                        src={iframeSrc}
                        title={`TV Show: ${tvId} - S${season}E${episode}`}
                        className="absolute inset-0 w-full h-full border-0"
                        allow="fullscreen *; picture-in-picture *; autoplay *; encrypted-media *; screen-wake-lock *;"
                        allowFullScreen
                        webkitallowfullscreen="true"
                        mozallowfullscreen="true"
                        referrerPolicy="origin"
                    />
                )}
            </div>
        </div>
    );
}

VideoPlayer.propTypes = {
    tvId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
    season: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    episode: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
};

export default memo(VideoPlayer);
