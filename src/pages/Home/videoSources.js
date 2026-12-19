const pathSource = (name, base) => ({
    name,
    movie: (id) => `${base}/movie/${id}`,
    tv: (id, season, episode) => `${base}/tv/${id}/${season}/${episode}`,
});

const vidLinkOptions = 'primaryColor=c45454&secondaryColor=a2a2a2&iconColor=eefdec&poster=true&title=true&nextbutton=false&player=jw&autoplay=false';

export const DEFAULT_SOURCE = {
    ...pathSource('EmbedWave', 'https://embedwave.cc/embed'),
    // EmbedWave's own selector and badge overlap the Multi HD player on phones.
    mobile: pathSource('Multi HD (Nxsha)', 'https://nxsha.space/embed'),
};

export const VIDEO_SOURCES = [
    {
        name: 'VidLink',
        movie: (id) => `https://vidlink.pro/movie/${id}?${vidLinkOptions}`,
        tv: (id, season, episode) => `https://vidlink.pro/tv/${id}/${season}/${episode}?${vidLinkOptions}`,
    },
    pathSource('VidNest', 'https://vidnest.fun'),
    pathSource('VidCore', 'https://vidcore.org/embed'),
    {
        name: 'Stellar',
        movie: (id) => `https://stellar.rip/en/watch/embed/movie/${id}`,
        tv: (id, season, episode) => `https://stellar.rip/en/watch/embed/tv/${id}-${season}-${episode}`,
    },
    DEFAULT_SOURCE,
    {
        name: 'CineSrc',
        movie: (id) => `https://cinesrc.st/embed/movie/${id}`,
        tv: (id, season, episode) => `https://cinesrc.st/embed/tv/${id}?s=${season}&e=${episode}`,
    },
    pathSource('VidRock', 'https://vidrock.net'),
    {
        name: 'Mapple',
        movie: (id) => `https://mapple.fun/watch/movie/${id}`,
        tv: (id, season, episode) => `https://mapple.fun/watch/tv/${id}-${season}-${episode}`,
    },
    pathSource('YapGrid', 'https://yapgrid.com/embed'),
    pathSource('NHDAPI', 'https://nhdapi.st/embed'),
    pathSource('VidPhantom', 'https://vidphantom.com'),
    {
        name: 'PeeStream',
        movie: (id) => `https://peestream.in/embed/?tmdbId=${id}&type=movie`,
        tv: (id, season, episode) => `https://peestream.in/embed/?tmdbId=${id}&type=tv&season=${season}&episode=${episode}`,
    },
];
