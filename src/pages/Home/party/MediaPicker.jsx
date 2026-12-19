import { useState } from 'react';
import PropTypes from 'prop-types';

export default function MediaPicker({ media, onPick }) {
    const [selected, setSelected] = useState(media);
    const [results, setResults] = useState([]);
    const [status, setStatus] = useState('');

    async function search(e) {
        e.preventDefault();
        const query = new FormData(e.currentTarget).get('query').trim();
        if (!query) return;
        setStatus('Searching…');
        setResults([]);
        try {
            const url = new URL(import.meta.env.VITE_BASE_URL + '/search/multi');
            url.search = new URLSearchParams({ query, api_key: import.meta.env.VITE_TMDB_API, include_adult: false });
            const response = await fetch(url);
            if (!response.ok) throw new Error();
            const data = await response.json();
            const items = data.results.filter(item => ['movie', 'tv'].includes(item.media_type)).slice(0, 6);
            setResults(items);
            setStatus(items.length ? '' : 'No titles found.');
        } catch {
            setStatus('Search failed. Try again.');
        }
    }

    return (
        <details className="panel">
            <summary className="cursor-pointer font-semibold">Change movie or episode</summary>
            <form onSubmit={search} className="mt-3 flex gap-2">
                <input name="query" placeholder="Movie or series" aria-label="Search for a title" required />
                <button>Search</button>
            </form>
            <p role="status">{status}</p>
            {results.map(item => (
                <button className="mt-2 mr-2" key={item.media_type + item.id} onClick={() => {
                    setSelected({ type: item.media_type, id: item.id, title: item.title || item.name, season: 1, episode: 1 });
                    setResults([]);
                }}>
                    {item.title || item.name} · {item.media_type} {(item.release_date || item.first_air_date)?.slice(0, 4)}
                </button>
            ))}
            <form key={selected.type + selected.id} className="flex gap-3 flex-wrap items-center mt-3" onSubmit={e => {
                e.preventDefault();
                const fields = new FormData(e.currentTarget);
                onPick(selected.type === 'movie' ? selected : {
                    ...selected, season: Number(fields.get('season')), episode: Number(fields.get('episode')),
                });
            }}>
                <strong>{selected.title}</strong>
                {selected.type === 'tv' && <>
                    <label>Season <input name="season" type="number" required min="0" max="9999" defaultValue={selected.season} /></label>
                    <label>Episode <input name="episode" type="number" required min="1" max="99999" defaultValue={selected.episode} /></label>
                </>}
                <button className="primary">Load for everyone</button>
            </form>
        </details>
    );
}

MediaPicker.propTypes = { media: PropTypes.object.isRequired, onPick: PropTypes.func.isRequired };
