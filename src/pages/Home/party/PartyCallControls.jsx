import PropTypes from 'prop-types';
import { FaMicrophone, FaMicrophoneSlash, FaVideo, FaVideoSlash } from 'react-icons/fa';
import CallTile, { VoiceControls } from './CallTile';

const shared = {
    call: PropTypes.object.isRequired,
    friend: PropTypes.object,
    videoHidden: PropTypes.bool.isRequired,
    setVideoHidden: PropTypes.func.isRequired,
};

export function PartyCallTools({ call, friend, videoHidden, setVideoHidden, setAudioBlocked, children }) {
    return <>
        {friend && ['audio', 'video'].map(kind => {
            const live = call.local[kind] === 'live';
            const pending = call.local[kind] === 'pending';
            const label = kind === 'audio' ? 'Mic' : 'Camera';
            return (
                <button key={kind} aria-pressed={live} aria-busy={pending}
                    title={pending ? 'Cancel ' + label : label + ' for ' + friend.name}
                    onClick={() => call.toggle(kind)}>
                    {kind === 'audio' ? (live ? <FaMicrophone /> : <FaMicrophoneSlash />)
                        : (live ? <FaVideo /> : <FaVideoSlash />)}
                    {label + (pending ? '…' : live ? ' on' : ' off')}
                </button>
            );
        })}
        {children}
        {call.connecting && !call.error && <span role="status">Connecting call…</span>}
        {call.stalled && <span role="status">Waiting for {call.stalled} to resume…</span>}
        {call.enableAudio && <button type="button" onClick={call.enableAudio}>Enable call audio</button>}
        {friend && <div className={call.remote.audio || (videoHidden && call.remote.video) ? 'friend-tools' : 'hidden'}>
            <VoiceControls key={friend.id} remote={call.remote} name={friend.name} onBlocked={setAudioBlocked} />
            {videoHidden && call.remote.video && <button onClick={() => setVideoHidden(false)}>Show video</button>}
        </div>}
        {call.error && <button className="call-error" onClick={call.dismiss}>{call.error} ×</button>}
    </>;
}

PartyCallTools.propTypes = { ...shared, setAudioBlocked: PropTypes.func.isRequired, children: PropTypes.node };

export function PartyCallOverlay({ call, friend, videoHidden, setVideoHidden }) {
    return <>
        {friend && (call.local.audio || call.local.video) &&
            <span className="sharing-indicator" role="status">
                {call.local.audio && <FaMicrophone aria-label="Microphone active or connecting" />}
                {call.local.video && <FaVideo aria-label="Camera active or connecting" />}
            </span>}
        {friend && call.remote.video && <CallTile remote={call.remote} name={friend.name}
            hidden={videoHidden} onHide={() => setVideoHidden(true)} />}
    </>;
}

PartyCallOverlay.propTypes = shared;
