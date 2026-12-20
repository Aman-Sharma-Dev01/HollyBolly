import { AudioBufferSink, BlobSource, Input, MATROSKA, WEBM } from 'mediabunny';

let dolbyDecoder, dtsDecoder;

// Keep the original container and its seek index intact. Each menu entry
// owns the exact demuxed track it describes, even with repeated languages.
export async function readAudio(file, signal) {
    signal.throwIfAborted();
    const input = new Input({ source: new BlobSource(file), formats: [WEBM, MATROSKA] });
    signal.addEventListener('abort', () => input.dispose(), { once: true });
    const tracks = await input.getAudioTracks();
    return Promise.all(tracks.map(async track => {
        const codec = await track.getCodec();
        const format = (codec || String(await track.getInternalCodecId() || 'unknown').replace(/^A_/, '')).toUpperCase();
        return {
            language: await track.getLanguageCode(),
            label: await track.getName(),
            format,
            play: (video, fail) => playTrack(video, track, format, fail),
        };
    }));
}

function playTrack(video, track, format, onFailure) {
    // Start the audio context synchronously within the track selection gesture.
    const context = new AudioContext();
    const gain = context.createGain();
    gain.connect(context.destination);
    const listeners = new AbortController();
    const nodes = new Set();
    let muted = video.muted;
    let active = false;
    let sink, run, watchdog;

    function volume() {
        gain.gain.value = muted ? 0 : video.volume;
    }

    function stop() {
        clearTimeout(watchdog);
        run?.abort();
        run = null;
        for (const node of nodes) node.stop();
        nodes.clear();
    }

    function dispose() {
        listeners.abort();
        stop();
        gain.disconnect();
        context.close().catch(() => {});
        video.muted = muted;
    }

    function fail(reason) {
        if (listeners.signal.aborted) return;
        dispose();
        onFailure(reason);
    }

    function watch() {
        clearTimeout(watchdog);
        watchdog = setTimeout(() => fail('Timed out reading the ' + format + ' soundtrack.'), 15000);
    }

    async function schedule(signal) {
        let nextAt = -Infinity;
        const buffers = sink.buffers(Math.max(0, video.currentTime - 0.1));
        try {
            for await (const { buffer, timestamp } of buffers) {
                // Bound decoded audio to a short window, even for multi-hour movies.
                while (!signal.aborted && (timestamp - video.currentTime) / video.playbackRate > 0.5) {
                    await new Promise(resolve => setTimeout(resolve, 80));
                }
                if (signal.aborted) return;
                const rate = video.playbackRate;
                const now = context.currentTime;
                const target = now + (timestamp - video.currentTime) / rate;
                // Join adjacent samples precisely despite MKV timestamp rounding.
                // Re-anchor larger gaps to the video, never seek the video itself.
                const at = Math.abs(target - nextAt) < 0.025 ? nextAt : target;
                const offset = Math.max(0, (now - at) * rate);
                if (offset >= buffer.duration) continue;
                const node = context.createBufferSource();
                node.buffer = buffer;
                node.playbackRate.value = rate;
                node.connect(gain);
                node.onended = () => nodes.delete(node);
                node.start(Math.max(now, at), offset);
                nodes.add(node);
                nextAt = at + buffer.duration / rate;
                if (!active) {
                    active = true;
                    video.muted = true;
                }
                watch();
            }
            if (!signal.aborted && video.duration - video.currentTime > 2) {
                fail('The ' + format + ' soundtrack ended early.');
            }
        } catch {
            if (!signal.aborted) fail('Could not decode this ' + format + ' soundtrack.');
        }
    }

    function follow() {
        if (!sink || run || video.paused || video.seeking || video.ended || video.readyState < 3) return;
        if (context.state !== 'running') {
            watch();
            context.resume().catch(() => fail('Allow audio playback in your browser.'));
            return;
        }
        run = new AbortController();
        watch();
        schedule(run.signal);
    }

    const options = { signal: listeners.signal };
    for (const name of ['pause', 'waiting', 'seeking', 'ended', 'emptied']) video.addEventListener(name, stop, options);
    for (const name of ['playing', 'seeked', 'canplay']) video.addEventListener(name, follow, options);
    video.addEventListener('volumechange', volume, options);
    context.addEventListener('statechange', () => {
        if (context.state === 'running') follow();
        else if (run) {
            stop();
            active = false;
            video.muted = muted;
            follow();
        }
    }, options);
    let rate = video.playbackRate;
    video.addEventListener('ratechange', () => {
        // Small party clock corrections are absorbed by the scheduling window.
        if (Math.abs(rate - video.playbackRate) < 0.1) return;
        rate = video.playbackRate;
        stop();
        follow();
    }, options);

    async function prepare() {
        try {
            await context.resume();
            if (format === 'AC3' || format === 'EAC3') {
                dolbyDecoder ??= import('@mediabunny/ac3').then(module => module.registerAc3Decoder());
                await dolbyDecoder;
            } else if (format === 'DTS') {
                dtsDecoder ??= import('@mediabunny/dts').then(module => module.registerDtsDecoder());
                await dtsDecoder;
            }
            if (listeners.signal.aborted) return;
            if (!await track.canDecode()) return fail('This browser cannot decode ' + format + ' audio.');
            if (listeners.signal.aborted) return;
            sink = new AudioBufferSink(track);
            clearTimeout(watchdog);
            follow();
        } catch {
            fail('Could not open this ' + format + ' soundtrack.');
        }
    }

    volume();
    watch();
    prepare();
    return {
        dispose,
        setMuted(value) {
            muted = value;
            if (!active) video.muted = muted;
            volume();
        },
    };
}
