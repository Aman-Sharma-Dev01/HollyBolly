const SAMPLE_MS = 750;
const STALL_MS = 2500;
const RECOVERY_MS = 6000;
const SEEK_COOLDOWN_MS = 30000;
const LARGE_GAP_SECONDS = 10;

// CineSrc reports position, but not how much of the video is buffered.
// Only correct drift while the local movie is advancing steadily.
export function createPlaybackSync(send) {
    let sample = null;
    let stableSince = 0;
    let rate = 1;
    let rateTimeout;
    let lastSeek = -Infinity;
    let canSeek = true;

    function setRate(next) {
        clearTimeout(rateTimeout);
        if (rate !== next) {
            rate = next;
            send('setPlaybackRate', next);
        }
        // A stalled player can stop sending time updates entirely.
        if (rate !== 1) rateTimeout = setTimeout(interrupt, STALL_MS);
    }

    function interrupt() {
        sample = null;
        setRate(1);
    }

    function reset() {
        interrupt();
        lastSeek = -Infinity;
        canSeek = true;
    }

    function progress(time, target, duration) {
        const now = performance.now();
        if (!sample) {
            stableSince = now;
            sample = { time, target, at: now };
            return;
        }

        const elapsed = now - sample.at;
        if (elapsed < SAMPLE_MS) return;
        const seconds = elapsed / 1000;
        const advanced = time - sample.time;
        const clockJump = Math.abs(target - sample.target - seconds);
        if (elapsed > STALL_MS || advanced < seconds * 0.75 || advanced > seconds * 1.3 || clockJump > 1) {
            interrupt();
            return;
        }
        sample = { time, target, at: now };
        if (now - stableSince < RECOVERY_MS) return;

        const drift = target - time;
        const gap = Math.abs(drift);
        if (gap < 0.5) canSeek = true;
        if (gap < 0.5 || (gap < 1 && rate === 1) || (duration > 0 && target >= duration - 1)) {
            setRate(1);
            return;
        }

        // A seek can empty the buffer. Require both recovery to within half
        // a second and a cooldown before allowing another automatic jump.
        if (gap >= LARGE_GAP_SECONDS && canSeek && now - lastSeek >= SEEK_COOLDOWN_MS) {
            interrupt();
            canSeek = false;
            lastSeek = now;
            send('seek', target);
            return;
        }
        setRate(drift > 0 ? 1.05 : 0.95);
    }

    return { progress, interrupt, reset };
}
