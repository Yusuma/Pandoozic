// Spotify — connexion OAuth (Authorization Code), lecture et création de playlists.
// Endpoints conformes aux changements de février 2026 (/me/playlists, /playlists/{id}/items).
const { request } = require('../http');
const { pickBest, searchQuery } = require('../match');

const API = 'https://api.spotify.com/v1';
const SCOPES = [
  'playlist-read-private',
  'playlist-read-collaborative',
  'playlist-modify-private',
  'playlist-modify-public',
  'user-library-read',
].join(' ');

function config() {
  return {
    clientId: process.env.SPOTIFY_CLIENT_ID,
    clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
    redirectUri: `${process.env.BASE_URL}/callback/spotify`,
  };
}

const isConfigured = () => Boolean(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET);

function authUrl(state) {
  const c = config();
  const p = new URLSearchParams({
    client_id: c.clientId,
    response_type: 'code',
    redirect_uri: c.redirectUri,
    scope: SCOPES,
    state,
  });
  return `https://accounts.spotify.com/authorize?${p}`;
}

function basicAuth() {
  const c = config();
  return 'Basic ' + Buffer.from(`${c.clientId}:${c.clientSecret}`).toString('base64');
}

function toToken(data, previous = {}) {
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || previous.refreshToken,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
  };
}

async function exchangeCode(code) {
  const data = await request('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: basicAuth() },
    form: { grant_type: 'authorization_code', code, redirect_uri: config().redirectUri },
  });
  const token = toToken(data);
  let me;
  try {
    me = await request(`${API}/me`, { headers: { Authorization: `Bearer ${token.accessToken}` } });
  } catch (e) {
    // En accès limité, Spotify accepte la connexion mais refuse les appels (403)
    // pour les comptes qui ne sont pas dans la liste des utilisateurs de l'app.
    if (e.status === 403) e.restricted = true;
    throw e;
  }
  return { ...token, user: { id: me.id, name: me.display_name || me.id } };
}

async function accessToken(session) {
  const t = session.tokens.spotify;
  if (!t) throw new Error('Spotify non connecté');
  if (Date.now() > t.expiresAt && t.refreshToken) {
    const data = await request('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { Authorization: basicAuth() },
      form: { grant_type: 'refresh_token', refresh_token: t.refreshToken },
    });
    Object.assign(t, toToken(data, t));
  }
  return t.accessToken;
}

