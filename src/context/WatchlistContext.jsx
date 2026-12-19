import { createContext, useContext, useState, useCallback } from 'react';
import PropTypes from 'prop-types';

const STORAGE_KEY = 'hollybolly_watchlist';
const WatchlistContext = createContext(null);
const watchlistKey = (type, mediaId) => `${type}:${mediaId}`;

const loadWatchlist = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
};

export function WatchlistProvider({ children }) {
  const [watchlistItems, setWatchlistItems] = useState(loadWatchlist);
  const watchlistIds = new Set(watchlistItems.map((item) => watchlistKey(item.type, item.mediaId)));

  const toggleWatchlist = useCallback((item) => {
    const key = watchlistKey(item.type, item.mediaId);
    const nextItems = watchlistItems.some((saved) => watchlistKey(saved.type, saved.mediaId) === key)
      ? watchlistItems.filter((saved) => watchlistKey(saved.type, saved.mediaId) !== key)
      : [{ ...item, addedAt: new Date().toISOString() }, ...watchlistItems];

    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextItems));
    setWatchlistItems(nextItems);
  }, [watchlistItems]);

  return (
    <WatchlistContext.Provider value={{ watchlistIds, watchlistItems, toggleWatchlist, ready: true }}>
      {children}
    </WatchlistContext.Provider>
  );
}

WatchlistProvider.propTypes = {
  children: PropTypes.node.isRequired,
};

export function useWatchlist() {
  const ctx = useContext(WatchlistContext);
  if (!ctx) throw new Error('useWatchlist must be used inside WatchlistProvider');
  return ctx;
}
