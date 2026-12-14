// YouTube Music — via l'API YouTube Data v3 (les playlists YouTube apparaissent dans YouTube Music).
// Quota gratuit : 10 000 unités/jour. Une recherche coûte 100 unités, un ajout 50.
const { request, ApiError } = require('../http');
const { pickBest, searchQuery } = require('../match');

const API = 'https://www.googleapis.com/youtube/v3';
const SCOPE = 'https://www.googleapis.com/auth/youtube';

function config() {
  return {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    redirectUri: `${process.env.BASE_URL}/callback/youtube`,
  };
}

const isConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

function authUrl(state) {
  const c = config();
  const p = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: c.redirectUri,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

function toToken(data, previous = {}) {
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || previous.refreshToken,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
  };
}

async function exchangeCode(code) {
  const c = config();
  const data = await request('https://oauth2.googleapis.com/token', {
    method: 'POST',
    form: {
      code,
      client_id: c.clientId,
      client_secret: c.clientSecret,
      redirect_uri: c.redirectUri,
      grant_type: 'authorization_code',
    },
  });
  const token = toToken(data);
  const ch = await request(`${API}/channels?part=snippet&mine=true`, {
    headers: { Authorization: `Bearer ${token.accessToken}` },
  });
  const name = ch.items?.[0]?.snippet?.title || 'Compte YouTube';
  return { ...token, user: { id: ch.items?.[0]?.id || '', name } };
}

async function accessToken(session) {
  const t = session.tokens.youtube;
  if (!t) throw new Error('YouTube Music non connecté');
  if (Date.now() > t.expiresAt && t.refreshToken) {
    const c = config();
    const data = await request('https://oauth2.googleapis.com/token', {
      method: 'POST',
      form: {
        client_id: c.clientId,
        client_secret: c.clientSecret,
        refresh_token: t.refreshToken,
        grant_type: 'refresh_token',
      },
    });
    Object.assign(t, toToken(data, t));
  }
  return t.accessToken;
}

async function api(session, path, opts = {}) {
  const token = await accessToken(session);
  try {
    return await request(API + path, { ...opts, headers: { Authorization: `Bearer ${token}` } });
  } catch (e) {
    const reason = e.body?.error?.errors?.[0]?.reason;
    if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
      const err = new ApiError('Quota YouTube du jour épuisé (remis à zéro à 9h, heure de Paris).', 403, e.body);
      err.quotaExceeded = true;
      throw err;
    }
    throw e;
  }
}

function parseIsoDuration(iso) {
  const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || '');
  if (!m) return null;
  return ((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000;
}

const VIDEO_NOISE = /\s*[\(\[][^\)\]]*(official|video|audio|lyric|clip|visuali[sz]er|hd|4k|live|remaster)[^\)\]]*[\)\]]/gi;

