import { createServer } from 'node:http';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

const { HOST_PASSWORD, TURN_SECRET, TURN_URLS, FRONTEND_ORIGINS, PORT = 8787 } = process.env;
if (!HOST_PASSWORD || !FRONTEND_ORIGINS) throw new Error('Configure HOST_PASSWORD and FRONTEND_ORIGINS.');
if (!!TURN_SECRET !== !!TURN_URLS || HOST_PASSWORD === TURN_SECRET) {
    throw new Error('Set TURN_URLS and a separate TURN_SECRET together, or omit both for shared relays.');
}
const origins = new Set(FRONTEND_ORIGINS.split(',').map(value => new URL(value.trim()).origin));
const urls = TURN_URLS ? TURN_URLS.split(',').map(value => value.trim()) : [];
if (!urls.every(url => /^turns?:[a-z0-9.-]+(:\d+)?(\?transport=(udp|tcp))?$/i.test(url))) {
    throw new Error('Invalid TURN_URLS');
}
const digest = value => createHash('sha256').update(value).digest();
const passwordHash = digest(HOST_PASSWORD);
const rooms = new Map();
const limits = new Map();
const GRACE = 300000;
const clean = (s, n) => typeof s === 'string' ? s.trim().slice(0, n) : '';
const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

function mediaOf(value) {
    if (!integer(value?.id, 1, 999999999)) return;
    const { id, type, season, episode } = value;
    const title = clean(value.title, 200);
    if (!title) return;
    if (type === 'movie') return { type, id, title };
    if (type === 'tv' && integer(season, 0, 9999) && integer(episode, 1, 99999)) {
        return { type, id, title, season, episode };
    }
}

function turn(id) {
    if (!urls.length) return null;
    const username = (Math.floor(Date.now() / 1000) + 21600) + ':' + id;
    const credential = createHmac('sha1', TURN_SECRET).update(username).digest('base64');
    return { urls, username, credential };
}

function send(socket, data) {
    if (socket?.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 512000) return socket.terminate();
    socket.send(JSON.stringify(data));
}

function reject(socket, reason) {
    send(socket, { type: 'failure', reason });
    socket?.close(4000, reason);
}

function broadcast(room, packet) {
    for (const person of room.people.values()) send(person.socket, packet);
}

function sync(room) {
    const { code, media, revision, seekId, playing, locked, time, at, people } = room;
    broadcast(room, {
        type: 'sync', room: code, media, revision, seekId, locked, playing,
        time: time + (playing ? (performance.now() - at) / 1000 : 0),
        people: Array.from(people.values(), ({ id, name, role, socket }) => ({ id, name, role, away: !socket })),
    });
}

function remove(room, person, reason) {
    if (!room.people.delete(person.id)) return;
    reject(person.socket, reason);
    if (person.role === 'host') {
        rooms.delete(room.code);
        for (const other of room.people.values()) reject(other.socket, 'The host ended the party.');
        room.people.clear();
    } else sync(room);
}

function command(room, person, data) {
    const host = person.role === 'host';
    const { people } = room;
    if (data.type === 'leave') return remove(room, person, 'You left the room.');
    if (data.type === 'refresh') return sync(room);
    if (data.type === 'party-call') {
        const target = people.get(data.to);
        if (people.size !== 2 || !target || target === person) return;
        if (data.action === 'socket-call') person.socket.mediaTarget = target.id;
        send(target.socket, { ...data, from: person.id });
        return;
    }
    if (data.type === 'chat') {
        const text = clean(data.text, 300);
        if (!text || Date.now() - person.lastChat < 400) return;
        person.lastChat = Date.now();
        return broadcast(room, { type: 'chat', name: person.name, text });
    }
    if (person.role === 'viewer') return;
    if (host && data.type === 'lock') room.locked = !room.locked;
    else if (host && ['role', 'remove'].includes(data.type)) {
        const target = people.get(data.id);
        if (!target || target === person) return;
        if (data.type === 'remove') return remove(room, target, 'The host removed you.');
        target.role = target.role === 'admin' ? 'viewer' : 'admin';
    } else if (data.revision !== room.revision) return;
    else if (data.type === 'media') {
        const media = mediaOf(data.media);
        if (!media) return;
        Object.assign(room, { media, revision: room.revision + 1, seekId: 0, playing: false, time: 0 });
    } else if (data.type === 'playback' && typeof data.playing === 'boolean' &&
        Number.isFinite(data.time) && data.time >= 0 && data.time <= 86400) {
        if (data.seek === true) room.seekId++;
        Object.assign(room, { time: data.time, playing: data.playing, at: performance.now() });
    } else return;
    sync(room);
}

