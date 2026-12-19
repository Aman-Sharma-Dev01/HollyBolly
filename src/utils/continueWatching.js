const STORAGE_KEY = 'hollybolly_continue_watching';
const MAX_ITEMS = 20;

export const getContinueWatching = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
};

export const saveToContinueWatching = (item) => {
  if (!item?.id || !item.mediaType) return;

  const updatedItem = { ...item, updatedAt: Date.now() };
  const items = [
    updatedItem,
    ...getContinueWatching().filter((saved) => (
      String(saved.id) !== String(item.id) || saved.mediaType !== item.mediaType
    )),
  ].slice(0, MAX_ITEMS);

  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
};

export const removeFromContinueWatching = (mediaType, id) => {
  if (!mediaType || !id) return;
  const items = getContinueWatching().filter((item) => (
    String(item.id) !== String(id) || item.mediaType !== mediaType
  ));
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
};
