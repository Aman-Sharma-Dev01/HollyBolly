// Fallback for browsers that decode a file but expose only the default audio.
// Hide every other track, including video, so the companion audio element
// can't decode a second picture or report success with a video-only stream.
// File slices keep the original sample offsets without copying movie data.
export function audioOnly(file, { trackOffsets, padding, mime }, selected) {
    const parts = [];
    let start = 0;
    for (const offset of trackOffsets) {
        if (offset === selected.offset) {
            // Some alternate tracks are explicitly disabled in the file header.
            if (selected.enableAt != null) {
                parts.push(file.slice(start, selected.enableAt), new Uint8Array([selected.enabledByte]));
                start = selected.enableAt + 1;
            }
            continue;
        }
        parts.push(file.slice(start, offset), padding);
        start = offset + padding.length;
    }
    parts.push(file.slice(start));
    return new Blob(parts, { type: mime });
}

const utf8 = new TextDecoder();
const text = (view, start, end) => utf8.decode(new Uint8Array(view.buffer, start, end - start));
const read = async (file, start, size) => new DataView(await file.slice(start, start + size).arrayBuffer());

function box(view, start, end) {
    let size = view.getUint32(start);
    const type = text(view, start + 4, start + 8);
    const header = size === 1 ? 16 : 8;
    if (size === 1) size = Number(view.getBigUint64(start + 8));
    if (!size) size = end - start;
    if (size < header || start + size > end) throw new Error('Invalid box');
    return { type, start, body: start + header, end: start + size };
}

function boxes(view, parent) {
    const result = [];
    for (let pos = parent.body; pos + 8 <= parent.end; ) {
        const item = box(view, pos, parent.end);
        result.push(item);
        if (result.length > 4096) throw new Error('Too many boxes');
        pos = item.end;
    }
    return result;
}

async function mp4(file, signal) {
    const audio = [], subtitles = [], trackOffsets = [];
    for (let pos = 0, n = 0; pos + 8 <= file.size && n < 256; n++) {
        signal.throwIfAborted();
        const header = box(await read(file, pos, 16), 0, file.size - pos);
        if (header.type !== 'moov') {
            pos += header.end;
            continue;
        }
        if (header.end > 32 * 1024 * 1024) break;
        const view = await read(file, pos, header.end);
        const children = boxes(view, header);
        if (children.some(item => item.type === 'mvex')) break;
        const child = (parent, name) => boxes(view, parent).find(item => item.type === name);
        const movie = child(header, 'mvhd');
        const movieScale = movie && view.getUint32(movie.body + (view.getUint8(movie.body) ? 20 : 12));
        for (const track of children.filter(item => item.type === 'trak')) {
            trackOffsets.push(pos + track.start + 4);
            const media = child(track, 'mdia');
            const handler = child(media, 'hdlr').body;
            const kind = text(view, handler + 8, handler + 12);
            const mdhd = child(media, 'mdhd').body;
            const long = view.getUint8(mdhd) === 1;
            const scale = view.getUint32(mdhd + (long ? 20 : 12));
            const code = view.getUint16(mdhd + (long ? 32 : 20));
            const language = [10, 5, 0].map(shift => String.fromCharCode(96 + ((code >> shift) & 31))).join('');
            if (kind === 'soun') {
                const flags = child(track, 'tkhd').body + 3;
                audio.push({ language, offset: pos + track.start + 4,
                    enableAt: pos + flags, enabledByte: view.getUint8(flags) | 3 });
            } else if (['text', 'sbtl', 'subt'].includes(kind) && scale) {
                const table = child(child(media, 'minf'), 'stbl');
                const format = child(table, 'stsd').body + 12;
                const codec = text(view, format, format + 4);
                if (!['tx3g', 'wvtt'].includes(codec)) continue;
                const edits = child(track, 'edts');
                const list = edits && child(edits, 'elst');
                const delay = list && movieScale ? editDelay(view, list, scale, movieScale) : 0;
                const tables = Object.fromEntries(boxes(view, table).map(item => [item.type, item]));
                subtitles.push({ language, read: () => subtitleIndex(view, tables, file, scale, codec, delay) });
            }
        }
        break;
    }
    return { audio, subtitles, trackOffsets, padding: 'free', mime: 'audio/mp4' };
}

