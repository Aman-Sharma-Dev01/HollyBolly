import { VIDEO_SOURCES } from '../videoSources';

const cine = VIDEO_SOURCES.find(item => item.name === 'CineSrc');
const vidLink = VIDEO_SOURCES.find(item => item.name === 'VidLink');

function playbackEvent(data) {
    if (!['play', 'pause', 'ended', 'seeked', 'timeupdate', 'error'].includes(data?.event)) return;
    return { type: 'cinesrc:' + data.event, currentTime: data.currentTime, duration: data.duration };
}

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
        name: 'VidLink',
        requiresUnsandboxed: vidLink.supportsSandbox === false,
        interactiveStart: true,
        // VidLink reports events but has no documented incoming commands.
        // Load it only while playing, with a fresh startAt for each room seek.
        restartOnControl: true,
        url: media => vidLink[media.type](media.id, media.season, media.episode),
        options: { autoplay: true, poster: false, title: false, nextbutton: false },
        event: data => data?.type === 'PLAYER_EVENT' ? playbackEvent(data.data) : undefined,
    },
    {
        name: 'VidSpark',
        interactiveStart: true,
        probeStatus: true,
        url: media => media.type === 'movie' ? 'https://vidspark.to/movie/' + media.id
            : 'https://vidspark.to/tv/' + [media.id, media.season, media.episode].join('/'),
        options: { theme: 'DC2626' },
        volume: true,
        command(action, value) {
            if (['play', 'pause'].includes(action)) return { action };
            if (action === 'seek') return { action, time: value };
            if (action === 'setVolume') return { action, volume: value };
            if (action === 'setMuted') return { action: value ? 'mute' : 'unmute' };
            if (action === 'setPlaybackRate') return { action: 'setSpeed', rate: value };
            if (action === 'getDuration') return { action: 'getStatus' };
        },
        event(data) {
            if (data?.source !== 'vidspark-player') return;
            if (data.event === 'playerstatus') {
                if (data.duration > 0) return { type: 'cinesrc:loadedmetadata', duration: data.duration,
                    currentTime: data.currentTime, paused: data.paused };
                return;
            }
            return playbackEvent(data);
        },
    },
];
