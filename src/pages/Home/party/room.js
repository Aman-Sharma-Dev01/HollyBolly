import Peer, { util } from 'peerjs';
import { createPartyCall } from './usePartyCall';

export const MAX_PEOPLE = 8;
const CONNECT_TIMEOUT = 30000;
const FIRST_ATTEMPT = 15000;
const CALL_PROTOCOL = 'room-media-v1';

// Optional browser-safe endpoint for deployments with a dedicated TURN service.
// The endpoint issues temporary credentials. No provider API key goes into Vite.
async function configuredRelays() {
    const endpoint = import.meta.env.VITE_PARTY_ICE_URL?.trim();
    if (!endpoint) return [];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
        const url = new URL(endpoint, window.location.origin);
        if (url.protocol !== 'https:') return [];
        const response = await fetch(url, {
            signal: controller.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
        });
        if (!response.ok) return [];
        const data = await response.json();
        const list = Array.isArray(data) ? data : data.iceServers;
        if (!Array.isArray(list)) return [];
        return list.flatMap(server => {
            if (typeof server?.username !== 'string' || !server.username ||
                typeof server.credential !== 'string' || !server.credential) return [];
            const urls = [server.urls].flat().filter(value => typeof value === 'string' &&
                /^turns?:[a-z0-9.-]+(?::\d{1,5})?(?:\?transport=(udp|tcp))?$/i.test(value));
            return urls.length ? [{ urls, username: server.username, credential: server.credential }] : [];
        });
    } catch {
        return [];
    } finally {
        clearTimeout(timeout);
    }
}

export async function getPartyServers() {
    // Passing our own config replaces the PeerJS defaults, including its TURN pool.
    const relays = await configuredRelays();
    const servers = [...relays, ...util.defaultConfig.iceServers];
    if (!globalThis.crypto?.subtle) return servers;

    try {
        // Public static-auth key from https://www.metered.ca/tools/openrelay/
        // Never put a private TURN key in this browser bundle.
        const encoder = new TextEncoder();
        const key = await crypto.subtle.importKey(
            'raw', encoder.encode('openrelayprojectsecret'),
            { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']
        );
        const expires = Math.floor(Date.now() / 1000) + 6 * 60 * 60;
        const username = expires + ':' + crypto.getRandomValues(new Uint32Array(2)).join('-');
        const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(username));
        servers.push({
            urls: [
                'turn:staticauth.openrelay.metered.ca:80?transport=udp',
                'turn:staticauth.openrelay.metered.ca:80?transport=tcp',
                'turn:staticauth.openrelay.metered.ca:443?transport=tcp',
                'turns:staticauth.openrelay.metered.ca:443?transport=tcp',
            ],
            username,
            credential: btoa(String.fromCharCode(...new Uint8Array(signature))),
        });
    } catch {
        // Keep PeerJS defaults if this browser cannot sign Open Relay credentials.
    }
    return servers;
}

const clean = (text, limit) => typeof text === 'string' ? text.trim().slice(0, limit) : '';
const numberIn = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

function validMedia(media) {
    if (!numberIn(media?.id, 1, 999999999) || !clean(media.title, 200)) return false;
    return media.type === 'movie' || (media.type === 'tv' &&
        numberIn(media.season, 0, 9999) && numberIn(media.episode, 1, 99999));
}

// Use a local monotonic clock on each device. Wall clocks can differ by minutes.
export function position(clock) {
    return clock.time + (clock.playing ? (performance.now() - clock.at) / 1000 : 0);
}

