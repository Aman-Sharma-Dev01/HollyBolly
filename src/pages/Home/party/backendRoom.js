import { createPartyCall } from './usePartyCall';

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
    let socket, resume, relay, call, timer, lastUpdate;
    let stopped = false;
    let retrySince = 0;

    function send(data) {
        if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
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
            call = relayCall(friend.id, offerer, () => relay, backups, send);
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
        timer = setTimeout(() => ws.close(), 12000);
        ws.onopen = () => {
            if (socket !== ws || stopped) return;
            send(resume || request);
            request = null;
        };
        ws.onmessage = event => {
            if (socket !== ws || stopped) return;
            const packet = JSON.parse(event.data);
            if (packet.type === 'failure') return stop(packet.reason);
            if (packet.type === 'welcome') {
                const { code, id, token } = packet;
                relay = packet.relay;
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

// The room server forwards signalling. Only TURN candidates are used for media.
function relayCall(id, offerer, getRelay, backups, send) {
    const listeners = new Set();
    let link, pc, candidates, unsubscribe, failure, away, closed;
    let attempts = 0;
    let useBackups = !getRelay();
    let allocated = false;
    const notify = () => listeners.forEach(listener => listener());
    const signal = packet => send({ ...packet, type: 'party-call', to: id });

    function dispose() {
        clearTimeout(failure);
        failure = null;
        unsubscribe?.();
        link?.close();
        pc?.close();
    }

    function monitor(urgent = false) {
        if (closed || away || (failure && !urgent)) return;
        clearTimeout(failure);
        failure = setTimeout(() => {
            failure = null;
            if (closed || away || pc.connectionState === 'connected') return;
            if (attempts >= 1) {
                signal({ action: 'relay-failed' });
                relayFailed();
            } else requestReset();
        }, urgent ? 500 : 15000);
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
        if (useBackups || !primary) servers.push(...backups);
        const create = iceServers => new RTCPeerConnection({
            iceServers, iceTransportPolicy: 'relay', bundlePolicy: 'max-bundle',
        });
        try {
            pc = create(servers);
        } catch (error) {
            if (!primary || !backups.length) throw error;
            useBackups = true;
            pc = create(backups);
        }
        const connection = pc;
        candidates = [];
        link = createPartyCall({ peerConnection: pc, waitForMedia: true, get open() { return !closed; }, send: signal }, offerer, true);
        link.setActive(true);
        unsubscribe = link.subscribe(notify);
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
        };
        notify();
    }

    function reset(inform) {
        if (attempts) return;
        attempts++;
        if (inform) signal({ action: 'reset' });
        // Keep the already authorised devices, but replace the failed ICE path.
        useBackups = true;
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

    setup();
    return {
        id, toggle: kind => link.toggle(kind), dismiss: () => link.dismiss(),
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        getSnapshot: () => link.getSnapshot(),
        close() { closed = true; dispose(); listeners.clear(); },
        resumed,
        refresh(isAway) {
            const returned = away && !isAway;
            away = isAway;
            if (returned) resumed();
        },
        receive(packet) {
            if (packet.action === 'relay-failed') return relayFailed();
            if (packet.action === 'request-reset' && offerer) return reset(true);
            if (packet.action === 'reset' && !offerer) return reset(false);
            if (packet.action !== 'ice') return link.receive(packet);
            if (pc.remoteDescription) pc.addIceCandidate(packet.candidate).catch(() => {});
            else if (candidates.length < 64) candidates.push(packet.candidate);
        },
    };
}
