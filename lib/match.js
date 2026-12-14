// Moteur de correspondance des morceaux entre plateformes.
// Toutes les plateformes ramènent leurs morceaux au même format :
// { title, artists: [..], album, durationMs, isrc }

const NOISE_IN_BRACKETS =
  /\s*[\(\[][^\)\]]*(remaster|version|edit|feat|ft\.|official|video|audio|lyric|explicit|clip|visuali[sz]er|hd|hq|4k|mono|stereo|deluxe|bonus)[^\)\]]*[\)\]]/gi;

const SUFFIX_NOISE =
  /\s+-\s+(\d{4}\s+)?(remaster(ed)?|single version|radio edit|album version|mono|stereo)(\s+\d{4})?.*$/i;

function stripAccents(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function baseNormalize(s) {
  return stripAccents(String(s || '').toLowerCase())
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9Ѐ-ӿ぀-ヿ一-鿿]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTitle(title) {
  let t = String(title || '');
  t = t.replace(NOISE_IN_BRACKETS, '');
  t = t.replace(SUFFIX_NOISE, '');
  t = t.replace(/\s+(feat\.?|ft\.?|featuring)\s+.*$/i, '');
  return baseNormalize(t);
}

function normalizeArtist(artist) {
  return baseNormalize(
    String(artist || '')
      .replace(/\s*-\s*topic$/i, '')
      .replace(/vevo$/i, '')
  );
}

function tokens(s) {
  return s.split(' ').filter(Boolean);
}

// Coefficient de Dice sur les mots, avec bonus si l'un contient l'autre.
function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = tokens(a);
  const tb = tokens(b);
  const setB = new Set(tb);
  let common = 0;
  for (const t of new Set(ta)) if (setB.has(t)) common++;
  const dice = (2 * common) / (new Set(ta).size + setB.size);
  const containment = (a.includes(b) || b.includes(a)) ? 0.9 : 0;
  return Math.max(dice, containment);
}

// Part des mots de `needle` présents dans `haystack` (utile pour les titres YouTube).
function coverage(needle, haystack) {
  const tn = [...new Set(tokens(needle))];
  if (!tn.length) return 0;
  const th = new Set(tokens(haystack));
  return tn.filter(t => th.has(t)).length / tn.length;
}

function durationScore(a, b) {
  if (!a || !b) return null;
  const diff = Math.abs(a - b) / 1000;
  if (diff <= 3) return 1;
  if (diff <= 10) return 0.75;
  if (diff <= 30) return 0.35;
  return 0;
}

// Score entre 0 et 1 entre un morceau source et un candidat.
function scoreCandidate(source, cand) {
  if (source.isrc && cand.isrc && source.isrc.toUpperCase() === cand.isrc.toUpperCase()) {
    return 1;
  }
  const st = normalizeTitle(source.title);
  const sArtists = (source.artists || []).map(normalizeArtist).filter(Boolean);
  let titleS;
  let artistS;

  if (cand.freeText) {
    // Candidat dont le titre mélange artiste et titre (ex. vidéos YouTube)
    const hay = baseNormalize(cand.freeText);
    titleS = Math.max(coverage(st, hay), similarity(st, normalizeTitle(cand.title)));
    artistS = sArtists.length ? Math.max(...sArtists.map(a => coverage(a, hay))) : 0.5;
  } else {
    titleS = similarity(st, normalizeTitle(cand.title));
    const cArtists = (cand.artists || []).map(normalizeArtist).filter(Boolean);
    if (!sArtists.length || !cArtists.length) {
      artistS = 0.5;
    } else {
      artistS = 0;
      for (const a of sArtists) for (const b of cArtists) artistS = Math.max(artistS, similarity(a, b));
      // Bonus : l'artiste principal apparaît dans la chaîne complète des artistes du candidat
      const joined = cArtists.join(' ');
      artistS = Math.max(artistS, coverage(sArtists[0], joined) * 0.95);
    }
  }

  const d = durationScore(source.durationMs, cand.durationMs);
  let score;
  if (d === null) score = 0.6 * titleS + 0.4 * artistS;
  else score = 0.5 * titleS + 0.35 * artistS + 0.15 * d;

  // Un titre très différent ne doit jamais passer, même avec le bon artiste.
  if (titleS < 0.5) score = Math.min(score, 0.45);
  return Math.round(score * 1000) / 1000;
}

const THRESHOLD_OK = 0.72;
const THRESHOLD_UNSURE = 0.55;

function pickBest(source, candidates) {
  let best = null;
  for (const c of candidates || []) {
    const s = scoreCandidate(source, c);
    if (!best || s > best.score) best = { candidate: c, score: s };
  }
  if (!best) return { status: 'not_found', score: 0, candidate: null };
  const status = best.score >= THRESHOLD_OK ? 'found' : best.score >= THRESHOLD_UNSURE ? 'unsure' : 'not_found';
  return { status, score: best.score, candidate: status === 'not_found' ? null : best.candidate };
}

// Requête de recherche "propre" pour les moteurs de recherche des plateformes.
function searchQuery(track) {
  const artist = (track.artists || [])[0] || '';
  const title = String(track.title || '')
    .replace(NOISE_IN_BRACKETS, '')
    .replace(SUFFIX_NOISE, '')
    .trim();
  return `${artist} ${title}`.trim();
}

module.exports = {
  normalizeTitle,
  normalizeArtist,
  similarity,
  scoreCandidate,
  pickBest,
  searchQuery,
  THRESHOLD_OK,
  THRESHOLD_UNSURE,
};