export function openRoom({ code, name, media, iceServers, relayOnly = false }, onState, onError, retryCode, retryJoin) {
    const hosting = !code;
    const room = code || String(crypto.getRandomValues(new Uint32Array(1))[0] % 10000).padStart(4, '0');
    const hostId = 'hollybolly-' + room;
    // Bundle room data, microphone and camera on the same network path.
    const options = { config: { iceServers, bundlePolicy: 'max-bundle', iceTransportPolicy: relayOnly ? 'relay' : 'all' } };
    const peer = hosting ? new Peer(hostId, options) : new Peer(options);
    const hasRelay = iceServers.flatMap(server => server.urls).some(url => /^turns?:/.test(url));
    let relayCandidate = false;
    let iceError;
    const members = new Map();
    let upstream;
    let hostCall;
    let stopped = false;
    let timer;
    let lastSeen = performance.now();
    let revision = 0;
    let seekId = 0;
    let locked = false;
    let clock = { time: 0, playing: false, at: performance.now() };
    let joined = false;
    let startup = setTimeout(() => stop('Could not connect to PeerJS signaling. Check your network and try again.'), CONNECT_TIMEOUT);

    function joinFailed() {
        if (stopped || joined) return;
        if (upstream?.open) return stop('Connected, but the host did not send a valid room update.');
        if (hasRelay && retryJoin) {
            stop();
            // A guest without a local TURN allocation can still reach a relay
            // allocated by the host. Do not discard all its direct candidates.
            retryJoin(relayCandidate);
            return;
        }
        const detail = iceError ? ' (ICE ' + iceError + ')' : '';
        stop(relayCandidate
            ? 'A relay was available but the host did not connect. Check the host network and room code.'
            : 'No usable relay address was received' + detail + '. Try another network or TURN service.');
    }

    function stop(reason) {
        if (stopped) return;
        stopped = true;
        hostCall?.close();
        for (const member of members.values()) member.call?.close();
        clearTimeout(startup);
        clearInterval(timer);
        peer.destroy();
        if (reason) onError(reason);
    }

    function send(channel, packet) {
        if (channel?.open) channel.send(packet);
    }

    function publish(packet) {
        if (stopped) return;
        for (const member of members.values()) send(member.channel, packet);
        onState(packet);
    }

    function sync() {
        if (stopped) return;
        for (const member of members.values()) member.call?.setActive(members.size === 2);
        publish({
            type: 'sync', room, media, revision, seekId, locked, time: position(clock), playing: clock.playing,
            callProtocol: CALL_PROTOCOL,
            people: Array.from(members.values(), ({ id, name, role }) => ({ id, name, role })),
        });
    }

    // Only the host assigns identities and permissions. Never trust a sender field.
    function command(member, data) {
        if (!member || !data || stopped) return;
        if (data.type === 'chat') {
            const text = clean(data.text, 300);
            if (!text || performance.now() - member.lastChat < 400) return;
            member.lastChat = performance.now();
            publish({ type: 'chat', name: member.name, text });
            return;
        }
        if (member.role === 'viewer') return;
        if (data.type === 'lock' && member.role === 'host') {
            locked = !locked;
        } else if (data.type === 'role' || data.type === 'remove') {
            const target = members.get(data.id);
            if (member.role !== 'host' || !target || target.role === 'host') return;
            if (data.type === 'remove') {
                target.call.close();
                members.delete(target.id);
                send(target.channel, { type: 'removed' });
                setTimeout(() => target.channel.close(), 300);
            } else {
                target.role = target.role === 'admin' ? 'viewer' : 'admin';
            }
        } else if (data.type === 'media' && data.revision === revision && validMedia(data.media)) {
            const { id, title, type, season, episode } = data.media;
            media = { id, title: clean(title, 200), type, season, episode };
            clock = { time: 0, playing: false, at: performance.now() };
            revision++;
            seekId = 0;
        } else if (data.type === 'playback' && data.revision === revision &&
            typeof data.playing === 'boolean' && Number.isFinite(data.time) &&
            data.time >= 0 && data.time <= 86400) {
            // Repeat the counter on heartbeats so a batched update cannot lose
            // a deliberate seek, even if the requested jump was very small.
            if (data.seek === true || (data.seek === undefined && data.playing === clock.playing)) seekId++;
            clock = { time: data.time, playing: data.playing, at: performance.now() };
        } else return;
        sync();
    }

    function register(channel) {
        if (!hosting) return channel.close();
        const member = { channel, id: channel.peer, role: 'viewer', lastChat: -Infinity };
        const pending = setTimeout(() => channel.close(), CONNECT_TIMEOUT);
        channel.on('open', () => {
            clearTimeout(pending);
            if (stopped || locked || members.has(member.id) || members.size >= MAX_PEOPLE) {
                send(channel, { type: locked ? 'locked' : 'full' });
                setTimeout(() => channel.close(), 300);
                return;
            }
            const base = clean(channel.metadata?.name, 24) || 'Guest';
            const names = new Set(Array.from(members.values(), item => item.name.toLowerCase()));
            member.name = base;
            let suffix = 2;
            while (names.has(member.name.toLowerCase())) member.name = base + ' ' + suffix++;
            member.call = createPartyCall(channel, false, channel.metadata?.callProtocol === CALL_PROTOCOL);
            members.set(member.id, member);
            sync();
        });
        channel.on('data', data => {
            if (members.get(member.id) !== member) return;
            if (data?.type === 'party-call') member.call.receive(data);
            else command(member, data);
        });
        function drop() {
            clearTimeout(pending);
            if (members.get(member.id) !== member) return;
            member.call.close();
            members.delete(member.id);
            sync();
        }
        channel.on('close', drop);
        channel.on('error', drop);
    }

    peer.on('connection', register);
    peer.on('call', call => call.close());
    peer.on('open', id => {
        if (stopped || upstream || members.size) return;
        if (hosting) {
            clearTimeout(startup);
            members.set(id, { id, name, role: 'host', lastChat: -Infinity });
            sync();
            timer = setInterval(sync, 5000);
            return;
        }
        clearTimeout(startup);
        startup = setTimeout(joinFailed, retryJoin && hasRelay ? FIRST_ATTEMPT : CONNECT_TIMEOUT);
        upstream = peer.connect(hostId, { reliable: true, metadata: { name, callProtocol: CALL_PROTOCOL } });
        if (!upstream) return joinFailed();
        upstream.peerConnection.addEventListener('icecandidate', event => {
            if (event.candidate?.type === 'relay') relayCandidate = true;
        });
        upstream.peerConnection.addEventListener('icecandidateerror', event => {
            if (/^turns?:/.test(event.url)) iceError = event.errorCode;
        });
        upstream.on('data', packet => {
            if (stopped || !packet) return;
            if (packet.type === 'party-call') return hostCall?.receive(packet);
            if (packet.type === 'removed') return stop('The host removed you from the party.');
            if (packet.type === 'full') return stop('This party is full.');
            if (packet.type === 'locked') return stop('The host has locked this party.');
            if (packet.type === 'chat' && clean(packet.text, 300)) {
                onState({ type: 'chat', name: clean(packet.name, 24), text: clean(packet.text, 300) });
            }
            if (packet.type !== 'sync' || packet.room !== room || !validMedia(packet.media) ||
                !Number.isSafeInteger(packet.revision) || packet.revision < revision ||
                (packet.seekId !== undefined && (!Number.isSafeInteger(packet.seekId) || packet.seekId < 0)) ||
                !Number.isFinite(packet.time) || typeof packet.playing !== 'boolean' ||
                !Array.isArray(packet.people) || packet.people.length > MAX_PEOPLE ||
                packet.people[0]?.id !== hostId || !packet.people.some(person => person?.id === peer.id) ||
                !packet.people.every(person => typeof person?.id === 'string' &&
                    typeof person.name === 'string' && ['host', 'admin', 'viewer'].includes(person.role))) return;
            clearTimeout(startup);
            joined = true;
            revision = packet.revision;
            hostCall ??= createPartyCall(upstream, true, packet.callProtocol === CALL_PROTOCOL);
            hostCall.setActive(packet.people.length === 2);
            lastSeen = performance.now();
            onState(packet);
        });
        upstream.on('close', () => joined ? stop('The host left or the connection closed.') : joinFailed());
        upstream.on('error', () => joined ? stop('Connection lost. Try joining again.') : joinFailed());
        timer = setInterval(() => {
            if (joined && performance.now() - lastSeen > 30000) stop('No response from the host. Try joining again.');
        }, 5000);
    });
    peer.on('disconnected', () => {
        if (!stopped && !peer.destroyed) peer.reconnect();
    });
    peer.on('error', error => {
        if (stopped) return;
        if (hosting && !members.size && error.type === 'unavailable-id') {
            stop();
            if (retryCode) retryCode();
            else onError('Could not reserve a room code. Please try again.');
            return;
        }
        // PeerJS also reports rejected individual ICE candidates as "webrtc".
        // Wait for the channel's final failure or timeout before discarding other routes.
        if (error.type === 'webrtc') return;
        if ((joined || members.size) && error.type === 'peer-unavailable') return;
        stop(error.type === 'peer-unavailable' ? 'Party unavailable. Check the code and ask the host to stay online.'
            : 'Could not connect to the party. Check your connection and try again.');
    });

    return {
        stop,
        hasRelay,
        get id() { return peer.id; },
        getCall(id) {
            if (stopped) return null;
            if (hosting) return members.size === 2 ? members.get(id)?.call : null;
            return id === hostId ? hostCall : null;
        },
        dispatch(data) {
            if (hosting) command(members.get(hostId), data);
            else send(upstream, data);
        },
    };
}