async function api(session, path, opts = {}) {
  const token = await accessToken(session);
  const url = path.startsWith('http') ? path : API + path;
  return request(url, { ...opts, headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
}

// Règles développeur Spotify (III.9) : le transfert vers un autre service n'est permis
// que pour les playlists de l'utilisateur lui-même. On ne liste donc que les playlists
// qu'il possède ou auxquelles il collabore, plus ses titres likés.
async function listPlaylists(session) {
  const out = [];
  const userId = session.tokens.spotify?.user?.id;
  const liked = await api(session, '/me/tracks?limit=1');
  out.push({ id: 'liked', name: '❤️ Titres likés', count: liked.total, image: null });
  let url = '/me/playlists?limit=50';
  while (url) {
    const page = await api(session, url);
    for (const p of page.items || []) {
      if (!p) continue;
      if (userId && p.owner?.id !== userId && !p.collaborative) continue;
      const info = p.items || p.tracks || {};
      out.push({ id: p.id, name: p.name, count: info.total ?? null, image: p.images?.[0]?.url || null });
    }
    url = page.next;
  }
  return out;
}

function normalizeTrack(t) {
  return {
    title: t.name,
    artists: (t.artists || []).map(a => a.name),
    album: t.album?.name || '',
    durationMs: t.duration_ms,
    isrc: t.external_ids?.isrc || null,
    url: t.external_urls?.spotify || null,
    spotifyUri: t.uri,
  };
}

async function getTracks(session, playlistId) {
  if (playlistId !== 'liked') {
    const userId = session.tokens.spotify?.user?.id;
    const p = await api(session, `/playlists/${encodeURIComponent(playlistId)}?fields=owner(id),collaborative`);
    if (userId && p.owner?.id !== userId && !p.collaborative) {
      const err = new Error('Seules tes propres playlists Spotify peuvent être transférées (règles de Spotify).');
      err.status = 403;
      throw err;
    }
  }
  const tracks = [];
  let url = playlistId === 'liked' ? '/me/tracks?limit=50' : `/playlists/${playlistId}/items?limit=50`;
  while (url) {
    const page = await api(session, url);
    for (const entry of page.items || []) {
      const t = entry.item || entry.track;
      if (!t || entry.is_local || t.is_local || (t.type && t.type !== 'track')) continue;
      tracks.push(normalizeTrack(t));
    }
    url = page.next;
  }
  return tracks;
}

async function search(session, q, limit = 10) {
  const p = new URLSearchParams({ q, type: 'track', limit: String(limit) });
  const data = await api(session, `/search?${p}`);
  return (data.tracks?.items || []).filter(Boolean).map(normalizeTrack);
}

async function findTrack(session, track) {
  if (track.isrc) {
    const byIsrc = await search(session, `isrc:${track.isrc}`, 5);
    if (byIsrc.length) {
      const best = pickBest(track, byIsrc);
      if (best.status !== 'not_found') return best;
    }
  }
  const artist = (track.artists || [])[0] || '';
  const strict = await search(session, `track:"${track.title}" artist:"${artist}"`, 10);
  let best = pickBest(track, strict);
  if (best.status !== 'found') {
    const loose = await search(session, searchQuery(track), 10);
    const best2 = pickBest(track, loose);
    if (best2.score > best.score) best = best2;
  }
  return best;
}

async function createPlaylist(session, name, description) {
  const p = await api(session, '/me/playlists', {
    method: 'POST',
    body: { name, description, public: false },
  });
  return { id: p.id, url: p.external_urls?.spotify };
}

async function addTracks(session, playlistId, candidates) {
  const uris = candidates.map(c => c.spotifyUri);
  for (let i = 0; i < uris.length; i += 100) {
    await api(session, `/playlists/${playlistId}/items`, {
      method: 'POST',
      body: { uris: uris.slice(i, i + 100) },
    });
  }
}

function fallbackUrl(track) {
  return `https://open.spotify.com/search/${encodeURIComponent(searchQuery(track))}`;
}

const playlistUrl = id => `https://open.spotify.com/playlist/${id}`;
const keyOf = candidate => candidate.spotifyUri;

// Contenu d'une playlist existante, pour écarter les titres déjà présents AVANT toute recherche.
// Vérifie aussi qu'on a le droit d'y écrire : propriétaire ou collaborateur.
async function existingTracks(session, playlistId) {
  const userId = session.tokens.spotify?.user?.id;
  const p = await api(session, `/playlists/${encodeURIComponent(playlistId)}?fields=owner(id),collaborative`);
  if (userId && p.owner?.id !== userId && !p.collaborative) {
    const err = new Error('Tu ne peux ajouter des titres qu’à tes propres playlists Spotify.');
    err.status = 403;
    throw err;
  }
  const keys = new Set();
  const tracks = [];
  let url = `/playlists/${encodeURIComponent(playlistId)}/items?limit=50`;
  while (url) {
    const page = await api(session, url);
    for (const entry of page.items || []) {
      const t = entry.item || entry.track;
      if (!t?.uri) continue;
      keys.add(t.uri);
      if (!t.is_local && (!t.type || t.type === 'track')) tracks.push(normalizeTrack(t));
    }
    url = page.next;
  }
  return { keys, tracks };
}

module.exports = {
  id: 'spotify',
  name: 'Spotify',
  mode: 'connected',
  isConfigured,
  authUrl,
  exchangeCode,
  listPlaylists,
  getTracks,
  findTrack,
  createPlaylist,
  addTracks,
  fallbackUrl,
  playlistUrl,
  keyOf,
  existingTracks,
};