function editDelay(view, list, scale, movieScale) {
    let shift = 0;
    const long = view.getUint8(list.body) === 1;
    const step = long ? 20 : 12;
    for (let pos = list.body + 8; pos + step <= list.end; pos += step) {
        const start = long ? Number(view.getBigInt64(pos + 8)) : view.getInt32(pos + 4);
        if (start >= 0) return shift - start / scale;
        shift += (long ? Number(view.getBigUint64(pos)) : view.getUint32(pos)) / movieScale;
    }
    return shift;
}

// Index subtitle samples, then read only the active cue from the local file.
function subtitleIndex(view, tables, file, scale, codec, delay) {
    const { stts, stsc, stsz, stco, co64 } = tables;
    const offsets = stco || co64;
    const count = view.getUint32(stsz.body + 8);
    const fixed = view.getUint32(stsz.body + 4);
    const chunks = view.getUint32(offsets.body + 4);
    if (count > 100000 || chunks > 100000) throw new Error('Subtitle track too large');
    const cues = [];
    let clock = delay, run = stts.body + 8, left = 0, length = 0, index = 0;
    let map = stsc.body + 8;
    for (let chunk = 0; chunk < chunks && index < count; chunk++) {
        while (map + 24 <= stsc.end && view.getUint32(map + 12) <= chunk + 1) map += 12;
        const samples = view.getUint32(map + 4);
        let pos = stco ? view.getUint32(stco.body + 8 + chunk * 4) : Number(view.getBigUint64(co64.body + 8 + chunk * 8));
        for (let i = 0; i < samples && index < count; i++, index++) {
            if (!left) {
                if (run + 8 > stts.end) throw new Error('Missing cue times');
                left = view.getUint32(run);
                length = view.getUint32(run + 4) / scale;
                run += 8;
            }
            const size = fixed || view.getUint32(stsz.body + 12 + index * 4);
            if (size > 256 * 1024 || pos + size > file.size) throw new Error('Invalid cue');
            if (size > 2 && length > 0) {
                const offset = pos;
                cues.push({ start: clock, end: clock + length,
                    content: () => read(file, offset, size).then(data => decodeCue(data, codec)) });
            }
            pos += size;
            clock += length;
            left--;
        }
    }
    if (!cues.length || index !== count) throw new Error('Empty subtitle track');
    return cues;
}

function decodeCue(view, codec) {
    if (codec === 'tx3g') {
        const size = Math.min(view.getUint16(0), view.byteLength - 2);
        const bom = size >= 2 && view.getUint16(2);
        const decoder = bom === 0xfeff ? new TextDecoder('utf-16be') : bom === 0xfffe ? new TextDecoder('utf-16le') : utf8;
        return decoder.decode(new Uint8Array(view.buffer, 2, size));
    }
    return boxes(view, { body: 0, end: view.byteLength }).filter(item => item.type === 'vttc')
        .flatMap(item => boxes(view, item)).filter(item => item.type === 'payl')
        .map(item => text(view, item.body, item.end).replace(/<[^>]*>/g, '')).join('\n');
}

// EBML variable-length integers carry the element ID and payload size.
function vint(view, pos, id) {
    const first = view.getUint8(pos);
    const width = Math.clz32(first) - 23;
    if (width > (id ? 4 : 8)) throw new Error('Invalid EBML');
    let value = id ? first : first & (255 >> width);
    for (let i = 1; i < width; i++) value = value * 256 + view.getUint8(pos + i);
    return [value, pos + width];
}

function* elements(view, from, end) {
    for (let pos = from; pos < end;) {
        const [id, next] = vint(view, pos, true);
        const [size, body] = vint(view, next, false);
        yield { id, pos, body, end: Math.min(body + size, end) };
        pos = body + size;
    }
}

function uint(view, item) {
    if (item.end - item.body > 8) throw new Error('Invalid integer');
    let value = 0;
    for (let i = item.body; i < item.end; i++) value = value * 256 + view.getUint8(i);
    return value;
}

