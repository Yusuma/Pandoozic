// Deezer — API publique, sans clé ni connexion.
// Source : playlists publiques (lien de playlist ou de profil).
// Destination : la création de playlist n'est plus possible (inscription des apps fermée),
// donc on recherche chaque titre et on fournit un lien direct.
const { request, rateLimiter } = require('../http');
const { pickBest, searchQuery } = require('../match');

const API = 'https://api.deezer.com';
const wait = rateLimiter(120); // Deezer tolère 50 requêtes / 5 s

async function get(path) {
  await wait();
  return request(path.startsWith('http') ? path : API + path);
}

// Accepte : lien de playlist, lien de profil, lien court (link.deezer.com), ou un numéro de playlist.
async function parseInput(input) {
  let s = String(input || '').trim();
  if (!s) throw new Error('Colle un lien de playlist ou de profil Deezer.');
  if (/^\d+$/.test(s)) return { type: 'playlist', id: s };
  if (/^https?:\/\/(link\.deezer\.com|deezer\.page\.link)\//i.test(s)) {
    const res = await fetch(s, { redirect: 'follow' });
    s = res.url;
  }
  let m = s.match(/deezer\.com\/(?:[a-z]{2}\/)?playlist\/(\d+)/i);
  if (m) return { type: 'playlist', id: m[1] };
  m = s.match(/deezer\.com\/(?:[a-z]{2}\/)?profile\/(\d+)/i);
  if (m) return { type: 'user', id: m[1] };
  throw new Error("Lien Deezer non reconnu. Utilise un lien de playlist ou de profil (deezer.com/…/playlist/123).");
}

async function listPlaylists(_session, input) {
  const ref = await parseInput(input);
  if (ref.type === 'playlist') {
    const p = await get(`/playlist/${ref.id}`);
    return [{ id: String(p.id), name: p.title, count: p.nb_tracks, image: p.picture_medium || null }];
  }
  const out = [];
  let url = `/user/${ref.id}/playlists?limit=100`;
  while (url) {
    const page = await get(url);
    for (const p of page.data || []) {
      out.push({ id: String(p.id), name: p.title, count: p.nb_tracks, image: p.picture_medium || null });
    }
    url = page.next || null;
  }
  return out;
}

function normalizeTrack(t) {
  return {
    title: t.title,
    artists: [t.artist?.name].filter(Boolean),
    album: t.album?.title || '',
    durationMs: t.duration ? t.duration * 1000 : null,
    isrc: t.isrc || null,
    url: t.link || null,
    deezerId: t.id,
  };
}

async function getTracks(_session, playlistId) {
  const tracks = [];
  let url = `/playlist/${playlistId}/tracks?limit=100`;
  while (url) {
    const page = await get(url);
    for (const t of page.data || []) if (t.readable !== false || t.title) tracks.push(normalizeTrack(t));
    url = page.next || null;
  }
  return tracks;
}

// Récupère l'ISRC d'un morceau Deezer (utile pour une correspondance exacte vers Spotify).
async function enrichIsrc(track) {
  if (track.isrc || !track.deezerId) return track;
  try {
    const t = await get(`/track/${track.deezerId}`);
    track.isrc = t.isrc || null;
  } catch { /* on garde la recherche texte */ }
  return track;
}

async function findTrack(_session, track) {
  if (track.isrc) {
    try {
      const t = await get(`/track/isrc:${encodeURIComponent(track.isrc)}`);
      if (t && t.id) return { status: 'found', score: 1, candidate: normalizeTrack(t) };
    } catch { /* pas trouvé par ISRC : on passe à la recherche */ }
  }
  const artist = (track.artists || [])[0] || '';
  const strict = await get(`/search?limit=10&q=${encodeURIComponent(`artist:"${artist}" track:"${track.title}"`)}`);
  let best = pickBest(track, (strict.data || []).map(normalizeTrack));
  if (best.status !== 'found') {
    const loose = await get(`/search?limit=10&q=${encodeURIComponent(searchQuery(track))}`);
    const best2 = pickBest(track, (loose.data || []).map(normalizeTrack));
    if (best2.score > best.score) best = best2;
  }
  return best;
}

function fallbackUrl(track) {
  return `https://www.deezer.com/search/${encodeURIComponent(searchQuery(track))}`;
}

module.exports = {
  id: 'deezer',
  name: 'Deezer',
  mode: 'links',
  publicSource: true,
  isConfigured: () => true,
  listPlaylists,
  getTracks,
  enrichIsrc,
  findTrack,
  fallbackUrl,
  parseInput,
};
