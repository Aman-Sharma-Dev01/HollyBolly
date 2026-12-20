import nacl from 'tweetnacl';
import microphoneUrl from './callMic.js?worker&url';
import { constraints } from './usePartyCall';

const kinds = ['audio', 'video'];
const nonceSize = nacl.box.nonceLength;

// This transport is only used if the two browsers cannot get media through
// TURN. Each pair gets fresh keys. Only the public keys go over signalling.
export function createSocketCall(signal, sendFrame) {
    const keys = nacl.box.keyPair();
    const listeners = new Set();
    const devices = {};
    const expected = {};
    const received = {};
    const stalled = new Set();
    let state = { local: {}, remote: {}, error: '', viaServer: true };
    let shared, context, worklet, output, canvas, closed, decoding;
    let nextAudio = 0;
    let lastHello = 0;

    function update(changes) {
        if (closed) return;
        state = { ...state, ...changes };
        state.connecting = !state.error && ((!shared && kinds.some(kind => state.local[kind] === 'live')) ||
            kinds.some(kind => expected[kind] && !state.remote[kind] && !stalled.has(kind) &&
                !(kind === 'audio' && state.enableAudio)));
        state.stalled = [...stalled].join(' and ');
        listeners.forEach(listener => listener());
    }

    function hello() {
        lastHello = Date.now();
        signal({ action: 'socket-call', key: Array.from(keys.publicKey),
            audio: !!devices.audio?.track, video: !!devices.video?.track });
    }

    function transmit(type, bytes) {
        if (closed || !shared || bytes.length > 47000) return;
        const message = new Uint8Array(1 + bytes.length);
        message[0] = type;
        message.set(bytes, 1);
        const nonce = nacl.randomBytes(nonceSize);
        const box = nacl.box.after(message, nonce, shared);
        const frame = new Uint8Array(nonceSize + box.length);
        frame.set(nonce);
        frame.set(box, nonceSize);
        sendFrame(frame, type === 0);
    }

    function audioContext() {
        if (context) return context;
        context = new AudioContext({ latencyHint: 'interactive' });
        const check = () => update({ enableAudio: context.state === 'running' ? null : () => context.resume().catch(check) });
        context.onstatechange = check;
        check();
        context.resume().catch(check);
        return context;
    }

    async function microphone(device) {
        const ctx = audioContext();
        worklet ??= ctx.audioWorklet.addModule(microphoneUrl);
        await worklet;
        if (closed || devices.audio !== device) return;
        const source = ctx.createMediaStreamSource(new MediaStream([device.track]));
        const node = new AudioWorkletNode(ctx, 'call-mic', { channelCount: 1, channelCountMode: 'explicit' });
        device.release = () => {
            node.port.onmessage = null;
            source.disconnect();
            node.disconnect();
        };
        node.port.onmessage = ({ data }) => transmit(0, new Uint8Array(data.buffer));
        // The processor returns silence on its output, never local mic playback.
        source.connect(node).connect(ctx.destination);
    }

    async function camera(device) {
        const preview = document.createElement('video');
        preview.muted = true;
        preview.playsInline = true;
        preview.srcObject = new MediaStream([device.track]);
        const image = document.createElement('canvas');
        const paint = image.getContext('2d');
        let timer;
        device.release = () => {
            clearTimeout(timer);
            preview.srcObject = null;
        };
        await preview.play();
        function capture() {
            if (closed || devices.video !== device) return;
            if (!shared || preview.readyState < 2 || !preview.videoWidth) {
                timer = setTimeout(capture, 100);
                return;
            }
            const scale = Math.max(240 / preview.videoWidth, 180 / preview.videoHeight);
            const width = preview.videoWidth * scale;
            const height = preview.videoHeight * scale;
            paint.drawImage(preview, (240 - width) / 2, (180 - height) / 2, width, height);
            image.toBlob(async blob => {
                const bytes = blob && new Uint8Array(await blob.arrayBuffer());
                if (closed || devices.video !== device) return;
                if (bytes) transmit(1, bytes);
                timer = setTimeout(capture, 66);
            }, 'image/jpeg', 0.45);
        }
        image.width = 240;
        image.height = 180;
        capture();
    }

    function stop(kind) {
        const device = devices[kind];
        if (!device) return;
        delete devices[kind];
        device.release?.();
        device.track?.stop();
        if (!closed) {
            signal({ action: 'socket-device', kind, enabled: false });
            update({ local: { ...state.local, [kind]: null } });
        }
    }

    async function toggle(kind, existing) {
        if (closed || !kinds.includes(kind)) return;
        if (devices[kind]) return stop(kind);
        const device = devices[kind] = {};
        update({ local: { ...state.local, [kind]: 'pending' }, error: '' });
        try {
            const track = existing || (await navigator.mediaDevices.getUserMedia({ [kind]: constraints[kind] })).getTracks()[0];
            if (devices[kind] !== device) return track.stop();
            device.track = track;
            track.onended = () => { if (devices[kind] === device) stop(kind); };
            if (kind === 'audio') await microphone(device);
            else await camera(device);
            if (devices[kind] !== device) return;
            if (!shared) hello();
            signal({ action: 'socket-device', kind, enabled: true });
            update({ local: { ...state.local, [kind]: 'live' } });
        } catch {
            if (devices[kind] !== device) return;
            stop(kind);
            update({ error: 'Could not share ' + kind + '. Check browser permissions and retry.' });
        }
    }

    function remote(kind, stream) {
        if (state.remote[kind] === stream) return;
        state.remote[kind]?.getTracks().forEach(track => track.stop());
        update({ remote: { ...state.remote, [kind]: stream } });
    }

    function expect(kind, enabled) {
        if (!kinds.includes(kind) || typeof enabled !== 'boolean') return;
        if (enabled && !expected[kind]) received[kind] = Date.now();
        expected[kind] = enabled;
        if (!enabled) {
            stalled.delete(kind);
            if (kind === 'audio') {
                output = null;
                nextAudio = 0;
            } else canvas = null;
            remote(kind, null);
        }
        update({});
    }

    function receive(packet) {
        if (packet.action === 'socket-device') return expect(packet.kind, packet.enabled);
        if (packet.action !== 'socket-call' || !Array.isArray(packet.key) || packet.key.length !== nacl.box.publicKeyLength ||
            !packet.key.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) return;
        const first = !shared;
        shared = nacl.box.before(Uint8Array.from(packet.key), keys.secretKey);
        for (const kind of kinds) expect(kind, packet[kind]);
        if (first) hello();
    }

    function playAudio(bytes) {
        if (bytes.length !== 1280) return;
        const ctx = audioContext();
        if (ctx.state !== 'running') return;
        output ??= ctx.createMediaStreamDestination();
        const samples = new Int16Array(bytes.slice().buffer);
        const buffer = ctx.createBuffer(1, samples.length, 16000);
        const channel = buffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
        // Absorb short bursts of network jitter without building a long delay.
        if (nextAudio < ctx.currentTime) nextAudio = ctx.currentTime + 0.08;
        if (nextAudio > ctx.currentTime + 0.24) return;
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(output);
        node.start(nextAudio);
        nextAudio += buffer.duration;
        remote('audio', output.stream);
    }

    async function receiveFrame(data) {
        if (!shared || closed || data.byteLength < 42 || data.byteLength > 48000) return;
        const frame = new Uint8Array(data);
        const payload = nacl.box.open.after(frame.subarray(nonceSize), frame.subarray(0, nonceSize), shared);
        if (!payload || payload[0] > 1) return;
        const kind = kinds[payload[0]];
        if (!expected[kind]) return;
        received[kind] = Date.now();
        if (stalled.delete(kind)) update({});
        if (kind === 'video' && decoding) return;
        try {
            if (kind === 'audio') return playAudio(payload.subarray(1));
            decoding = true;
            const image = await createImageBitmap(new Blob([payload.subarray(1)], { type: 'image/jpeg' }));
            if (!closed && expected.video) {
                if (!canvas) {
                    canvas = document.createElement('canvas');
                    canvas.width = 240;
                    canvas.height = 180;
                    remote('video', canvas.captureStream(15));
                }
                canvas.getContext('2d').drawImage(image, 0, 0, 240, 180);
            }
            image.close();
        } catch {
            if (!state.error) update({ error: 'This browser could not play the incoming ' + kind + ' stream.' });
        } finally {
            if (kind === 'video') decoding = false;
        }
    }

    const timer = setInterval(() => {
        if (!shared && Date.now() - lastHello > 7000 && !state.error) {
            update({ error: 'Your friend did not answer the backup call. Refresh both apps and rejoin.' });
        }
        for (const kind of kinds) {
            if (!expected[kind] || stalled.has(kind) || Date.now() - received[kind] < 8000) continue;
            stalled.add(kind);
            // Keep listening. A backgrounded phone can resume without a new device toggle.
            if (kind === 'video') {
                canvas = null;
                remote('video', null);
            }
            update({});
        }
    }, 1000);

    return {
        toggle, receive, receiveFrame, resumed: hello,
        getSnapshot: () => state,
        dismiss: () => update({ error: '' }),
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        close() {
            closed = true;
            clearInterval(timer);
            for (const kind of kinds) {
                stop(kind);
                remote(kind, null);
            }
            if (context) {
                context.onstatechange = null;
                context.close().catch(() => {});
            }
            listeners.clear();
        },
    };
}
