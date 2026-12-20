import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import PartyPlayer from './PartyPlayer';
import LoadMoviePlayer from './LoadMovie/LoadMoviePlayer';
import { labels } from './LoadMovie/localRoom';
import MediaPicker from './MediaPicker';
import { getPartyServers, MAX_PEOPLE, openRoom } from './room';
import { openBackendRoom } from './backendRoom';
import { usePartyCall } from './usePartyCall';
import './party.css';

const localAddress = /^(localhost$|\[::1\]$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

const modes = { normal: 'Normal', backend: 'Backend', loadmovie: 'LoadMovie' };
function inviteMode(value) {
    return value.match(/[?&]mode=(backend|loadmovie)(?:[&#]|$)/)?.[1] || 'normal';
}

export default function Party() {
    const { code } = useParams();
    const location = useLocation();
    const initial = location.state?.media;
    const [mode, setMode] = useState(() => inviteMode(location.search));
    const backend = mode === 'backend';
    const loadMovie = mode === 'loadmovie';
    const canCreate = loadMovie || !!initial;
    const [status, setStatus] = useState('');
    const session = useRef(null);
    const pending = useRef(null);
    const messages = useRef(null);
    const [state, setState] = useState(null);
    const [chat, setChat] = useState([]);
    const [error, setError] = useState('');
    const [connecting, setConnecting] = useState(false);
    const [retrying, setRetrying] = useState(false);
    const [copied, setCopied] = useState('');
    const [join, setJoin] = useState(code || '');
    const dispatch = useCallback(data => session.current?.dispatch(data), []);

    const leave = useCallback((reason = '') => {
        pending.current = null;
        session.current?.stop();
        session.current = null;
        setConnecting(false);
        setState(null);
        setChat([]);
        setStatus('');
        setError(reason);
        setCopied('');
    }, []);

    useEffect(() => {
        const exit = event => { if (!event.persisted) leave('You left the party.'); };
        window.addEventListener('pagehide', exit);
        return () => {
            window.removeEventListener('pagehide', exit);
            pending.current = null;
            session.current?.stop();
        };
    }, [leave]);

    useEffect(() => {
        if (messages.current) messages.current.scrollTop = messages.current.scrollHeight;
    }, [chat]);

    async function start(e) {
        e.preventDefault();
        if (pending.current || session.current) return;
        const fields = new FormData(e.currentTarget);
        const name = fields.get('name').trim();
        if (!name) return setError('Enter a display name.');
        const create = canCreate && !join.trim();
        const value = join.trim();
        const inviteCode = value.match(/\/party\/(\d{4})\/?(?:[?#].*)?$/)?.[1];
        const room = create ? '' : inviteCode || value;
        if (!create && !/^\d{4}$/.test(room)) return setError('Enter a 4-digit room code or invite link.');
        setError('');
        setConnecting(true);
        setRetrying(false);
        const useServer = inviteCode ? inviteMode(value) === 'backend' : backend;
        const attempt = getPartyServers();
        pending.current = attempt;
        const iceServers = await attempt;
        if (pending.current !== attempt) return;
        pending.current = null;
        if (useServer) {
            try {
                const request = create
                    ? { type: 'create', name, media: initial, password: fields.get('password') }
                    : { type: 'join', name, code: room };
                session.current = openBackendRoom(request, receive, leave, setStatus, iceServers);
            } catch (error) {
                leave(error.message);
            }
            return;
        }
        function receive(packet) {
            if (packet.type === 'chat') {
                setChat(items => [...items.slice(-79), packet]);
            } else {
                setConnecting(false);
                setState({ ...packet, at: performance.now() });
            }
        }
        function connect(retries, retryPolicy) {
            try {
                const retry = retries > 0 ? () => connect(retries - 1) : null;
                const retryJoin = create || retryPolicy !== undefined ? null : canRelay => {
                    setRetrying(true);
                    connect(0, canRelay);
                };
                const title = loadMovie ? { type: 'local', title: 'LoadMovie' } : initial;
                session.current = openRoom({ code: room, name, media: title, iceServers, relayOnly: retryPolicy === true },
                    receive, leave, retry, retryJoin, setStatus);
            } catch {
                leave('Could not start a party. Try a browser with WebRTC support.');
            }
        }
        connect(create ? 5 : 0);
    }

    const publicSite = import.meta.env.VITE_SITE_URL?.trim().replace(/\/+$/, '');
    const localInvite = !publicSite && localAddress.test(window.location.hostname);
    const inviteOrigin = publicSite || window.location.origin;
    const local = state?.media.type === 'local';
    const activeMode = local ? 'loadmovie' : state?.backend ? 'backend' : 'normal';
    const invite = state && inviteOrigin + '/party/' + state.room + (activeMode === 'normal' ? '' : '?mode=' + activeMode);
    const me = state?.people.find(person => person.id === session.current?.id);
    const host = me?.role === 'host';
    const canControl = host || me?.role === 'admin';
    const media = state?.media;
    const friend = me && state.people.length === 2 ? state.people.find(person => person !== me) : null;
    const call = usePartyCall(session.current, friend?.id);

    return (
        <main className="watch-party min-h-screen text-white p-4 md:p-8">
            <div className="max-w-7xl mx-auto">
                <header className="flex justify-between items-center gap-2 mb-6">
                    <Link to="/" className="text-xl font-black">Holly<span className="text-red-500">Bolly</span></Link>
                    {state ? <button onClick={() => leave(host ? 'Party ended.' : 'You left the party.')}>
                        {host ? 'End party' : 'Leave party'}
                    </button> : <Link to="/search">Browse titles</Link>}
                </header>
                {!state ? (
                    <form className="panel mx-auto mt-12 max-w-md space-y-4" onSubmit={start}>
                        <h1 className="text-2xl font-bold">{canCreate ? 'Watch party' : 'Join party'}</h1>
                        <p>Watch with up to {MAX_PEOPLE - 1} friends. {loadMovie ? 'Everyone chooses a video on their own device.' : 'Each player starts with CineSrc.'}</p>
                        <input name="name" required maxLength={24} placeholder="Your display name" aria-label="Your display name" />
                        <fieldset disabled={connecting} className="space-y-2">
                            <legend className="font-semibold">Party connection</legend>
                            <div className="grid grid-cols-3 gap-1">
                                {Object.entries(modes).map(([value, label]) => (
                                    <button key={value} type="button" aria-pressed={mode === value}
                                        className={mode === value ? 'primary' : ''} onClick={() => setMode(value)}>
                                        {label}
                                    </button>
                                ))}
                            </div>
                            <p>{loadMovie ? 'Create a room, then choose a video. Your file stays on your device.'
                                : backend ? 'The server manages the room. Calls use TURN relays or an encrypted backup through the party server. Only the host needs a password.'
                                : 'Connect directly with friends. No private server needed.'}</p>
                            {initial && backend && !join.trim() && (
                                <input name="password" type="password" required maxLength={256} autoComplete="current-password"
                                    placeholder="Host password" aria-label="Backend host password" />
                            )}
                        </fieldset>
                        {canCreate && <button className="primary w-full" disabled={connecting || !!join.trim()}>
                            {loadMovie ? 'Create LoadMovie party' : 'Create party · ' + initial.title}
                        </button>}
                        <input value={join} disabled={connecting} onChange={e => {
                            const value = e.target.value;
                            setJoin(value);
                            if (/\/party\/\d{4}/.test(value)) setMode(inviteMode(value));
                        }} autoCapitalize="none" spellCheck={false}
                            onKeyDown={e => {
                                if (e.key === 'Enter' && join.trim()) {
                                    e.preventDefault();
                                    e.currentTarget.form.requestSubmit();
                                }
                            }}
                            inputMode="numeric" placeholder="4-digit code or invite link" aria-label="4-digit room code or invite link" />
                        <button disabled={connecting || !join.trim()} className="primary w-full">Join party</button>
                        {!canCreate && <p>To host, open a movie or episode, or choose LoadMovie for your own file.</p>}
                        <p>Share the invite only with friends you trust. For a code, select the same mode as the host.</p>
                        {!backend && <p>Direct connections can reveal your IP address to other participants.</p>}
                        {connecting && <button type="button" onClick={() => leave()}>
                            {retrying ? 'Retrying the connection…' : 'Connecting…'} Cancel
                        </button>}
                        {error && <p role="alert">{error}</p>}
                    </form>
                ) : (
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
                        <section className="space-y-4 min-w-0">
                            <p className="text-xs uppercase tracking-widest">Watch party · {me?.role} · {local ? 'Local video' : modes[activeMode]}</p>
                            {status && <p role="status">{status}</p>}
                            <h1 className="text-2xl font-bold break-words">{media.title}
                                {media.type === 'tv' && ` · S${media.season} E${media.episode}`}
                            </h1>
                            {local ? <LoadMoviePlayer state={state} me={me} dispatch={dispatch} call={call} friend={friend}
                                reconnecting={!!status} /> :
                                <PartyPlayer state={state} canControl={canControl} dispatch={dispatch}
                                    call={call} friend={friend} />}
                            <p>{friend ? 'Tap the video to resize or hide it. Drag it past either side to hide it, then use Show video in the player controls to bring it back.'
                                : 'Mic and camera are available when exactly two people are in the room.'}</p>
                            <p>{canControl ? 'Play, pause and seek apply to everyone.' : 'The host and admins control playback.'}
                                {' '}{local ? 'Your volume, captions and timing offset are personal.'
                                    : 'If playback stalls, select Resync or change your source. Your source only affects you.'}</p>
                            {canControl && !local && <MediaPicker key={`picker-${state.revision}`} media={media}
                                onPick={media => dispatch({ type: 'media', media, revision: state.revision })} />}
                        </section>
                        <aside className="space-y-4 min-w-0">
                            <section className="panel space-y-3">
                                <h2 className="font-bold">In the room · {state.people.length}/{MAX_PEOPLE}</h2>
                                <div className="flex flex-wrap items-center gap-2">
                                    <code className="select-all">{state.room}</code>
                                    <button onClick={async () => {
                                        try { await navigator.clipboard.writeText(invite); setCopied('Copied'); }
                                        catch { setCopied(invite); }
                                    }}>Copy invite</button>
                                </div>
                                {copied && <p role="status" className="select-all break-all">{copied}</p>}
                                {localInvite && <p>This link uses a local address. Friends on other networks can enter the room code on the public site.</p>}
                                {host && !session.current?.hasRelay && <p role="alert">Only direct connections are available. Open the site over HTTPS in a browser that supports Web Crypto to enable the relay.</p>}
                                {host && <button onClick={() => dispatch({ type: 'lock' })}>
                                    {state.locked ? 'Unlock party' : 'Lock party'}
                                </button>}
                                {state.locked && <p>Locked to new participants.</p>}
                                {state.people.map(person => (
                                    <div key={person.id} className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-2">
                                        <span className="break-all">{person.name}{person === me && ' (you)'}</span>
                                        <span className="text-red-300 text-xs">{person.role}{person.away && ' · reconnecting'}</span>
                                        {local && <span className="text-xs text-gray-300">{labels[person.local.phase]}</span>}
                                        {host && person !== me && <div className="flex gap-2 w-full">
                                            <button onClick={() => dispatch({ type: 'role', id: person.id })}>
                                                {person.role === 'admin' ? 'Revoke admin' : 'Make admin'}
                                            </button>
                                            <button onClick={() => dispatch({ type: 'remove', id: person.id })}>Remove</button>
                                        </div>}
                                    </div>
                                ))}
                                {host && <p>Keep this tab open. Leaving ends the party.</p>}
                            </section>
                            <section className="panel space-y-3">
                                <h2 className="font-bold">Party chat</h2>
                                <div ref={messages} role="log" className="h-40 overflow-auto space-y-2">
                                    {chat.map((item, index) => <div key={index} className="break-words">
                                        <strong className="text-red-300">{item.name} </strong>{item.text}
                                    </div>)}
                                </div>
                                <div className="flex gap-1">
                                    {['❤️', '😂', '😮', '👏'].map(text => <button key={text} onClick={() => dispatch({ type: 'chat', text })}>{text}</button>)}
                                </div>
                                <form className="flex gap-2" onSubmit={e => {
                                    e.preventDefault();
                                    dispatch({ type: 'chat', text: new FormData(e.currentTarget).get('text') });
                                    e.currentTarget.reset();
                                }}>
                                    <input aria-label="Message" name="text" maxLength={300} required placeholder="Message" />
                                    <button className="primary">Send</button>
                                </form>
                            </section>
                        </aside>
                    </div>
                )}
            </div>
        </main>
    );
}