// Matroska stores text alongside video packets. Scan only when the viewer
// chooses a text track and keep a bounded read window for large videos.
async function readMatroskaText(file, from, track, signal, progress) {
    const cues = [];
    let scale = 0.001, clock = 0, bytes = 0, base = 0;
    let view;
    for (let pos = from; pos < file.size;) {
        if (!view || pos - base + 12 > view.byteLength) {
            signal.throwIfAborted();
            base = pos;
            view = await read(file, pos, 4 * 1024 * 1024);
            signal.throwIfAborted();
            progress(Math.floor(pos / file.size * 100));
        }
        const [id, next] = vint(view, pos - base, true);
        const [length, body] = vint(view, next, false);
        if (id === 0x1f43b675) {
            pos = base + body;
            continue;
        }
        // Skip video and audio SimpleBlocks without decoding them.
        if ([0x1549a966, 0xe7, 0xa0].includes(id) && length <= 256 * 1024) {
            if (body + length > view.byteLength) {
                if (pos === base) break;
                view = null;
                continue;
            }
            const end = body + length;
            if (id === 0xe7) clock = uint(view, { body, end });
            else if (id === 0x1549a966) {
                for (const item of elements(view, body, end)) {
                    if (item.id === 0x2ad7b1) scale = uint(view, item) / 1e9;
                }
            } else {
                let content, start, duration;
                for (const item of elements(view, body, end)) {
                    if (item.id === 0x9b) duration = uint(view, item) * scale;
                    if (item.id !== 0xa1) continue;
                    const [number, at] = vint(view, item.body, false);
                    if (number !== track.number || at + 3 > item.end) continue;
                    start = (clock + view.getInt16(at)) * scale;
                    content = text(view, at + 3, item.end);
                    if (track.codec !== 'S_TEXT/UTF8') {
                        content = content.split(',').slice(8).join(',').replace(/\{[^}]*\}/g, '').replace(/\\[nN]/g, '\n');
                    }
                    content = content.replace(/<[^>]*>/g, '').trim();
                }
                if (content && duration > 0) {
                    bytes += content.length;
                    if (bytes > 4 * 1024 * 1024 || cues.length >= 100000) throw new Error('Caption limit');
                    cues.push({ start, end: start + duration, content });
                }
            }
        }
        pos = base + body + length;
    }
    if (!cues.length) throw new Error('No text cues');
    return cues.sort((a, b) => a.start - b.start);
}

async function matroska(file) {
    const view = await read(file, 0, 2 * 1024 * 1024);
    const audio = [], subtitles = [], trackOffsets = [];
    for (const segment of elements(view, 0, view.byteLength)) {
        if (segment.id !== 0x18538067) continue;
        for (const tracks of elements(view, segment.body, segment.end)) {
            if (tracks.id !== 0x1654ae6b) continue;
            for (const entry of elements(view, tracks.body, tracks.end)) {
                if (entry.id !== 0xae) continue;
                trackOffsets.push(entry.pos);
                const track = { offset: entry.pos };
                for (const item of elements(view, entry.body, entry.end)) {
                    if (item.id === 0x83) track.audio = view.getUint8(item.body) === 2;
                    if (item.id === 0x88 && item.end === item.body + 1) {
                        track.enableAt = item.body;
                        track.enabledByte = 1;
                    }
                    if (item.id === 0xd7) track.number = uint(view, item);
                    if (item.id === 0x86) track.codec = text(view, item.body, item.end);
                    if (item.id === 0x6d80) track.encoded = true;
                    if (item.id === 0x536e) track.label = text(view, item.body, item.end);
                    if ([0x22b59c, 0x22b59d].includes(item.id)) track.language = text(view, item.body, item.end);
                }
                if (track.audio) audio.push(track);
                else if (!track.encoded && ['S_TEXT/UTF8', 'S_TEXT/ASS', 'S_TEXT/SSA'].includes(track.codec)) {
                    subtitles.push({ ...track, read: (signal, progress) =>
                        readMatroskaText(file, segment.body, track, signal, progress) });
                }
            }
            const mime = file.type === 'video/webm' ? 'audio/webm' : 'video/x-matroska';
            return { audio, subtitles, trackOffsets, padding: new Uint8Array([0xec]), mime };
        }
    }
}

export async function fileTracks(file, signal) {
    const header = await read(file, 0, 12);
    if (header.getUint32(0) === 0x1a45dfa3) return matroska(file);
    if (text(header, 4, 8) === 'ftyp') return mp4(file, signal);
}
