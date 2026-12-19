import { useEffect, useRef, useState } from 'react';

const constraints = {
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 360 }, frameRate: { ideal: 15 } },
};
const release = stream => stream?.getTracks().forEach(track => track.stop());

export function usePartyCall(session, otherId) {
    const actions = useRef(null);
    const [local, setLocal] = useState({});
    const [remote, setRemote] = useState({});
    const [error, setError] = useState('');

    useEffect(() => {
        setLocal({});
        setRemote({});
        setError('');
        if (!session) return;

        // One outgoing connection per device lets either participant switch
        // camera or microphone independently without restarting the other track.
        const outgoing = {};
        const incoming = {};
        let active = true;

        function close(kind, slots) {
            const item = slots[kind];
            if (!item) return;
            delete slots[kind];
            release(item.stream);
            item.call?.close();
            if (slots === outgoing) {
                session.deviceOff(otherId, kind);
                if (active) setLocal(prev => ({ ...prev, [kind]: null }));
            } else if (active) setRemote(prev => ({ ...prev, [kind]: null }));
        }

        function watch(item, kind, slots) {
            const ended = () => {
                if (slots[kind] === item) close(kind, slots);
            };
            item.call.on('close', ended);
            item.call.on('error', () => {
                if (active) setError('Call interrupted. Switch the device on again to reconnect.');
                ended();
            });
            return ended;
        }

        async function toggle(kind) {
            if (!active || !otherId) return;
            setError('');
            if (outgoing[kind]) return close(kind, outgoing);
            if (!navigator.mediaDevices?.getUserMedia) {
                setError('Calls require HTTPS and a browser with camera and microphone support.');
                return;
            }

            const item = {};
            outgoing[kind] = item;
            setLocal(prev => ({ ...prev, [kind]: 'pending' }));
            try {
                const stream = await navigator.mediaDevices.getUserMedia({ [kind]: constraints[kind] });
                // The permission prompt may outlive this room or this participant.
                if (!active || outgoing[kind] !== item) return release(stream);
                item.stream = stream;
                item.call = session.share(otherId, stream, kind);
                if (!item.call) throw new Error();
                const ended = watch(item, kind, outgoing);
                stream.getTracks().forEach(track => track.addEventListener('ended', ended));
                setLocal(prev => ({ ...prev, [kind]: 'live' }));
            } catch (err) {
                if (outgoing[kind] !== item) return;
                close(kind, outgoing);
                const label = kind === 'audio' ? 'microphone' : 'camera';
                setError(err.name === 'NotAllowedError'
                    ? 'Allow ' + label + ' access in your browser settings and try again.'
                    : 'Could not start your ' + label + '. Check the device and connection.');
            }
        }

        const unsubscribe = session.onCall(call => {
            const kind = call.metadata?.kind;
            if (!active || !otherId || call.peer !== otherId || !['audio', 'video'].includes(kind)) {
                call.close();
                return;
            }
            close(kind, incoming);
            const item = { call };
            incoming[kind] = item;
            const ended = watch(item, kind, incoming);
            call.on('stream', stream => {
                if (incoming[kind] !== item) return release(stream);
                const track = stream.getTracks().find(track => track.kind === kind);
                if (!track) return ended();
                track.addEventListener('ended', ended);
                item.stream = new MediaStream([track]);
                setRemote(prev => ({ ...prev, [kind]: item.stream }));
            });
            // Answer receive-only. Sending always requires an explicit local action.
            call.answer();
        });

        function off({ detail }) {
            if (detail.id === otherId) close(detail.kind, incoming);
        }
        function failed() {
            setError('Call connection lost. Try switching your devices back on.');
            Object.keys(outgoing).forEach(kind => close(kind, outgoing));
        }
        function stop() {
            active = false;
            Object.keys(outgoing).forEach(kind => close(kind, outgoing));
            Object.keys(incoming).forEach(kind => close(kind, incoming));
        }
        actions.current = toggle;
        session.callEvents.addEventListener('off', off);
        session.callEvents.addEventListener('stop', stop);
        session.callEvents.addEventListener('failed', failed);
        return () => {
            actions.current = null;
            unsubscribe();
            session.callEvents.removeEventListener('off', off);
            session.callEvents.removeEventListener('stop', stop);
            session.callEvents.removeEventListener('failed', failed);
            stop();
        };
    }, [session, otherId]);

    return { local, remote, error, toggle: kind => actions.current?.(kind), dismiss: () => setError('') };
}
