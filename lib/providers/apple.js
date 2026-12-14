// Apple Music — destination "liens" via l'API publique iTunes Search (sans clé).
// Limite d'Apple : environ 20 requêtes par minute, d'où un appel toutes les 3 secondes.
const { request, rateLimiter, sleep } = require('../http');
const { pickBest, searchQuery } = require('../match');

const wait = rateLimiter(3100);
const country = () => (process.env.APPLE_COUNTRY || 'fr').toLowerCase();

async function itunesSearch(term) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await wait();
    try {
      const p = new URLSearchParams({ term, entity: 'song', limit: '10', country: country() });
      return await request(`https://itunes.apple.com/search?${p}`, { retries: 0 });
    } catch (e) {
      // Apple répond 403/429 quand on va trop vite : on patiente puis on réessaie.
      if ((e.status === 403 || e.status === 429) && attempt < 2) { await sleep(30000); continue; }
      throw e;
    }
  }
  return { results: [] };
}

async function findTrack(_session, track) {
  const data = await itunesSearch(searchQuery(track));
  const candidates = (data.results || []).map(r => ({
    title: r.trackName,
    artists: [r.artistName],
    album: r.collectionName,
    durationMs: r.trackTimeMillis,
    url: r.trackViewUrl,
  }));
  return pickBest(track, candidates);
}

function fallbackUrl(track) {
  return `https://music.apple.com/${country()}/search?term=${encodeURIComponent(searchQuery(track))}`;
}

module.exports = {
  id: 'apple',
  name: 'Apple Music',
  mode: 'links',
  secondsPerTrack: 3.1,
  isConfigured: () => true,
  findTrack,
  fallbackUrl,
};
