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
            clearTimeout(item.timeout);
            release(item.stream);
            item.call?.close();
            if (slots === outgoing) {
                if (item.call) session.deviceOff(otherId, kind, item.call.connectionId);
                if (active) setLocal(prev => ({ ...prev, [kind]: null }));
            } else if (active) setRemote(prev => ({ ...prev, [kind]: null }));
        }

        function publish(item, kind, retry = false) {
            const call = session.share(otherId, item.stream, kind, retry);
            if (!call) throw new Error('Cannot start call');
            item.call = call;
            setLocal(prev => ({ ...prev, [kind]: retry ? 'retrying' : 'pending' }));
            if (retry && kind === 'video') {
                // Leave more bandwidth for the movie when the camera needs a relay.
                item.stream.getVideoTracks()[0]?.applyConstraints({
                    width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 12 },
                }).catch(() => {});
            }

            function failed() {
                if (!active || outgoing[kind] !== item || item.call !== call) return;
                clearTimeout(item.timeout);
                if (!retry && session.hasRelay && item.stream.active) {
                    // Detach the failed attempt without releasing the user's device.
                    item.call = null;
                    call.close();
                    try {
                        publish(item, kind, true);
                        return;
                    } catch {
                        item.call = call;
                    }
                }
                close(kind, outgoing);
                const device = kind === 'video' ? 'camera' : 'microphone';
                setError('Your friend could not receive your ' + device + '. Check both networks and turn it on again.');
            }
            item.timeout = setTimeout(failed, retry ? 25000 : 15000);
            call.on('error', failed);
            call.on('close', failed);
        }

        // A successful permission prompt or SDP answer does not prove media arrived.
        function received({ detail }) {
            const item = outgoing[detail.kind];
            if (detail.id !== otherId || !item?.call || item.call.connectionId !== detail.callId) return;
            clearTimeout(item.timeout);
            setLocal(prev => ({ ...prev, [detail.kind]: 'live' }));
        }

        function watchIncoming(item, kind) {
            const ended = () => {
                if (incoming[kind] === item) close(kind, incoming);
            };
            item.call.on('close', ended);
            item.call.on('error', ended);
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
                stream.getTracks().forEach(track => track.addEventListener('ended', () => {
                    if (outgoing[kind] === item) close(kind, outgoing);
                }));
                publish(item, kind);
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
            const ended = watchIncoming(item, kind);
            async function confirmDelivery() {
                if (incoming[kind] !== item) return;
                // Some browsers unmute a track during negotiation, before any RTP arrives.
                if (call.peerConnection?.getStats) {
                    try {
                        const stats = await call.peerConnection.getStats();
                        if (incoming[kind] !== item) return;
                        const received = Array.from(stats.values()).some(report =>
                            report.type === 'inbound-rtp' && report.bytesReceived > 0 &&
                            (kind !== 'video' || report.framesReceived === undefined || report.framesReceived > 0));
                        if (!received) {
                            item.timeout = setTimeout(confirmDelivery, 500);
                            return;
                        }
                    } catch {
                        // If stats are unavailable, rely on the track's unmute event.
                    }
                }
                if (incoming[kind] === item) session.received(otherId, kind, call.connectionId);
            }
            call.on('stream', stream => {
                if (incoming[kind] !== item) return release(stream);
                const track = stream.getTracks().find(track => track.kind === kind);
                if (!track) return ended();
                track.addEventListener('ended', ended);
                item.stream = new MediaStream([track]);
                function available() {
                    if (incoming[kind] !== item || track.readyState !== 'live') return;
                    setRemote(prev => ({ ...prev, [kind]: item.stream }));
                    confirmDelivery();
                }
                if (track.muted) track.addEventListener('unmute', available, { once: true });
                else available();
            });
            // Answer receive-only. Sending always requires an explicit local action.
            call.answer();
        });

        function off({ detail }) {
            if (detail.id === otherId && incoming[detail.kind]?.call.connectionId === detail.callId) {
                close(detail.kind, incoming);
            }
        }
        function stop() {
            active = false;
            Object.keys(outgoing).forEach(kind => close(kind, outgoing));
            Object.keys(incoming).forEach(kind => close(kind, incoming));
        }
        actions.current = toggle;
        session.callEvents.addEventListener('off', off);
        session.callEvents.addEventListener('stop', stop);
        session.callEvents.addEventListener('received', received);
        return () => {
            actions.current = null;
            unsubscribe();
            session.callEvents.removeEventListener('off', off);
            session.callEvents.removeEventListener('stop', stop);
            session.callEvents.removeEventListener('received', received);
            stop();
        };
    }, [session, otherId]);

    return { local, remote, error, toggle: kind => actions.current?.(kind), dismiss: () => setError('') };
}
