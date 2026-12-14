// Serveur de l'app de transfert de playlists — Node.js 18+ sans aucune dépendance.
// Lancer :  node server.js   puis ouvrir http://127.0.0.1:8888
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

require('./lib/env').loadEnv();
const PORT = Number(process.env.PORT || 8888);
const HOST = process.env.HOST || '127.0.0.1';
process.env.BASE_URL = (process.env.BASE_URL || `http://127.0.0.1:${PORT}`).replace(/\/$/, '');

const spotify = require('./lib/providers/spotify');
const youtube = require('./lib/providers/youtube');
const deezer = require('./lib/providers/deezer');
const apple = require('./lib/providers/apple');
const soundcloud = require('./lib/providers/soundcloud');
const { parseText } = require('./lib/providers/text');
const site = require('./lib/site');
const { pickBest } = require('./lib/match');

const PROVIDERS = { spotify, youtube, deezer, apple, soundcloud };
const SOURCES = ['spotify', 'youtube', 'deezer', 'text'];
const TARGETS = ['spotify', 'youtube', 'deezer', 'apple', 'soundcloud'];

// ---------- Sessions (en mémoire) ----------
const sessions = new Map();
const SESSION_TTL = 1000 * 60 * 60 * 12;

function getSession(req, res) {
  const cookies = Object.fromEntries(
    (req.headers.cookie || '').split(';').map(c => c.trim().split('=').map(decodeURIComponent)).filter(c => c[0])
  );
  let sid = cookies.sid;
  let s = sid && sessions.get(sid);
  if (!s) {
    sid = crypto.randomBytes(24).toString('hex');
    s = { tokens: {}, oauthStates: {}, jobs: new Map() };
    sessions.set(sid, s);
    const secure = process.env.BASE_URL.startsWith('https') ? '; Secure' : '';
    res.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL / 1000}${secure}`);
  }
  s.lastSeen = Date.now();
  return s;
}

setInterval(() => {
  const now = Date.now();
  for (const [sid, s] of sessions) if (now - s.lastSeen > SESSION_TTL) sessions.delete(sid);
}, 10 * 60 * 1000).unref();

// ---------- Utilitaires HTTP ----------
function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function redirect(res, url) {
  res.writeHead(302, { Location: url });
  res.end();
}

function readBody(req, limit = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('Requête trop volumineuse')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new Error('JSON invalide')); }
    });
    req.on('error', reject);
  });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const PUBLIC = path.join(__dirname, 'public');

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname);
  if (!path.extname(rel)) rel += '.html'; // /legal/cgu → /legal/cgu.html
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Page introuvable');
  }
  const type = MIME[path.extname(file)] || 'application/octet-stream';
  if (path.extname(file) === '.html') {
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    return res.end(site.render(fs.readFileSync(file, 'utf8')));
  }
  res.writeHead(200, { 'Content-Type': type });
  fs.createReadStream(file).pipe(res);
}

// ---------- Sécurité ----------
function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' https: data:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
  if (process.env.BASE_URL.startsWith('https')) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

// Limite simple : 120 requêtes par minute et par adresse IP.
const hits = new Map();
function rateLimited(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const now = Date.now();
  const h = hits.get(ip) || { count: 0, reset: now + 60000 };
  if (now > h.reset) { h.count = 0; h.reset = now + 60000; }
  h.count++;
  hits.set(ip, h);
  return h.count > 120;
}
setInterval(() => { const now = Date.now(); for (const [ip, h] of hits) if (now > h.reset) hits.delete(ip); }, 60000).unref();

function forgetSession(session) {
  if (session.tokens.youtube) youtube.revoke(session.tokens.youtube);
  for (const job of session.jobs.values()) job.cancelled = true;
  session.tokens = {};
  session.jobs = new Map();
}

// ---------- Transfert (tâche en arrière-plan) ----------
function summarizeTrack(t) {
  return { title: t.title, artists: t.artists, album: t.album, url: t.url };
}

async function runJob(job, session, target, tracks, playlistName, existingId) {
  try {
    let existing = new Set();
    let existingTracks = [];
    if (target.mode === 'connected' && existingId) {
      job.phase = 'Comparaison avec ta playlist…';
      const ex = await target.existingTracks(session, existingId);
      existing = ex.keys;
      existingTracks = ex.tracks;
      job.playlistId = existingId;
      job.playlistUrl = target.playlistUrl(existingId);
    } else if (target.mode === 'connected') {
      job.phase = 'Création de la playlist…';
      const created = await target.createPlaylist(
        session,
        playlistName,
        `Transférée avec ${site.siteInfo().siteName} le ${new Date().toLocaleDateString('fr-FR')}`
      );
      job.playlistUrl = created.url;
      job.playlistId = created.id;
    }

    let pending = [];
    const flush = async () => {
      if (pending.length) { await target.addTracks(session, job.playlistId, pending); pending = []; }
    };

    for (let i = 0; i < tracks.length; i++) {
      if (job.cancelled) { job.warning = 'Transfert arrêté.'; break; }
      const track = tracks[i];
      job.phase = `Recherche : ${track.artists?.[0] ? track.artists[0] + ' – ' : ''}${track.title}`;
      const row = { index: i, source: summarizeTrack(track) };

      // Déjà dans la playlist de destination ? On l'écarte sans aucune recherche (aucun quota dépensé).
      if (existingTracks.length) {
        const pre = pickBest(track, existingTracks);
        if (pre.status === 'found') {
          row.status = 'already';
          row.score = pre.score;
          row.match = { title: pre.candidate.title, artists: pre.candidate.artists };
          row.url = pre.candidate.url;
          row.searchUrl = target.fallbackUrl(track);
          job.skippedSearches = (job.skippedSearches || 0) + 1;
          job.results.push(row);
          job.done = i + 1;
          continue;
        }
      }

      try {
        if (track.deezerId && (target.id === 'spotify')) await deezer.enrichIsrc(track);
        const best = await target.findTrack(session, track);
        row.status = best.status;
        row.score = best.score;
        row.match = best.candidate && best.candidate.title ? { title: best.candidate.title, artists: best.candidate.artists } : null;
        row.url = best.candidate?.url || target.fallbackUrl(track);
        row.searchUrl = target.fallbackUrl(track);

        if (target.mode === 'connected' && best.status === 'found' && existing.has(target.keyOf(best.candidate))) {
          row.status = 'already';
        } else if (target.mode === 'connected' && best.status === 'found') {
          existing.add(target.keyOf(best.candidate)); // évite aussi les doublons dans la sélection
          existingTracks.push(best.candidate);         // un doublon plus loin sera écarté sans recherche
          if (target.addOneByOne) await target.addTracks(session, job.playlistId, [best.candidate]);
          else { pending.push(best.candidate); if (pending.length >= 100) await flush(); }
          row.added = true;
        }
      } catch (e) {
        if (e.quotaExceeded) {
          job.warning = e.message + ' Les titres restants sont listés avec un lien de recherche.';
          for (let j = i; j < tracks.length; j++) {
            job.results.push({ index: j, source: summarizeTrack(tracks[j]), status: 'skipped', url: target.fallbackUrl(tracks[j]), searchUrl: target.fallbackUrl(tracks[j]) });
          }
          job.done = tracks.length;
          break;
        }
        row.status = 'error';
        row.error = e.message;
        row.url = target.fallbackUrl(track);
        row.searchUrl = row.url;
      }
      job.results.push(row);
      job.done = i + 1;
    }
    await flush();
    job.status = 'done';
    job.phase = 'Terminé';
  } catch (e) {
    job.status = 'error';
    job.error = e.message;
  }
}

// ---------- Routes ----------
async function handle(req, res) {
  const url = new URL(req.url, process.env.BASE_URL);
  const p = url.pathname;
  securityHeaders(res);
  if ((p.startsWith('/api/') || p.startsWith('/auth/')) && rateLimited(req)) {
    return send(res, 429, { error: 'Trop de requêtes. Réessaie dans une minute.' });
  }
  const session = getSession(req, res);

  // OAuth : départ
  let m = p.match(/^\/auth\/(spotify|youtube)$/);
  if (m) {
    const provider = PROVIDERS[m[1]];
    if (!provider.isConfigured()) return redirect(res, `/?error=${encodeURIComponent(`${provider.name} n'est pas configuré sur ce serveur (voir README).`)}`);
    const state = crypto.randomBytes(16).toString('hex');
    session.oauthStates[state] = provider.id;
    return redirect(res, provider.authUrl(state));
  }

  // OAuth : retour
  m = p.match(/^\/callback\/(spotify|youtube)$/);
  if (m) {
    const provider = PROVIDERS[m[1]];
    const state = url.searchParams.get('state');
    if (url.searchParams.get('error')) {
      // Google renvoie access_denied quand on annule ou quand le compte n'est pas autorisé
      return redirect(res, provider.id === 'youtube' ? '/?restricted=youtube' : `/?error=${encodeURIComponent('Connexion annulée.')}`);
    }
    if (!state || session.oauthStates[state] !== provider.id) return redirect(res, `/?error=${encodeURIComponent('Session expirée, réessaie.')}`);
    delete session.oauthStates[state];
    try {
      session.tokens[provider.id] = await provider.exchangeCode(url.searchParams.get('code'));
      return redirect(res, `/?connected=${provider.id}`);
    } catch (e) {
      if (e.restricted) return redirect(res, `/?restricted=${provider.id}`);
      return redirect(res, `/?error=${encodeURIComponent(`Connexion à ${provider.name} impossible : ${e.message}`)}`);
    }
  }

  if (!p.startsWith('/api/')) return serveStatic(req, res, p);

  try {
    if (p === '/api/providers' && req.method === 'GET') {
      const info = site.siteInfo();
      const list = Object.values(PROVIDERS).map(pr => ({
        id: pr.id,
        name: pr.name,
        mode: pr.mode,
        configured: pr.isConfigured(),
        connected: Boolean(session.tokens[pr.id]),
        user: session.tokens[pr.id]?.user?.name || null,
        asSource: SOURCES.includes(pr.id),
        asTarget: TARGETS.includes(pr.id),
        publicSource: Boolean(pr.publicSource),
        secondsPerTrack: pr.secondsPerTrack || null,
        restricted: Boolean(info.restricted[pr.id]),
      }));
      return send(res, 200, { providers: list, siteName: info.siteName, contactEmail: info.contactEmail });
    }

    m = p.match(/^\/api\/logout\/(spotify|youtube)$/);
    if (m && req.method === 'POST') {
      if (m[1] === 'youtube') await youtube.revoke(session.tokens.youtube);
      delete session.tokens[m[1]];
      return send(res, 200, { ok: true });
    }

    // Supprime tout : jetons (révoqués chez Google), transferts et résultats.
    if (p === '/api/forget' && req.method === 'POST') {
      forgetSession(session);
      return send(res, 200, { ok: true });
    }

    if (p === '/api/playlists' && req.method === 'POST') {
      const body = await readBody(req);
      const provider = PROVIDERS[body.source];
      if (!provider || !SOURCES.includes(body.source)) return send(res, 400, { error: 'Source inconnue' });
      const playlists = await provider.listPlaylists(session, body.input);
      return send(res, 200, { playlists });
    }

    // Playlists de la destination dans lesquelles on peut ajouter des titres
    if (p === '/api/target-playlists' && req.method === 'POST') {
      const body = await readBody(req);
      const target = PROVIDERS[body.target];
      if (!target || target.mode !== 'connected') return send(res, 400, { error: 'Destination inconnue' });
      if (!session.tokens[target.id]) return send(res, 401, { error: `Connecte-toi d'abord à ${target.name}.` });
      const playlists = (await target.listPlaylists(session)).filter(pl => pl.id !== 'liked');
      return send(res, 200, { playlists });
    }

    if (p === '/api/tracks' && req.method === 'POST') {
      const body = await readBody(req);
      if (body.source === 'text') return send(res, 200, { tracks: parseText(body.text) });
      const provider = PROVIDERS[body.source];
      if (!provider || !SOURCES.includes(body.source)) return send(res, 400, { error: 'Source inconnue' });
      const tracks = await provider.getTracks(session, body.playlistId);
      return send(res, 200, { tracks });
    }

    if (p === '/api/transfer' && req.method === 'POST') {
      const body = await readBody(req);
      const target = PROVIDERS[body.target];
      if (!target || !TARGETS.includes(body.target)) return send(res, 400, { error: 'Destination inconnue' });
      if (target.mode === 'connected' && !session.tokens[target.id]) return send(res, 401, { error: `Connecte-toi d'abord à ${target.name}.` });
      const tracks = Array.isArray(body.tracks) ? body.tracks.slice(0, 5000) : [];
      if (!tracks.length) return send(res, 400, { error: 'Aucun titre à transférer.' });
      if ([...session.jobs.values()].some(j => j.status === 'running')) {
        return send(res, 409, { error: 'Un transfert est déjà en cours. Attends la fin ou arrête-le.' });
      }
      const job = {
        id: crypto.randomBytes(8).toString('hex'),
        status: 'running',
        target: target.id,
        targetName: target.name,
        mode: target.mode,
        playlistName: body.name || 'Playlist transférée',
        existing: Boolean(body.existingPlaylistId && target.mode === 'connected'),
        total: tracks.length,
        done: 0,
        results: [],
        phase: 'Démarrage…',
      };
      session.jobs.set(job.id, job);
      const existingId = target.mode === 'connected' && typeof body.existingPlaylistId === 'string' ? body.existingPlaylistId : null;
      runJob(job, session, target, tracks, job.playlistName, existingId);
      return send(res, 200, { jobId: job.id });
    }

    m = p.match(/^\/api\/jobs\/([a-f0-9]+)(\/cancel)?$/);
    if (m) {
      const job = session.jobs.get(m[1]);
      if (!job) return send(res, 404, { error: 'Transfert introuvable' });
      if (m[2] && req.method === 'POST') { job.cancelled = true; return send(res, 200, { ok: true }); }
      const since = Number(url.searchParams.get('since') || 0);
      const { results, ...rest } = job;
      return send(res, 200, { ...rest, results: results.slice(since) });
    }

    return send(res, 404, { error: 'Route inconnue' });
  } catch (e) {
    console.error(e);
    return send(res, e.status && e.status < 500 ? e.status : 500, { error: e.message || 'Erreur interne' });
  }
}

http.createServer((req, res) => {
  handle(req, res).catch(e => { console.error(e); if (!res.headersSent) send(res, 500, { error: 'Erreur interne' }); });
}).listen(PORT, HOST, () => {
  console.log(`\n🐼 ${site.siteInfo().siteName} prêt sur ${process.env.BASE_URL}`);
  console.log(`   Spotify       : ${spotify.isConfigured() ? 'configuré' : 'non configuré (SPOTIFY_CLIENT_ID manquant)'}`);
  console.log(`   YouTube Music : ${youtube.isConfigured() ? 'configuré' : 'non configuré (GOOGLE_CLIENT_ID manquant)'}`);
  console.log('   Deezer, Apple Music, SoundCloud : sans clé\n');
});
