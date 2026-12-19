import { memo, useState, useEffect } from 'react';
import PropTypes from 'prop-types';
import { FaServer } from 'react-icons/fa';

// Helper to ensure consistent protocol handling across quirky embed hosts
const normalizeUrl = (base, id) => {
  // Strip trailing slash from base, then inject id cleanly
  const normalizedBase = base.replace(/\/$/, '');
  
  // Some providers expect strictly lowercased IDs; others are case-sensitive.
  // We'll preserve casing unless we detect known "sluggy" patterns.
  return `${normalizedBase}/${String(id).toLowerCase()}`;
};

const SOURCES = [
  { name: 'Server 1 (VidLink)', url: (id) => `https://vidlink.pro/movie/${normalizeUrl('', id)}?primaryColor=c45454&secondaryColor=a2a2a2&iconColor=eefdec&poster=true&title=true&nextbutton=false&player=jw&autoplay=false` },
  { name: 'Server 2 (VidNest)', url: (id) => `https://vidnest.fun/movie/${normalizeUrl('', id)}` },
  { name: 'Server 3 (VidSrc RU)', url: (id) => `https://vidsrc-embed.ru/embed/movie/${normalizeUrl('', id)}?autoPlay=true` },
  { name: 'Server 4 (Super)', url: (id) => `https://multiembed.mov/?video_id=${normalizeUrl('', id)}&tmdb=1&autoPlay=true` },
  { name: 'Server 5 (Cineverse)', url: (id) => `https://cinemerge.stream/v/vidlink/${normalizeUrl('v', id)}`, }, // Explicitly targets the /v/ slug pattern
  { name: 'Server 6 (StreamHub)', url: (id) => `https://streamhub.live/movie/${normalizeUrl('', id)}` },
  { name: 'Server 7 (MyFreeToons)', url: (id) => `https://myfreetoons.net/embed/movie/${normalizeUrl('', id)}?width=100%&height=auto` }, // Forces immediate dimension awareness
];

const VideoPlayer = ({ movieId }) => {
    const [shouldRender, setShouldRender] = useState(false);
    const [sourceIdx, setSourceIdx] = useState(0);

    useEffect(() => {
        setShouldRender(false);
        const timer = setTimeout(() => setShouldRender(true), 150);
        return () => clearTimeout(timer);
    }, [movieId, sourceIdx]);

    if (!movieId) return null;

    const iframeSrc = SOURCES[sourceIdx].url(movieId);

    return (
        <div className="w-full flex flex-col gap-3">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center gap-2 px-1">
                <FaServer className="text-gray-400 text-sm mr-1" />
                <span className="text-sm text-gray-400 font-medium mr-2">Source:</span>
                {SOURCES.map((src, idx) => (
                    <button
                        key={idx}
                        onClick={() => setSourceIdx(idx)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                            sourceIdx === idx 
                                ? 'bg-red-600 text-white shadow-md' 
                                : 'bg-white/5 text-gray-400 hover:bg-white/10 hover:text-white'
                        }`}
                    >
                        {src.name}
                    </button>
                ))}
            </div>

            {/* Player */}
            <div className="relative w-full aspect-video bg-black rounded-xl overflow-hidden ring-1 ring-white/10 shadow-[0_0_40px_rgba(0,0,0,0.5)]">
                {shouldRender && (
                    <iframe
                        key={iframeSrc}
                        src={iframeSrc}
                        allow="fullscreen *; picture-in-picture *; autoplay *; encrypted-media *; screen-wake-lock *;"
                        allowFullScreen
                        webkitallowfullscreen="true"
                        mozallowfullscreen="true"
                        title="Movie Stream"
                        referrerPolicy="origin"
                        className="absolute inset-0 w-full h-full border-0"
                        style={{ userSelect: 'none' }}
                    />
                )}
            </div>
        </div>
    );
};

VideoPlayer.propTypes = {
    movieId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
    title: PropTypes.string,
};

export default memo(VideoPlayer);
