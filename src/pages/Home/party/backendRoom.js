import { createPartyCall } from './usePartyCall';
import { createSocketCall } from './socketCall';

const endpoint = import.meta.env.VITE_PARTY_SERVER_URL?.trim() ||
    (import.meta.env.DEV ? 'ws://localhost:8787/party' : '');

export function openBackendRoom(request, onState, onError, onStatus, iceServers = []) {
    if (!endpoint) throw new Error('Backend mode needs VITE_PARTY_SERVER_URL. Normal mode is available.');
    const url = new URL(endpoint);
    if (url.protocol !== 'wss:' && !(url.protocol === 'ws:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
        throw new Error('Use a secure wss:// party server URL.');
    }
    const backups = iceServers.flatMap(server => {
        const urls = [server.urls].flat().filter(value => /^turns?:/i.test(value));
        return urls.length && server.username && server.credential ? [{ ...server, urls }] : [];
    });
    let socket, resume, relay, call, timer, lastUpdate, mediaRelay;
    let stopped = false;
    let retrySince = 0;

    function send(data) {
        if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
    }

    function sendFrame(frame, voice) {
        if (!mediaRelay || socket?.readyState !== WebSocket.OPEN) return;
        if (socket.bufferedAmount < (voice ? 48000 : 16000)) socket.send(frame);
    }

    function stop(reason) {
        if (stopped) return;
        stopped = true;
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', wake);
        window.removeEventListener('online', wake);
        window.removeEventListener('pageshow', wake);
        if (!reason) send({ type: 'leave' });
        socket?.close();
        call?.close();
        if (reason) onError(reason);
    }

    function updateCall(packet) {
        const friend = packet.people.length === 2 && packet.people.find(person => person.id !== resume.id);
        if (friend && friend.id === call?.id) {
            call.refresh(friend.away);
            return;
        }
        call?.close();
        call = null;
        if (!friend) return;
        const offerer = packet.people[0].id !== resume.id;
        try {
            call = relayCall(friend.id, offerer, () => relay, backups, send, mediaRelay ? sendFrame : null);
        } catch {
            onStatus('Voice and video are unavailable. Check WebRTC support and the server relay settings.');
        }
    }

    function reconnect() {
        if (stopped) return;
        if (!resume) return stop('Could not reach the party server. Check the server URL or use Normal mode.');
        retrySince ||= Date.now();
        if (Date.now() - retrySince > 300000) return stop('Connection lost. Join the party again.');
        onStatus('Reconnecting to the party server…');
        clearTimeout(timer);
        timer = setTimeout(connect, 2000);
    }

    function watch() {
        clearTimeout(timer);
        lastUpdate = Date.now();
        timer = setTimeout(() => {
            if (!document.hidden) connect();
        }, 25000);
    }

    function connect() {
        if (stopped) return;
        clearTimeout(timer);
        socket?.close();
        const ws = socket = new WebSocket(url);
        ws.binaryType = 'arraybuffer';
        mediaRelay = false;
        timer = setTimeout(() => ws.close(), 12000);
        ws.onopen = () => {
            if (socket !== ws || stopped) return;
            send(resume || request);
            request = null;
        };
        ws.onmessage = event => {
            if (socket !== ws || stopped) return;
            if (event.data instanceof ArrayBuffer) return call?.receiveFrame(event.data);
            const packet = JSON.parse(event.data);
            if (packet.type === 'failure') return stop(packet.reason);
            if (packet.type === 'welcome') {
                const { code, id, token } = packet;
                relay = packet.relay;
                mediaRelay = packet.mediaRelay === 1;
                resume = { type: 'resume', code, id, token };
                retrySince = 0;
                onStatus('');
                watch();
                call?.resumed();
            } else if (packet.type === 'party-call') {
                if (call && packet.from === call.id) call.receive(packet);
            } else if (packet.type === 'chat') onState(packet);
            else if (packet.type === 'sync') {
                watch();
                updateCall(packet);
                onState({ ...packet, backend: true });
            }
        };
        ws.onclose = () => { if (socket === ws) reconnect(); };
    }

    function wake() {
        if (stopped || document.hidden || !resume || socket.readyState === WebSocket.CONNECTING) return;
        if (socket.readyState !== WebSocket.OPEN || Date.now() - lastUpdate > 20000) connect();
        else {
            send({ type: 'refresh' });
            watch();
        }
    }

    connect();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    window.addEventListener('pageshow', wake);
    return {
        stop, hasRelay: true, get id() { return resume?.id; },
        dispatch: send, getCall: id => call?.id === id ? call : null,
    };
}

// Try all TURN routes concurrently. If no media arrives, keep the room and
// move just the call to the authenticated WebSocket on capable servers.
function relayCall(id, offerer, getRelay, backups, send, sendFrame) {
    const listeners = new Set();
    let link, pc, candidates, unsubscribe, failure, away, closed;
    let attempts = 0;
    let viaSocket = false;
    const mediaTimers = new Map();
    let allocated = false;
    const notify = () => listeners.forEach(listener => listener());
    const signal = packet => {
        if (sendFrame && ['request', 'offer'].includes(packet.action)) monitor();
        send({ ...packet, type: 'party-call', to: id });
    };

    function dispose() {
        clearTimeout(failure);
        failure = null;
        for (const timer of mediaTimers.values()) clearTimeout(timer);
        mediaTimers.clear();
        unsubscribe?.();
        link?.close();
        pc?.close();
    }

    function switchTransport() {
        if (closed || viaSocket || !sendFrame) return;
        const next = createSocketCall(signal, sendFrame);
        const tracks = link?.takeTracks() || [];
        viaSocket = true;
        dispose();
        pc = null;
        link = next;
        unsubscribe = link.subscribe(notify);
        link.resumed();
        for (const track of tracks) link.toggle(track.kind, track);
        notify();
    }

    // ICE can report connected even when a receiver has never got a packet.
    function checkReceiver(kind, enabled) {
        if (!sendFrame || !['audio', 'video'].includes(kind)) return;
        clearTimeout(mediaTimers.get(kind));
        mediaTimers.delete(kind);
        if (!enabled) return;
        const connection = pc;
        const timer = setTimeout(async () => {
            if (closed || away || pc !== connection) return;
            if (!link.getSnapshot().remote[kind]) return switchTransport();
            try {
                const stats = await connection.getStats();
                if (closed || away || connection !== pc || mediaTimers.get(kind) !== timer) return;
                const received = [...stats.values()].some(item => item.type === 'inbound-rtp' &&
                    (item.kind || item.mediaType) === kind &&
                    (kind === 'video' ? (item.framesDecoded ?? item.packetsReceived) : item.packetsReceived) > 0);
                if (!received) switchTransport();
            } catch { /* Older browsers may not expose receiver statistics. */ }
        }, 5500);
        mediaTimers.set(kind, timer);
    }

    function monitor(urgent = false) {
        if (closed || viaSocket || away || (failure && !urgent)) return;
        clearTimeout(failure);
        failure = setTimeout(() => {
            failure = null;
            if (closed || viaSocket || away) return;
            if (pc.connectionState === 'connected' && !link.getSnapshot().connecting) return;
            if (sendFrame) return switchTransport();
            if (attempts >= 1) {
                signal({ action: 'relay-failed' });
                relayFailed();
            } else requestReset();
        }, urgent ? 350 : sendFrame ? 5000 : 15000);
    }

    function relayFailed() {
        setup();
        attempts = 0;
        link.reportError('Could not connect through the call relays. Retry the mic or camera, or check the server’s TURN credentials and network access.');
    }

    // Only the original offerer starts recovery, even if both browsers noticed a drop.
    function requestReset() {
        if (offerer) reset(true);
        else {
            signal({ action: 'request-reset' });
            monitor();
        }
    }

    function setup() {
        dispose();
        allocated = false;
        const primary = getRelay();
        const servers = primary ? [primary] : [];
        servers.push(...backups);
        const create = iceServers => new RTCPeerConnection({
            iceServers, iceTransportPolicy: 'relay', bundlePolicy: 'max-bundle',
        });
        try {
            pc = create(servers);
        } catch (error) {
            if (!primary || !backups.length) throw error;
            pc = create(backups);
        }
        const connection = pc;
        candidates = [];
        link = createPartyCall({ peerConnection: pc, waitForMedia: true, get open() { return !closed; }, send: signal }, offerer, true);
        link.setActive(true);
        unsubscribe = link.subscribe(() => {
            if (link.getSnapshot().connecting) monitor();
            notify();
        });
        connection.onicecandidate = ({ candidate }) => {
            if (closed || pc !== connection) return;
            if (candidate?.candidate) {
                allocated = true;
                signal({ action: 'ice', candidate });
            } else if (!candidate && !allocated && !attempts) monitor(true);
        };
        connection.onsignalingstatechange = () => {
            if (pc === connection && !closed && pc.connectionState !== 'connected') monitor();
            if (pc === connection && pc.remoteDescription) {
                for (const candidate of candidates.splice(0)) pc.addIceCandidate(candidate).catch(() => {});
            }
        };
        connection.onconnectionstatechange = () => {
            if (pc !== connection || closed) return;
            if (pc.connectionState !== 'connected') return monitor(pc.connectionState === 'failed');
            attempts = 0;
            clearTimeout(failure);
            failure = null;
            if (link.getSnapshot().connecting) monitor();
        };
        notify();
    }

    function reset(inform) {
        if (attempts) return;
        attempts++;
        if (inform) signal({ action: 'reset' });
        // Keep the already authorised devices, but replace the failed ICE path.
        const tracks = link.takeTracks();
        try {
            setup();
            for (const track of tracks) link.toggle(track.kind, track);
        } catch {
            for (const track of tracks) track.stop();
            link.reportError('Could not open the backup call connection. Rejoin the party to retry.');
            notify();
            return;
        }
        monitor();
    }

    function resumed() {
        if (viaSocket) return link.resumed();
        if (sendFrame && (pc.connectionState !== 'new' || pc.signalingState !== 'stable') &&
            pc.connectionState !== 'connected') return monitor();
        if (attempts && pc.connectionState !== 'connected') {
            monitor();
            return;
        }
        if (['failed', 'disconnected', 'connecting'].includes(pc.connectionState) || pc.signalingState !== 'stable') {
            return requestReset();
        }
        for (const kind of ['audio', 'video']) {
            signal({ action: 'device', kind, enabled: link.getSnapshot().local[kind] === 'live' });
        }
    }

    try { setup(); }
    catch (error) {
        if (!sendFrame) throw error;
        switchTransport();
    }
    return {
        id, toggle: kind => link.toggle(kind), dismiss: () => link.dismiss(),
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        getSnapshot: () => link.getSnapshot(),
        close() { closed = true; dispose(); listeners.clear(); },
        receiveFrame(frame) { if (viaSocket) link.receiveFrame(frame); },
        resumed,
        refresh(isAway) {
            const returned = away && !isAway;
            away = isAway;
            if (returned) resumed();
        },
        receive(packet) {
            if (packet.action === 'socket-call' && sendFrame) switchTransport();
            if (viaSocket) return link.receive(packet);
            if (packet.action === 'device') checkReceiver(packet.kind, packet.enabled);
            if (packet.action === 'relay-failed') return relayFailed();
            if (packet.action === 'request-reset' && offerer) return reset(true);
            if (packet.action === 'reset' && !offerer) return reset(false);
            if (packet.action !== 'ice') return link.receive(packet);
            if (pc.remoteDescription) pc.addIceCandidate(packet.candidate).catch(() => {});
            else if (candidates.length < 64) candidates.push(packet.candidate);
        },
    };
}
