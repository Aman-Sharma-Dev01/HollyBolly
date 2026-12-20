// Only the video follows the room clock. This local track follows the actual
// video, including buffering, offsets and small playback rate adjustments.
export function alternateAudio(video, blob, onFailure) {
    const audio = new Audio();
    const url = URL.createObjectURL(blob);
    const listeners = new AbortController();
    let muted = video.muted;
    let active = false;
    let timeout;
    let lastSeek = -Infinity;
    let previousTime = 0;

    function output(alternate) {
        active = alternate;
        if (alternate) video.muted = true;
        audio.muted = muted || !alternate;
        if (!alternate) video.muted = muted;
    }

    function dispose() {
        listeners.abort();
        clearTimeout(timeout);
        output(false);
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        URL.revokeObjectURL(url);
    }

    function fail() {
        if (listeners.signal.aborted) return;
        dispose();
        onFailure();
    }

    function watch() {
        clearTimeout(timeout);
        timeout = setTimeout(fail, active ? 3000 : 8000);
    }

    function hold() {
        clearTimeout(timeout);
        audio.pause();
        // Keep the chosen language across pauses and seeks. Otherwise a
        // fragment of the original dialogue plays on every resume.
    }

    function running() {
        return !video.paused && !video.ended && !video.seeking && video.readyState >= 3;
    }

    function align(force = false) {
        if (!audio.readyState || audio.seeking) return;
        const drift = video.currentTime - audio.currentTime;
        const distance = Math.abs(drift);
        const correction = !force && distance > 0.045 && distance <= 0.35 ? Math.sign(drift) * 0.04 : 0;
        const rate = video.playbackRate + correction;
        if (Math.abs(audio.playbackRate - rate) > 0.001) audio.playbackRate = rate;
        // Don't chase a slow seek with another seek on every timeupdate.
        if (distance > (force ? 0.06 : 0.35)) {
            if (!force) output(false);
            if (force || performance.now() - lastSeek > 1500) {
                lastSeek = performance.now();
                previousTime = video.currentTime;
                audio.currentTime = video.currentTime;
            }
        }
    }

    function progress() {
        if (!running() || audio.paused || audio.seeking || audio.readyState < 3) return;
        align();
        if (audio.seeking) return;
        // Metadata alone does not prove the browser can play this track.
        if (audio.currentTime > previousTime && Math.abs(video.currentTime - audio.currentTime) < (active ? 0.35 : 0.15)) {
            if (!active) output(true);
            watch();
        }
        previousTime = audio.currentTime;
    }

    function play() {
        watch();
        audio.play().catch(error => {
            if (error.name !== 'AbortError') fail();
        });
    }

    function follow() {
        if (!running()) return hold();
        align(true);
        if (audio.paused) play();
    }

    function volume() {
        audio.volume = video.volume;
    }

    const options = { signal: listeners.signal };
    for (const name of ['pause', 'waiting', 'seeking', 'ended', 'emptied']) video.addEventListener(name, hold, options);
    for (const name of ['playing', 'seeked']) video.addEventListener(name, follow, options);
    video.addEventListener('ratechange', () => align(), options);
    video.addEventListener('volumechange', volume, options);
    audio.addEventListener('loadedmetadata', () => align(true), options);
    audio.addEventListener('playing', () => { if (!running()) hold(); }, options);
    audio.addEventListener('timeupdate', progress, options);
    audio.addEventListener('pause', () => { if (audio.paused && running()) output(false); }, options);
    audio.addEventListener('error', fail, options);

    // Start from the track selection gesture, even if the room is paused.
    // Keep the original audible until the new track advances in sync.
    audio.muted = true;
    volume();
    audio.src = url;
    play();
    return {
        dispose,
        setMuted(value) {
            muted = value;
            output(active);
        },
    };
}
