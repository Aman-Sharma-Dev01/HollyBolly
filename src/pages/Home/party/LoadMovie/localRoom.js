export const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
export const labels = {
    picking: 'Choosing video', loading: 'Loading', unlock: 'Tap Ready', ready: 'Ready',
    waiting: 'Buffering', away: 'Away', blocked: 'Tap Ready', error: 'Cannot play', ended: 'Finished',
};

export function validStatus(value) {
    return typeof value?.phase === 'string' && Object.hasOwn(labels, value.phase) &&
        Number.isFinite(value.duration) && value.duration >= 0 &&
        (!['ready', 'ended'].includes(value.phase) || value.duration > 0) &&
        (value.digest === '' || (typeof value.digest === 'string' && /^[a-f0-9]{64}$/.test(value.digest)));
}

export function validTimeline(packet) {
    const info = packet.local;
    return info && speeds.includes(info.speed) && Number.isSafeInteger(info.sequence) &&
        Number.isFinite(info.startIn) && info.startIn <= 2000 &&
        typeof info.wait === 'boolean' && typeof info.waiting === 'boolean' &&
        packet.people.every(person => validStatus(person.local));
}

// Use a relative deadline so devices never need matching system clocks.
export function deadline(state) {
    return state.at + state.local.startIn - (state.latency || 0);
}

export function localPosition(state) {
    const elapsed = state.playing ? Math.max(0, performance.now() - deadline(state)) : 0;
    return state.time + elapsed * state.local.speed / 1000;
}

// Only the host runs this clock. Members can report their own readiness,
// but only a controller can change the shared position, speed or play intent.
export function createLocalRoom(members, hostId) {
    let time = 0;
    let at = performance.now();
    let speed = 1;
    let playing = false;
    let requested = false;
    let wait = true;
    let sequence = 0;

    function position(now) {
        return time + (playing ? Math.max(0, now - at) * speed / 1000 : 0);
    }

    function schedule(nextPlaying, target, nextSpeed = speed) {
        const now = performance.now();
        const start = now + 450;
        const limit = members.get(hostId)?.local?.duration || Infinity;
        time = Math.min(limit, Math.max(0, target ?? position(start)));
        at = start;
        playing = nextPlaying;
        speed = nextSpeed;
        sequence++;
    }

    function blocked() {
        return wait && Array.from(members.values()).some(member =>
            !['ready', 'ended'].includes(member.local?.phase));
    }

    function snapshot() {
        const run = requested && !blocked();
        if (playing !== run) schedule(run);
        return {
            time, playing,
            local: { speed, sequence, startIn: at - performance.now(), wait, waiting: requested && !run },
            people: Array.from(members.values(), ({ id, name, role, local }) => ({
                id, name, role, local: local || { phase: 'picking', duration: 0, digest: '' },
            })),
        };
    }

    function command(member, data) {
        if (data.type === 'local-status') {
            if (!validStatus(data)) return false;
            const { phase, duration, digest } = data;
            if (member.local?.phase === phase && member.local.duration === duration && member.local.digest === digest) return false;
            member.local = { phase, duration, digest };
            return true;
        }
        if (member.role === 'viewer') return false;
        if (data.type === 'local-wait' && member.role === 'host') {
            wait = !wait;
            return true;
        }
        if (data.type !== 'local-control') return false;
        const duration = members.get(hostId)?.local?.duration;
        if (data.action === 'pause') {
            requested = false;
            schedule(false);
        } else if (data.action === 'end' && member.role === 'host' && data.sequence === sequence) {
            requested = false;
            schedule(false, 0);
        } else if (!duration) return false;
        else if (data.action === 'resume' && Number.isFinite(data.value)) {
            requested = true;
            schedule(!blocked(), data.value);
        } else if (data.action === 'play') {
            requested = true;
            schedule(!blocked(), position(performance.now()) >= duration - 0.05 ? 0 : undefined);
        } else if (data.action === 'seek' && Number.isFinite(data.value)) {
            schedule(playing, data.value);
        } else if (data.action === 'speed' && speeds.includes(data.value)) {
            schedule(playing, undefined, data.value);
        } else return false;
        return true;
    }

    return { snapshot, command };
}
