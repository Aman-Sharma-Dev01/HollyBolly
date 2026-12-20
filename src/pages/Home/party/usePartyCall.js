import { useSyncExternalStore } from 'react';

export const constraints = {
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 360 }, frameRate: { ideal: 15 } },
};
const kinds = ['audio', 'video'];
const idle = { local: {}, remote: {}, error: '' };
const empty = () => idle;
const noop = () => {};

// The room already has a working ICE/DTLS transport. Negotiate two bidirectional
// tracks on that transport once. Switching a device never opens another call.
export function createPartyCall(channel, offerer, compatible) {
    const pc = channel.peerConnection;
    const listeners = new Set();
    const devices = {};
    const remoteOn = {};
    const transceivers = {};
    const mediaEvents = channel.waitForMedia ? new AbortController() : null;
    let state = idle;
    let active = false;
    let closed = false;
    let ready = false;
    let negotiating = false;
    let setupTimer;

    function update(changes) {
        state = { ...state, ...changes };
        if (mediaEvents) {
            state.connecting = active && kinds.some(kind =>
                (remoteOn[kind] && !state.remote[kind]) ||
                (state.local[kind] === 'live' && pc.connectionState !== 'connected'));
        }
        listeners.forEach(listener => listener());
    }

    function send(action, data = {}) {
        if (!closed && channel.open) channel.send({ type: 'party-call', action, ...data });
    }

    function stopDevice(kind) {
        const device = devices[kind];
        if (!device) return;
        delete devices[kind];
        if (device.ended) device.track.removeEventListener('ended', device.ended);
        device.track?.stop();
        const sender = transceivers[kind]?.sender;
        if (sender) sender.replaceTrack(null).catch(noop);
        if (state.local[kind] === 'live') send('device', { kind, enabled: false });
        update({ local: { ...state.local, [kind]: null } });
    }

    function failed(message) {
        for (const kind of kinds) {
            if (state.local[kind] === 'pending') stopDevice(kind);
        }
        if (active) update({ error: message });
    }

    async function attach(kind) {
        const device = devices[kind];
        if (!active || !ready || !device?.track || device.attaching) return;
        device.attaching = true;
        try {
            await transceivers[kind].sender.replaceTrack(device.track);
            if (devices[kind] !== device) return;
            send('device', { kind, enabled: true });
            update({ local: { ...state.local, [kind]: 'live' } });
        } catch {
            if (devices[kind] !== device) return;
            stopDevice(kind);
            update({ error: 'Could not share this device. Try turning it on again.' });
        }
    }

    function showRemote(kind) {
        if (!active || !ready) return;
        // The receiver belongs to the room connection. Stopping its track here
        // would permanently silence the next microphone or camera toggle.
        const track = transceivers[kind].receiver.track;
        const available = remoteOn[kind] && (!mediaEvents ||
            (pc.connectionState === 'connected' && !track.muted && track.readyState === 'live'));
        const stream = available ? state.remote[kind] || new MediaStream([track]) : null;
        update({ remote: { ...state.remote, [kind]: stream } });
    }

    function connected() {
        if (closed) return;
        for (const kind of kinds) {
            const transceiver = pc.getTransceivers().find(t => t.receiver.track.kind === kind);
            if (transceiver?.currentDirection !== 'sendrecv') throw new Error('Missing media direction');
            transceivers[kind] = transceiver;
            if (mediaEvents) {
                for (const event of ['mute', 'unmute', 'ended']) {
                    transceiver.receiver.track.addEventListener(event, () => showRemote(kind), { signal: mediaEvents.signal });
                }
            }
        }
        if (mediaEvents) pc.addEventListener('connectionstatechange', () => kinds.forEach(showRemote),
            { signal: mediaEvents.signal });
        clearTimeout(setupTimer);
        ready = true;
        negotiating = false;
        for (const kind of kinds) {
            showRemote(kind);
            attach(kind);
        }
    }

    // Only the guest (the original offerer) ever creates an offer, including
    // when both people tap Mic at the same time. SDP goes over the room channel.
    async function negotiate(action, sdp) {
        if (closed || ready) return;
        try {
            if (action === 'request' && offerer && !negotiating) {
                negotiating = true;
                for (const kind of kinds) {
                    if (!pc.getTransceivers().some(t => t.receiver.track.kind === kind)) {
                        pc.addTransceiver(kind, { direction: 'sendrecv' });
                    }
                }
                const offer = await pc.createOffer();
                if (closed) return;
                await pc.setLocalDescription(offer);
                send('offer', { sdp: offer.sdp });
            } else if (action === 'offer' && !offerer && !negotiating) {
                negotiating = true;
                await pc.setRemoteDescription({ type: 'offer', sdp });
                if (closed) return;
                for (const transceiver of pc.getTransceivers()) transceiver.direction = 'sendrecv';
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                send('answer', { sdp: answer.sdp });
                connected();
            } else if (action === 'answer' && offerer && negotiating && pc.signalingState === 'have-local-offer') {
                await pc.setRemoteDescription({ type: 'answer', sdp });
                connected();
            }
        } catch {
            negotiating = false;
            failed('Could not set up voice and video. Both people should refresh and rejoin the party.');
        }
    }

    function receive(packet) {
        if (closed || !compatible) return;
        const { action, kind, enabled, sdp } = packet;
        if (action === 'device') {
            if (!active || !kinds.includes(kind) || typeof enabled !== 'boolean') return;
            remoteOn[kind] = enabled;
            showRemote(kind);
        } else if (action === 'request' && active) {
            negotiate(action);
        } else if (['offer', 'answer'].includes(action) && typeof sdp === 'string' && sdp.length <= 65536) {
            negotiate(action, sdp);
        }
    }

    async function toggle(kind, existingTrack) {
        if (!active || !kinds.includes(kind)) return;
        if (!compatible) {
            update({ error: 'Your friend is using a different call version. Both people should refresh the page and rejoin.' });
            return;
        }
        update({ error: '' });
        if (devices[kind]) return stopDevice(kind);
        if (!existingTrack && !navigator.mediaDevices?.getUserMedia) {
            update({ error: 'Camera and microphone access requires HTTPS and a supported browser.' });
            return;
        }
        const device = {};
        devices[kind] = device;
        update({ local: { ...state.local, [kind]: 'pending' } });
        const label = kind === 'audio' ? 'microphone' : 'camera';
        try {
            const track = existingTrack || (await navigator.mediaDevices.getUserMedia({ [kind]: constraints[kind] })).getTracks()[0];
            if (!active || devices[kind] !== device) {
                track.stop();
                return;
            }
            device.track = track;
            device.ended = () => {
                if (devices[kind] === device) stopDevice(kind);
            };
            track.addEventListener('ended', device.ended);
            if (ready) return attach(kind);
            clearTimeout(setupTimer);
            setupTimer = setTimeout(() => {
                if (!ready && Object.keys(devices).length) {
                    failed('Call setup timed out. Make sure both people have refreshed the app and joined the same version.');
                }
            }, 20000);
            if (offerer) negotiate('request');
            else send('request');
        } catch (error) {
            if (devices[kind] !== device) return;
            stopDevice(kind);
            update({ error: error.name === 'NotAllowedError'
                ? 'Allow ' + label + ' access in your browser settings and try again.'
                : 'Could not start your ' + label + '. Check that it is available.' });
        }
    }

    function setActive(value) {
        if (active === value) return;
        active = value;
        if (active) return;
        clearTimeout(setupTimer);
        for (const kind of kinds) {
            stopDevice(kind);
            remoteOn[kind] = false;
        }
        update(idle);
    }

    return {
        setActive, receive, toggle,
        takeTracks() {
            const tracks = [];
            for (const kind of kinds) {
                const device = devices[kind];
                if (device?.track?.readyState !== 'live') continue;
                device.track.removeEventListener('ended', device.ended);
                tracks.push(device.track);
                delete devices[kind];
            }
            return tracks;
        },
        reportError: message => update({ error: message }),
        close() {
            closed = true;
            mediaEvents?.abort();
            setActive(false);
            listeners.clear();
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        getSnapshot: () => state,
        dismiss: () => update({ error: '' }),
    };
}

export function usePartyCall(session, otherId) {
    const link = otherId ? session?.getCall(otherId) : null;
    const state = useSyncExternalStore(link?.subscribe ?? noopSubscribe, link?.getSnapshot ?? empty);
    return { ...state, toggle: link?.toggle ?? noop, dismiss: link?.dismiss ?? noop };
}

function noopSubscribe() {
    return noop;
}
