export function format(seconds) {
    const whole = Math.max(0, Math.floor(seconds));
    const pad = n => String(n).padStart(2, '0');
    const hours = Math.floor(whole / 3600);
    return (hours ? hours + ':' : '') + pad(Math.floor(whole / 60) % 60) + ':' + pad(whole % 60);
}

// Optional full-file comparison. Hash fixed-size chunks so even a large movie
// never needs to be loaded into memory at once. Only the final digest is shared.
export async function fingerprint(file, signal, progress) {
    const size = 4 * 1024 * 1024;
    const hashes = new Uint8Array(Math.ceil(file.size / size) * 32);
    for (let start = 0; start < file.size; start += size) {
        signal.throwIfAborted();
        const chunk = await file.slice(start, start + size).arrayBuffer();
        const hash = await crypto.subtle.digest('SHA-256', chunk);
        signal.throwIfAborted();
        hashes.set(new Uint8Array(hash), start / size * 32);
        progress(Math.floor(Math.min(1, (start + size) / file.size) * 100));
    }
    const hash = await crypto.subtle.digest('SHA-256', hashes);
    return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

// Keep a small, device-only history. Never include this key in room messages.
const historyKey = 'hollybolly.loadmovie.progress';
function fileKey(file) {
    return JSON.stringify([file.name, file.size, file.lastModified]);
}
function history() {
    try {
        const list = JSON.parse(localStorage.getItem(historyKey));
        if (Array.isArray(list)) return list.filter(item => item && Number.isFinite(item.time));
    } catch { /* Private browsing may disable storage. */ }
    return [];
}

export function loadProgress(file) {
    return history().find(item => item.key === fileKey(file))?.time || 0;
}

export function saveProgress(file, time, duration) {
    if (!Number.isFinite(time) || !duration) return;
    const key = fileKey(file);
    const list = history().filter(item => item.key !== key);
    if (time >= 3 && time < duration - 1) list.unshift({ key, time });
    try { localStorage.setItem(historyKey, JSON.stringify(list.slice(0, 25))); }
    catch { /* Playback still works without storage. */ }
}