// "Artiste - Titre (Official Video)" sur la chaîne "ArtisteVEVO" → { title, artists }
function parseVideo(videoTitle, channelTitle) {
  const channel = String(channelTitle || '');
  const clean = String(videoTitle || '').replace(VIDEO_NOISE, '').trim();
  if (/ - Topic$/i.test(channel)) {
    return { title: clean, artists: [channel.replace(/ - Topic$/i, '')] };
  }
  const parts = clean.split(/\s+[-–—|]\s+/);
  if (parts.length >= 2) {
    return { title: parts.slice(1).join(' - ').replace(/["“”]/g, '').trim(), artists: [parts[0].trim()] };
  }
  return { title: clean, artists: [channel.replace(/VEVO$/i, '').replace(/\s*-\s*Topic$/i, '').trim()] };
}

async function durations(session, ids) {
  const map = {};
  for (let i = 0; i < ids.length; i += 50) {
    const data = await api(session, `/videos?part=contentDetails&id=${ids.slice(i, i + 50).join(',')}`);
    for (const v of data.items || []) map[v.id] = parseIsoDuration(v.contentDetails?.duration);
  }
  return map;
}

async function listPlaylists(session) {
  const out = [];
  let pageToken = '';
  do {
    const data = await api(
      session,
      `/playlists?part=snippet,contentDetails&mine=true&maxResults=50${pageToken ? `&pageToken=${pageToken}` : ''}`
    );
    for (const p of data.items || []) {
      out.push({
        id: p.id,
        name: p.snippet?.title,
        count: p.contentDetails?.itemCount ?? null,
        image: p.snippet?.thumbnails?.medium?.url || null,
      });
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return out;
}

async function getTracks(session, playlistId) {
  const raw = [];
  let pageToken = '';
  do {
    const data = await api(
      session,
      `/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId=${encodeURIComponent(playlistId)}${pageToken ? `&pageToken=${pageToken}` : ''}`
    );
    for (const it of data.items || []) {
      const s = it.snippet || {};
      if (/^(Deleted|Private) video$/i.test(s.title)) continue;
      raw.push({ videoId: it.contentDetails?.videoId, title: s.title, channel: s.videoOwnerChannelTitle });
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);

  const dur = await durations(session, raw.map(r => r.videoId).filter(Boolean));
  return raw.map(r => ({
    ...parseVideo(r.title, r.channel),
    album: '',
    durationMs: dur[r.videoId] || null,
    isrc: null,
    url: `https://music.youtube.com/watch?v=${r.videoId}`,
  }));
}

async function findTrack(session, track) {
  const p = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    videoCategoryId: '10',
    maxResults: '5',
    q: searchQuery(track),
  });
  const data = await api(session, `/search?${p}`);
  const items = (data.items || []).filter(i => i.id?.videoId);
  if (!items.length) return { status: 'not_found', score: 0, candidate: null };
  const dur = await durations(session, items.map(i => i.id.videoId));
  const candidates = items.map(i => {
    const parsed = parseVideo(i.snippet.title, i.snippet.channelTitle);
    return {
      ...parsed,
      freeText: `${i.snippet.title} ${i.snippet.channelTitle}`,
      durationMs: dur[i.id.videoId] || null,
      videoId: i.id.videoId,
      url: `https://music.youtube.com/watch?v=${i.id.videoId}`,
    };
  });
  return pickBest(track, candidates);
}

async function createPlaylist(session, name, description) {
  const p = await api(session, '/playlists?part=snippet,status', {
    method: 'POST',
    body: { snippet: { title: name, description }, status: { privacyStatus: 'private' } },
  });
  return { id: p.id, url: `https://music.youtube.com/playlist?list=${p.id}` };
}

async function addTracks(session, playlistId, candidates) {
  for (const c of candidates) {
    await api(session, '/playlistItems?part=snippet', {
      method: 'POST',
      body: { snippet: { playlistId, resourceId: { kind: 'youtube#video', videoId: c.videoId } } },
    });
  }
}

function fallbackUrl(track) {
  return `https://music.youtube.com/search?q=${encodeURIComponent(searchQuery(track))}`;
}

const playlistUrl = id => `https://music.youtube.com/playlist?list=${id}`;
const keyOf = candidate => candidate.videoId;

// Contenu d'une playlist existante, pour écarter les titres déjà présents AVANT toute recherche.
// Coût : environ 2 unités de quota par tranche de 50 titres (contre 150 par titre recherché).
async function existingTracks(session, playlistId) {
  const mine = await listPlaylists(session);
  if (!mine.some(p => p.id === playlistId)) {
    const err = new Error('Cette playlist YouTube ne t’appartient pas.');
    err.status = 403;
    throw err;
  }
  const keys = new Set();
  const raw = [];
  let pageToken = '';
  do {
    const data = await api(
      session,
      `/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId=${encodeURIComponent(playlistId)}${pageToken ? `&pageToken=${pageToken}` : ''}`
    );
    for (const it of data.items || []) {
      const videoId = it.contentDetails?.videoId;
      if (!videoId) continue;
      keys.add(videoId);
      const s = it.snippet || {};
      if (!/^(Deleted|Private) video$/i.test(s.title)) raw.push({ videoId, title: s.title, channel: s.videoOwnerChannelTitle || '' });
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  const dur = await durations(session, raw.map(r => r.videoId));
  const tracks = raw.map(r => ({
    ...parseVideo(r.title, r.channel),
    freeText: `${r.title} ${r.channel}`,
    durationMs: dur[r.videoId] || null,
    videoId: r.videoId,
    url: `https://music.youtube.com/watch?v=${r.videoId}`,
  }));
  return { keys, tracks };
}

// Révoque le jeton auprès de Google (exigé par les règles YouTube à la déconnexion).
async function revoke(token) {
  const t = token?.refreshToken || token?.accessToken;
  if (!t) return;
  try {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
  } catch { /* le jeton est de toute façon supprimé de notre côté */ }
}

module.exports = {
  id: 'youtube',
  name: 'YouTube Music',
  mode: 'connected',
  addOneByOne: true,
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
  revoke,
  parseVideo,
};
