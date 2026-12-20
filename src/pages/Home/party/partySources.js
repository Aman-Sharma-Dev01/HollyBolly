import { VIDEO_SOURCES } from '../videoSources';

const cine = VIDEO_SOURCES.find(item => item.name === 'CineSrc');
function path(media) {
    return media.type === 'movie' ? 'movie/' + media.id
        : ['tv', media.id, media.season, media.episode].join('/');
}

// Only providers with both transport commands and player events belong here.
// Normalize their events to the existing party player's CineSrc message format.
export const partySources = [
    {
        name: cine.name,
        url: media => cine[media.type](media.id, media.season, media.episode),
        options: { controls: false, autoplay: false, autonext: false, autoskip: false, continueprompt: false, t: 0 },
        command: (command, ...args) => ({ type: 'cinesrc:command', command, args }),
        event: data => data,
        volume: true,
    },
    {
        name: 'VidBolt',
        url: media => 'https://vidbolt.xyz/' + path(media),
        options: { autoPlay: false },
        command(command, value) {
            if (['play', 'pause'].includes(command)) return { type: command };
            if (command === 'seek') return { type: 'seek', time: value };
            if (command === 'setVolume') return { type: 'volume', volume: value };
        },
        event(data) {
            if (typeof data?.type !== 'string') return;
            const type = data.type === 'durationchange' ? 'loadedmetadata' : data.type;
            return { type: 'cinesrc:' + type, currentTime: data.time, duration: data.duration };
        },
        volume: true,
    },
    {
        name: 'MovieTVAPI',
        url: media => 'https://movietvapi.stream/embed/' + path(media),
        options: { autoplay: false, autoNext: false, episodeList: false },
        command(action, value) {
            if (['play', 'pause'].includes(action)) return { action };
            if (action === 'seek') return { action, time: value };
        },
        event(data) {
            if (data?.source !== 'fmov' || typeof data.event !== 'string') return;
            return { type: 'cinesrc:' + data.event, currentTime: data.data?.currentTime, duration: data.data?.duration };
        },
    },
];