function enter(socket, data, ip) {
    let room = rooms.get(data.code);
    let person;
    if (data.type === 'resume') {
        person = room?.people.get(data.id);
        if (!person || person.token !== data.token || (!person.socket && person.expires <= Date.now())) {
            return reject(socket, 'Session expired. Join again.');
        }
        person.socket?.close(4001, 'Session resumed');
    } else {
        const name = clean(data.name, 24);
        if (!name || !['create', 'join'].includes(data.type)) return reject(socket, 'Invalid request.');
        const creating = data.type === 'create';
        const key = ip + ':' + data.type;
        const limit = limits.get(key) ?? { until: Date.now() + 60000, count: 0 };
        limits.set(key, limit);
        if (++limit.count > (creating ? 6 : 25)) return reject(socket, 'Too many attempts. Wait a minute.');
        if (creating) {
            if (typeof data.password !== 'string' || !timingSafeEqual(passwordHash, digest(data.password))) {
                return reject(socket, 'Incorrect host password.');
            }
            const media = mediaOf(data.media);
            if (!media || rooms.size >= 1000) return reject(socket, 'Cannot create this room.');
            let code;
            do { code = String(randomInt(10000)).padStart(4, '0'); } while (rooms.has(code));
            room = { code, people: new Map(), media, revision: 0, seekId: 0, time: 0, playing: false, locked: false };
            rooms.set(code, room);
        }
        if (!room || room.locked || room.people.size >= 8) return reject(socket, 'Room unavailable, full or locked.');
        person = { id: randomBytes(16).toString('hex'), token: randomBytes(32).toString('hex'),
            name, role: creating ? 'host' : 'viewer', lastChat: 0 };
        room.people.set(person.id, person);
    }

    person.socket = socket;
    socket.member = { room, person };
    send(socket, { type: 'welcome', code: room.code, id: person.id, token: person.token, relay: turn(person.id), mediaRelay: 1 });
    sync(room);
}

// Forward opaque call frames only after both current sockets select each other.
// Never queue slow video behind room commands or charge audio against chat limits.
function forwardMedia(socket, raw) {
    if (!socket.member || !socket.mediaTarget || raw.length < 42 || raw.length > 48000) return;
    const { room, person } = socket.member;
    if (room.people.size !== 2 || person.socket !== socket || room.people.get(person.id) !== person) return;
    const other = room.people.get(socket.mediaTarget)?.socket;
    if (other?.readyState !== WebSocket.OPEN || other.mediaTarget !== person.id || other.bufferedAmount > 64000) return;
    const now = Date.now();
    const elapsed = now - socket.mediaAt;
    socket.mediaAt = now;
    socket.mediaBytes = Math.min(180000, socket.mediaBytes + elapsed * 180);
    socket.mediaFrames = Math.min(60, socket.mediaFrames + elapsed * 0.06);
    if (socket.mediaBytes < raw.length || socket.mediaFrames < 1) return;
    socket.mediaBytes -= raw.length;
    socket.mediaFrames--;
    other.send(raw, { binary: true });
}

const server = createServer((req, res) => {
    res.writeHead(req.url === '/health' ? 200 : 404);
    res.end();
});
const wss = new WebSocketServer({ server, path: '/party', maxPayload: 80000,
    verifyClient: ({ origin }) => origins.has(origin) });
wss.on('connection', (socket, request) => {
    const ip = process.env.TRUST_PROXY === '1' && request.headers['x-forwarded-for']
        ? request.headers['x-forwarded-for'].split(',').pop().trim() : request.socket.remoteAddress;
    socket.lastPong = Date.now();
    socket.on('pong', () => { socket.lastPong = Date.now(); });
    socket.on('error', () => socket.terminate());
    const deadline = setTimeout(() => socket.terminate(), 12000);
    let credits = 40;
    let start = Date.now();
    socket.mediaAt = start;
    socket.mediaFrames = 60;
    socket.mediaBytes = 180000;
    socket.on('message', (raw, binary) => {
        if (socket.readyState !== WebSocket.OPEN) return;
        if (binary) return forwardMedia(socket, raw);
        const now = Date.now();
        credits = Math.min(40, credits + (now - start) / 100);
        start = now;
        if (credits < 1) return;
        credits--;
        let data;
        try { data = JSON.parse(raw.toString()); } catch { return reject(socket, 'Invalid message.'); }
        if (!data || typeof data.type !== 'string') return;
        if (!socket.member) {
            clearTimeout(deadline);
            return enter(socket, data, ip);
        }
        const { room, person } = socket.member;
        if (person.socket === socket && room.people.has(person.id)) command(room, person, data);
    });
    socket.on('close', () => {
        clearTimeout(deadline);
        if (!socket.member) return;
        const { room, person } = socket.member;
        if (person.socket !== socket || !room.people.has(person.id)) return;
        person.socket = null;
        person.expires = Date.now() + GRACE;
        sync(room);
    });
});

setInterval(() => {
    const now = Date.now();
    for (const [key, limit] of limits) if (now >= limit.until) limits.delete(key);
    for (const socket of wss.clients) {
        if (now - socket.lastPong > 60000) socket.terminate();
        else if (socket.readyState === WebSocket.OPEN) socket.ping();
    }
    for (const room of rooms.values()) {
        for (const person of room.people.values()) {
            if (!person.socket && person.expires <= now) remove(room, person, 'Session expired.');
        }
        sync(room);
    }
}, 5000);

server.listen(Number(PORT), process.env.BIND_ADDRESS || '127.0.0.1');
