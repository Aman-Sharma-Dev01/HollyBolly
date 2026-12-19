const provider = 'https://opensubtitles-v3.strem.io';
const maxBytes = 4 * 1024 * 1024;

async function request(url, signal) {
    const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('Subtitle lookup failed');
    return response;
}

export async function findSubtitles({ type, id, season, episode }, signal) {
    const url = new URL(import.meta.env.VITE_BASE_URL + '/' + type + '/' + id + '/external_ids');
    url.searchParams.set('api_key', import.meta.env.VITE_TMDB_API);
    const { imdb_id: imdb } = await (await request(url, signal)).json();
    if (!/^tt\d+$/.test(imdb)) return [];

    const path = type === 'tv' ? 'series/' + imdb + ':' + season + ':' + episode : 'movie/' + imdb;
    const data = await (await request(provider + '/subtitles/' + path + '.json', signal)).json();
    const languages = typeof Intl.DisplayNames === 'function'
        ? new Intl.DisplayNames(['en'], { type: 'language' }) : null;
    const counts = new Map();
    const tracks = [];
    for (const track of data.subtitles || []) {
        if (typeof track?.url !== 'string' || !track.url.startsWith('https://')) continue;
        const code = typeof track.lang === 'string' && track.lang ? track.lang : 'und';
        const name = /^[a-z]{2,3}$/i.test(code) && languages ? languages.of(code) : code;
        const count = (counts.get(name) || 0) + 1;
        counts.set(name, count);
        tracks.push({ url: track.url, label: name + (count > 1 ? ' · ' + count : '') });
    }
    return tracks.sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
}

function seconds(timestamp) {
    return timestamp.replace(',', '.').split(':').reduce((sum, n) => sum * 60 + Number(n), 0);
}

export async function readSubtitles(source, signal) {
    const file = typeof source === 'string' ? await (await request(source, signal)).blob() : source;
    if (file.size > maxBytes) throw new Error('Subtitle file exceeds 4 MB');
    const text = await file.text();
    const cues = [];
    // SRT and WebVTT use the same block structure with different milliseconds separators.
    for (const block of text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)) {
        const lines = block.trim().split('\n');
        const index = lines[0].includes('-->') ? 0 : 1;
        const match = lines[index]?.match(/^((?:\d+:)?\d\d:\d\d[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d\d:\d\d[.,]\d{1,3})/);
        if (!match) continue;
        const start = seconds(match[1]);
        const end = seconds(match[2]);
        const content = lines.slice(index + 1).join('\n').replace(/<[^>]*>/g, '')
            .replace(/\{\\[^}]*\}/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
            .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
        if (content && end > start) cues.push({ start, end, content });
    }
    if (!cues.length) throw new Error('No timed captions found');
    return cues.sort((a, b) => a.start - b.start);
}

// Binary search also works after the host jumps to a different point in the video.
export function captionAt(cues, time) {
    let lo = 0;
    let hi = cues.length;
    while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (cues[mid].start <= time) lo = mid + 1;
        else hi = mid;
    }
    const cue = cues[lo - 1];
    return cue && time < cue.end ? cue.content : '';
}
