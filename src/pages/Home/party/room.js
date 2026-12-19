import Peer from 'peerjs';

export const MAX_PEOPLE = 8;
const CONNECT_TIMEOUT = 30000;

export async function getPartyServers() {
    const servers = [{ urls: 'stun:stun.l.google.com:19302' }];
    if (!crypto.subtle) return servers;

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
        // Keep direct connections available if the browser cannot sign TURN credentials.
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

export function openRoom({ code, name, media, iceServers }, onState, onError, retryCode) {
    const hosting = !code;
    const room = code || String(crypto.getRandomValues(new Uint32Array(1))[0] % 10000).padStart(4, '0');
    const hostId = 'hollybolly-' + room;
    // PeerJS uses this configuration for both data channels and media calls.
    const options = { config: { iceServers } };
    const peer = hosting ? new Peer(hostId, options) : new Peer(options);
    const hasRelay = iceServers.flatMap(server => server.urls).some(url => /^turns?:/.test(url));
    const joinError = hasRelay
        ? 'Could not reach the host. Check both connections and try again.'
        : 'Could not reach the host directly. The watch party relay is unavailable.';
    const members = new Map();
    const callEvents = new EventTarget();
    let upstream;
    let stopped = false;
    let timer;
    let lastSeen = performance.now();
    let revision = 0;
    let locked = false;
    let clock = { time: 0, playing: false, at: performance.now() };
    const startup = setTimeout(() => {
        stop(upstream ? joinError : 'Connection timed out. Check your network and try again.');
    }, CONNECT_TIMEOUT);

    function stop(reason) {
        if (stopped) return;
        stopped = true;
        callEvents.dispatchEvent(new Event('stop'));
        clearTimeout(startup);
        clearInterval(timer);
        peer.destroy();
        if (reason) onError(reason);
    }

    function send(channel, packet) {
        if (channel?.open) channel.send(packet);
    }

    // A device can be switched off before WebRTC reports a closed connection.
    function deviceOff(id, packet) {
        if (packet?.type !== 'device-off' || !['audio', 'video'].includes(packet.kind)) return;
        callEvents.dispatchEvent(new CustomEvent('off', { detail: { id, kind: packet.kind } }));
    }

    function publish(packet) {
        if (stopped) return;
        for (const member of members.values()) send(member.channel, packet);
        onState(packet);
    }

    function sync() {
        publish({
            type: 'sync', room, media, revision, locked, time: position(clock), playing: clock.playing,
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
                members.delete(target.id);
                send(target.channel, { type: 'removed' });
                setTimeout(() => target.channel.close(), 300);
            } else {
                target.role = target.role === 'admin' ? 'viewer' : 'admin';
            }
        } else if (data.type === 'media' && validMedia(data.media)) {
            const { id, title, type, season, episode } = data.media;
            media = { id, title: clean(title, 200), type, season, episode };
            clock = { time: 0, playing: false, at: performance.now() };
            revision++;
        } else if (data.type === 'playback' && data.revision === revision &&
            typeof data.playing === 'boolean' && Number.isFinite(data.time) &&
            data.time >= 0 && data.time <= 86400) {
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
            members.set(member.id, member);
            sync();
        });
        channel.on('data', data => {
            if (members.get(member.id) !== member) return;
            if (data?.type === 'device-off') deviceOff(member.id, data);
            else command(member, data);
        });
        function drop() {
            clearTimeout(pending);
            if (members.get(member.id) !== member) return;
            members.delete(member.id);
            sync();
        }
        channel.on('close', drop);
        channel.on('error', drop);
    }

    peer.on('connection', register);
    peer.on('open', id => {
        if (stopped || upstream || members.size) return;
        if (hosting) {
            clearTimeout(startup);
            members.set(id, { id, name, role: 'host', lastChat: -Infinity });
            sync();
            timer = setInterval(sync, 5000);
            return;
        }
        upstream = peer.connect(hostId, { reliable: true, metadata: { name } });
        upstream.on('data', packet => {
            if (stopped || !packet) return;
            if (packet.type === 'device-off') return deviceOff(hostId, packet);
            if (packet.type === 'removed') return stop('The host removed you from the party.');
            if (packet.type === 'full') return stop('This party is full.');
            if (packet.type === 'locked') return stop('The host has locked this party.');
            if (packet.type === 'chat' && clean(packet.text, 300)) {
                onState({ type: 'chat', name: clean(packet.name, 24), text: clean(packet.text, 300) });
            }
            if (packet.type !== 'sync' || packet.room !== room || !validMedia(packet.media) ||
                !Number.isFinite(packet.time) || typeof packet.playing !== 'boolean' ||
                !Array.isArray(packet.people) || packet.people.length > MAX_PEOPLE ||
                packet.people[0]?.id !== hostId || !packet.people.some(person => person?.id === peer.id) ||
                !packet.people.every(person => typeof person?.id === 'string' &&
                    typeof person.name === 'string' && ['host', 'admin', 'viewer'].includes(person.role))) return;
            clearTimeout(startup);
            lastSeen = performance.now();
            onState(packet);
        });
        upstream.on('close', () => stop('The host left or the connection closed.'));
        upstream.on('error', () => stop(upstream.open ? 'Connection lost. Try joining again.' : joinError));
        timer = setInterval(() => {
            if (performance.now() - lastSeen > 30000) stop('No response from the host. Try joining again.');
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
        if ((members.size || upstream?.open) && error.type === 'webrtc') {
            callEvents.dispatchEvent(new Event('failed'));
            return;
        }
        if (hosting && members.size && ['peer-unavailable', 'webrtc'].includes(error.type)) return;
        stop(error.type === 'peer-unavailable' ? 'Party unavailable. Check the code and ask the host to stay online.'
            : 'Could not connect to the party. Check your connection and try again.');
    });

    return {
        stop,
        hasRelay,
        get id() { return peer.id; },
        callEvents,
        onCall(handler) {
            peer.on('call', handler);
            return () => peer.off('call', handler);
        },
        share(id, stream, kind) {
            if (stopped || (hosting ? members.size !== 2 || !members.has(id) : id !== hostId)) return;
            return peer.call(id, stream, { metadata: { kind } });
        },
        deviceOff(id, kind) {
            send(hosting ? members.get(id)?.channel : upstream, { type: 'device-off', kind });
        },
        dispatch(data) {
            if (hosting) command(members.get(hostId), data);
            else send(upstream, data);
        },
    };
}
