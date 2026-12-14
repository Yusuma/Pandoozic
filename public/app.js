// Interface de Playlist Transfer (JavaScript sans framework).
const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];

// Pastilles aux couleurs pastel de chaque plateforme
const LOOK = {
  spotify: { bg: '#cff5dc', fg: '#1f7a43', letter: 'S' },
  youtube: { bg: '#ffe0e3', fg: '#c4304a', letter: '▶' },
  deezer: { bg: '#eedcff', fg: '#7a3fc6', letter: 'D' },
  apple: { bg: '#ffe0ea', fg: '#c2336a', letter: 'A' },
  soundcloud: { bg: '#ffe4d1', fg: '#c25a12', letter: 'SC' },
  text: { bg: '#ece8f3', fg: '#3a3347', letter: 'T' },
};

const state = {
  providers: [],
  siteName: 'Pandoozic',
  contactEmail: null,
  source: null,
  sourceInput: '',
  playlists: [],
  playlist: null,
  tracks: [],
  checked: new Set(),
  name: '',
  target: null,
  dest: 'new',            // 'new' ou 'existing'
  destPlaylist: null,     // { id, name } si playlist existante
  targetPlaylists: {},    // cache des playlists de chaque destination
  job: null,
  results: [],
  filter: 'all',
};

// ---------- Utilitaires ----------
async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function flash(msg, ok = false, html = false) {
  const el = $('#flash');
  if (!msg) { el.hidden = true; return; }
  if (html) el.innerHTML = msg; else el.textContent = msg;
  el.className = 'flash' + (ok === true ? ' ok' : ok === 'warn' ? ' warn' : '');
  el.hidden = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Navigation entre les étapes : on peut revenir à toute étape déjà atteinte.
let currentStep = 1;
let maxStep = 1;
function goto(step) {
  currentStep = step;
  if (step === 1) maxStep = Math.max(maxStep, 1);
  maxStep = Math.max(maxStep, step);
  for (let i = 1; i <= 4; i++) $(`#step-${i}`).hidden = i !== step;
  renderSteps();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function canReach(n) {
  if (n > maxStep) return false;
  if (n === 2) return state.playlists.length > 0 || state.tracks.length > 0;
  if (n === 3) return state.tracks.length > 0;
  if (n === 4) return Boolean(state.job);
  return true;
}
function renderSteps() {
  $$('#steps li').forEach(li => {
    const n = Number(li.dataset.step);
    const reachable = n !== currentStep && canReach(n) && !(state.job?.status === 'running' && n !== 4);
    li.className = (n === currentStep ? 'active' : '') + (reachable ? ' reachable' : '');
    li.title = reachable ? `Revenir à l'étape ${n}` : '';
  });
}
$('#steps').addEventListener('click', e => {
  const li = e.target.closest('li.reachable');
  if (!li) return;
  const n = Number(li.dataset.step);
  goto(n);
  if (n === 3) renderTargets();
});

const provider = id => state.providers.find(p => p.id === id);

// Explication affichée quand une plateforme n'accepte que les comptes autorisés.
function restrictedText(p, as) {
  const ask = state.contactEmail
    ? ` Pour demander l'accès, écris à <a href="mailto:${esc(state.contactEmail)}">${esc(state.contactEmail)}</a>.`
    : '';
  const alt = as === 'source'
    ? 'Sinon, utilise « Texte ou CSV » en collant la liste de tes titres (une ligne « Artiste - Titre » par morceau).'
    : 'Sinon, choisis Deezer, Apple Music ou SoundCloud : ils fonctionnent pour tout le monde.';
  return `<p><b>${esc(p.name)} est en accès limité.</b> Les règles de ${esc(p.name)} réservent pour l'instant la connexion aux comptes ajoutés par l'administrateur de ${esc(state.siteName)}.${ask}</p><p>${alt}</p>`;
}

function tile({ id, name, sub, badge, badgeClass, selected, disabled }) {
  const look = LOOK[id];
  return `<button class="tile${selected ? ' selected' : ''}${disabled ? ' disabled' : ''}" data-id="${id}" ${disabled ? 'aria-disabled="true"' : ''}>
    ${badge ? `<span class="badge ${badgeClass || ''}">${esc(badge)}</span>` : ''}
    <div class="dot" style="background:${look.bg};color:${look.fg}">${look.letter}</div>
    <div class="name">${esc(name)}</div>
    <div class="sub">${esc(sub)}</div>
  </button>`;
}

// Garde l'avancement pendant la redirection vers Spotify / Google
function saveDraft() {
  sessionStorage.setItem('draft', JSON.stringify({
    source: state.source, sourceInput: state.sourceInput, playlist: state.playlist,
    tracks: state.tracks, checked: [...state.checked], name: state.name, target: state.target,
  }));
}
function loadDraft() {
  try {
    const d = JSON.parse(sessionStorage.getItem('draft') || 'null');
    sessionStorage.removeItem('draft');
    return d;
  } catch { return null; }
}

// ---------- Étape 1 : source ----------
function renderSources() {
  const items = state.providers.filter(p => p.asSource).map(p => {
    if (p.mode === 'connected') {
      return tile({
        id: p.id, name: p.name,
        sub: p.connected ? `Connecté : ${p.user}` : p.configured ? 'Connexion à ton compte' : 'Non configuré sur ce serveur',
        badge: p.connected ? 'connecté' : p.restricted && p.configured ? 'accès limité' : null,
        badgeClass: p.connected ? 'ok' : 'limited',
        selected: state.source === p.id, disabled: !p.configured,
      });
    }
    return tile({ id: p.id, name: p.name, sub: 'Playlist publique, sans connexion', selected: state.source === p.id });
  });
  items.push(tile({ id: 'text', name: 'Texte ou CSV', sub: 'Apple Music, SoundCloud, une liste…', selected: state.source === 'text' }));
  $('#source-grid').innerHTML = items.join('');
}

function renderSourceExtra() {
  const box = $('#source-extra');
  const p = provider(state.source);
  if (state.source === 'text') {
    box.hidden = false;
    box.innerHTML = `
      <label class="field-label" for="text-input">Colle ta liste (une ligne « Artiste - Titre », ou un CSV avec en-têtes)</label>
      <textarea id="text-input" placeholder="Daft Punk - Get Lucky&#10;Angèle - Balance ton quoi&#10;Stromae - Alors on danse">${esc(state.sourceInput)}</textarea>
      <div class="row"><div class="hint">Astuce : depuis Apple Music, sélectionne les titres d'une playlist, copie-les (⌘C) et colle-les ici.</div>
      <button class="primary" id="text-go">Continuer →</button></div>`;
    $('#text-go').onclick = async () => {
      state.sourceInput = $('#text-input').value;
      try {
        const { tracks } = await api('/api/tracks', { source: 'text', text: state.sourceInput });
        if (!tracks.length) return flash('Aucun titre reconnu dans le texte.');
        state.playlists = [];
        state.playlist = { id: 'text', name: 'Ma playlist' };
        showTracks(tracks);
        goto(2);
        $('#playlists-lead').textContent = `${tracks.length} titres lus depuis ton texte.`;
        $('#playlists').innerHTML = '';
      } catch (e) { flash(e.message); }
    };
  } else if (p && p.publicSource) {
    box.hidden = false;
    box.innerHTML = `
      <label class="field-label" for="deezer-input">Lien de la playlist ou de ton profil Deezer</label>
      <div class="row" style="margin-top:0"><input id="deezer-input" type="text" placeholder="https://www.deezer.com/fr/playlist/1234567890" value="${esc(state.sourceInput)}">
      <button class="primary" id="deezer-go">Continuer →</button></div>
      <p class="hint">Dans Deezer : … › Partager › Copier le lien. La playlist doit être publique.</p>`;
    $('#deezer-go').onclick = () => { state.sourceInput = $('#deezer-input').value; loadPlaylists(); };
  } else if (p && !p.connected && p.restricted) {
    box.hidden = false;
    box.innerHTML = `<div class="restricted">${restrictedText(p, 'source')}
      <div class="row"><button class="secondary" id="use-text">Utiliser « Texte ou CSV »</button>
      <a class="primary" href="/auth/${p.id}" id="login-src">J'ai un accès : me connecter</a></div></div>`;
    $('#use-text').onclick = () => { state.source = 'text'; renderSources(); renderSourceExtra(); };
    $('#login-src').onclick = () => saveDraft();
  } else if (p && !p.connected) {
    box.hidden = false;
    box.innerHTML = `<div class="row" style="margin-top:0"><div>Connecte ton compte ${esc(p.name)} pour voir tes playlists.</div>
      <a class="primary" href="/auth/${p.id}" id="login-src">Se connecter à ${esc(p.name)}</a></div>`;
    $('#login-src').onclick = () => saveDraft();
  } else if (p) {
    box.hidden = false;
    box.innerHTML = `<div class="row" style="margin-top:0"><div>Connecté en tant que <b>${esc(p.user)}</b>.</div>
      <button class="secondary" id="logout-src">Se déconnecter</button><button class="primary" id="src-go">Voir mes playlists →</button></div>`;
    $('#src-go').onclick = loadPlaylists;
    $('#logout-src').onclick = async () => { await api(`/api/logout/${p.id}`, {}); await refreshProviders(); renderSources(); renderSourceExtra(); };
  } else box.hidden = true;
}

$('#source-grid').addEventListener('click', e => {
  const t = e.target.closest('.tile');
  if (!t || t.classList.contains('disabled')) return;
  if (state.source !== t.dataset.id) {
    // Nouvelle source : on repart de zéro pour les étapes suivantes
    state.sourceInput = '';
    state.playlists = [];
    state.tracks = [];
    state.job = null;
    maxStep = 1;
    renderSteps();
  }
  state.source = t.dataset.id;
  flash('');
  renderSources();
  renderSourceExtra();
});

// ---------- Étape 2 : playlists et titres ----------
async function loadPlaylists() {
  flash('');
  goto(2);
  $('#tracks-box').hidden = true;
  $('#playlists-lead').textContent = 'Chargement de tes playlists…';
  $('#playlists').innerHTML = '';
  try {
    const { playlists } = await api('/api/playlists', { source: state.source, input: state.sourceInput });
    state.playlists = playlists;
    $('#playlists-lead').textContent = playlists.length ? `${playlists.length} playlist(s) trouvée(s). Choisis celle à transférer.` : 'Aucune playlist trouvée.';
    $('#playlists').innerHTML = playlists.map(p => `
      <button class="pl" data-id="${esc(p.id)}">
        ${p.image ? `<img src="${esc(p.image)}" alt="">` : '<div class="ph"></div>'}
        <div><div>${esc(p.name)}</div><div class="meta">${p.count ?? '?'} titres</div></div>
      </button>`).join('');
    if (playlists.length === 1) selectPlaylist(playlists[0].id);
  } catch (e) {
    goto(1);
    flash(e.message);
  }
}

$('#playlists').addEventListener('click', e => {
  const b = e.target.closest('.pl');
  if (b) selectPlaylist(b.dataset.id);
});

async function selectPlaylist(id) {
  state.playlist = state.playlists.find(p => p.id === id);
  $$('.pl').forEach(el => el.classList.toggle('selected', el.dataset.id === id));
  $('#tracks-box').hidden = false;
  $('#tracks').innerHTML = '<li>Chargement des titres…</li>';
  try {
    const { tracks } = await api('/api/tracks', { source: state.source, playlistId: id });
    showTracks(tracks);
  } catch (e) { flash(e.message); }
}

function showTracks(tracks, checked) {
  state.tracks = tracks;
  state.checked = new Set(checked || tracks.map((_, i) => i));
  if (!checked) state.name = state.playlist?.name || 'Ma playlist';
  $('#tracks-box').hidden = false;
  $('#track-filter').value = '';
  const src = provider(state.source);
  const attr = $('#attribution');
  attr.hidden = !src;
  if (src) attr.textContent = `Informations des titres fournies par ${src.name}. Clique sur un titre pour l'ouvrir sur ${src.name}.`;
  $('#tracks').innerHTML = tracks.map((t, i) => `
    <li data-search="${esc(`${t.title} ${(t.artists || []).join(' ')}`.toLowerCase())}"><label><input type="checkbox" data-i="${i}" ${state.checked.has(i) ? 'checked' : ''}>
    <span class="num">${i + 1}</span>
    <span>${t.url ? `<a class="src" href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.title)}</a>` : esc(t.title)} <span class="artist">— ${esc((t.artists || []).join(', ') || 'artiste inconnu')}</span></span></label></li>`).join('');
  updateCount();
}

// Titres visibles (en tenant compte de la recherche)
function visibleRows() {
  return $$('#tracks li').filter(li => !li.hidden);
}

function updateCount() {
  $('#tracks-count').textContent = `${state.checked.size} titre${state.checked.size > 1 ? 's' : ''} sélectionné${state.checked.size > 1 ? 's' : ''} sur ${state.tracks.length}`;
  $('#to-step-3').disabled = state.checked.size === 0;
  const boxes = visibleRows().map(li => li.querySelector('input'));
  const on = boxes.filter(b => b.checked).length;
  const all = $('#select-all');
  all.checked = boxes.length > 0 && on === boxes.length;
  all.indeterminate = on > 0 && on < boxes.length;
  const filtered = $('#track-filter').value.trim();
  $('#select-all-label').textContent = filtered ? `Tout sélectionner (${boxes.length} résultat${boxes.length > 1 ? 's' : ''})` : 'Tout sélectionner';
}

function setRows(rows, value) {
  for (const li of rows) {
    const box = li.querySelector('input');
    const i = Number(box.dataset.i);
    box.checked = typeof value === 'function' ? value(box.checked) : value;
    box.checked ? state.checked.add(i) : state.checked.delete(i);
  }
  updateCount();
}

$('#tracks').addEventListener('change', e => {
  const i = Number(e.target.dataset.i);
  e.target.checked ? state.checked.add(i) : state.checked.delete(i);
  updateCount();
});
$('#select-all').onchange = e => setRows(visibleRows(), e.target.checked);
$('#invert-sel').onclick = () => setRows(visibleRows(), v => !v);
$('#track-filter').oninput = e => {
  const q = e.target.value.trim().toLowerCase();
  $$('#tracks li').forEach(li => { li.hidden = q && !li.dataset.search.includes(q); });
  updateCount();
};
$('#to-step-3').onclick = () => { goto(3); renderTargets(); };

// ---------- Étape 3 : destination ----------
// Choix : nouvelle playlist ou playlist existante
function renderDest() {
  const p = provider(state.target);
  const box = $('#dest-box');
  const n = state.checked.size;
  $('#selection-summary').innerHTML = `🎵 <b>${n} titre${n > 1 ? 's' : ''}</b> à transférer · <button class="link-btn" id="edit-selection">Modifier la sélection</button>`;
  $('#edit-selection').onclick = () => goto(2);
  if (!p || (p.mode === 'connected' && !p.connected)) { box.hidden = true; return; }
  box.hidden = false;
  const connected = p.mode === 'connected';
  $('#dest-choices').hidden = !connected;
  if (!connected) state.dest = 'new';
  $$('input[name=dest]').forEach(r => { r.checked = r.value === state.dest; });
  $$('.choice').forEach(c => c.classList.toggle('on', c.querySelector('input').checked));
  $('#dest-new').hidden = state.dest !== 'new';
  $('#dest-existing').hidden = state.dest !== 'existing';
  $('#playlist-name-label').textContent = connected
    ? 'Nom de la nouvelle playlist'
    : `Nom de ta playlist sur ${p.name} (pour t'y retrouver dans les résultats)`;
  $('#playlist-name').value = state.name || 'Ma playlist';
  if (state.dest === 'existing') loadTargetPlaylists(p);
}

async function loadTargetPlaylists(p) {
  const list = $('#existing-list');
  const render = playlists => {
    $('#existing-hint').textContent = playlists.length
      ? `Choisis la playlist ${p.name} à compléter :`
      : `Aucune playlist ${p.name} trouvée. Crée plutôt une nouvelle playlist.`;
    list.innerHTML = playlists.map(pl => `
      <button class="pl${state.destPlaylist?.id === pl.id ? ' selected' : ''}" data-id="${esc(pl.id)}" data-name="${esc(pl.name)}">
        ${pl.image ? `<img src="${esc(pl.image)}" alt="">` : '<div class="ph"></div>'}
        <div><div>${esc(pl.name)}</div><div class="meta">${pl.count ?? '?'} titres</div></div>
      </button>`).join('');
  };
  if (state.targetPlaylists[p.id]) return render(state.targetPlaylists[p.id]);
  $('#existing-hint').textContent = 'Chargement de tes playlists…';
  list.innerHTML = '';
  try {
    const { playlists } = await api('/api/target-playlists', { target: p.id });
    state.targetPlaylists[p.id] = playlists;
    if (state.target === p.id && state.dest === 'existing') render(playlists);
  } catch (e) { $('#existing-hint').textContent = e.message; }
}

$('#dest-choices').addEventListener('change', e => {
  if (e.target.name !== 'dest') return;
  state.dest = e.target.value;
  renderTargetNote();
});
$('#playlist-name').oninput = e => { state.name = e.target.value; };
$('#existing-list').addEventListener('click', e => {
  const b = e.target.closest('.pl');
  if (!b) return;
  state.destPlaylist = { id: b.dataset.id, name: b.dataset.name };
  $$('#existing-list .pl').forEach(x => x.classList.toggle('selected', x === b));
  renderTargetNote();
});

function renderTargets() {
  $('#target-grid').innerHTML = state.providers.filter(p => p.asTarget).map(p => {
    if (p.mode === 'connected') {
      return tile({
        id: p.id, name: p.name,
        sub: !p.configured ? 'Non configuré sur ce serveur' : p.connected ? `Connecté : ${p.user}` : 'Création automatique',
        badge: p.restricted && !p.connected ? 'accès limité' : 'auto',
        badgeClass: p.restricted && !p.connected ? 'limited' : 'ok',
        selected: state.target === p.id, disabled: !p.configured,
      });
    }
    return tile({ id: p.id, name: p.name, sub: 'Liste de liens à ajouter', badge: 'liens', badgeClass: 'links', selected: state.target === p.id });
  }).join('');
  renderTargetNote();
}

function renderTargetNote() {
  const p = provider(state.target);
  const note = $('#target-note');
  const n = state.checked.size;
  const btn = $('#start');
  btn.disabled = !p;
  if (!p) { note.hidden = true; return; }
  let html = '';
  if (p.id === state.source) html += 'La source et la destination sont identiques : ça créera une copie de la playlist.<br>';
  if (p.mode === 'connected' && !p.connected) {
    html += p.restricted
      ? `${restrictedText(p, 'target')}<a class="link-btn" href="/auth/${p.id}" id="login-target">J'ai un accès : me connecter →</a>`
      : `Connecte ton compte ${esc(p.name)} pour créer la playlist. <a class="link-btn" href="/auth/${p.id}" id="login-target">Se connecter →</a>`;
    btn.disabled = true;
  }
  if (p.id === 'youtube') html += `${html ? '<br>' : ''}⚠️ Le quota gratuit de YouTube permet d'ajouter environ 60 titres par jour. Au-delà, les titres restants te seront donnés en liens.`;
  if (p.id === 'apple') html += `Apple limite les recherches à environ 20 par minute : compte environ ${Math.ceil((n * (p.secondsPerTrack || 3)) / 60)} min pour ${n} titres.`;
  if (p.id === 'soundcloud') html += 'Sans clé d\'API SoundCloud, chaque titre est donné sous forme de lien de recherche précis : il suffit de choisir le bon résultat.';
  if (p.id === 'deezer') html += 'Deezer n\'autorise plus la création de playlists par des apps : tu obtiendras un lien direct vers chaque titre trouvé.';
  note.innerHTML = html;
  note.hidden = !html;
  note.className = 'note' + (p.restricted && !p.connected && p.mode === 'connected' ? ' warn' : '');
  renderDest();
  if (p.mode === 'connected' && state.dest === 'existing' && !state.destPlaylist) btn.disabled = true;
  const login = $('#login-target');
  if (login) login.onclick = () => saveDraft();
}

$('#target-grid').addEventListener('click', e => {
  const t = e.target.closest('.tile');
  if (!t || t.classList.contains('disabled')) return;
  if (state.target !== t.dataset.id) state.destPlaylist = null;
  state.target = t.dataset.id;
  renderTargets();
});

$('#start').onclick = async () => {
  const tracks = state.tracks.filter((_, i) => state.checked.has(i));
  const p = provider(state.target);
  const toExisting = p.mode === 'connected' && state.dest === 'existing' && state.destPlaylist;
  try {
    const { jobId } = await api('/api/transfer', {
      target: state.target,
      name: toExisting ? state.destPlaylist.name : ((state.name || '').trim() || 'Ma playlist'),
      existingPlaylistId: toExisting ? state.destPlaylist.id : undefined,
      tracks,
    });
    state.job = { id: jobId };
    state.results = [];
    state.filter = 'all';
    goto(4);
    $('#results').innerHTML = '';
    $('#summary').innerHTML = '';
    $('#job-warning').hidden = true;
    $('#result-actions').hidden = false;
    $('#cancel').hidden = false;
    $('#restart').hidden = true;
    $('#open-playlist').hidden = true;
    $$('#filters button').forEach(b => b.classList.toggle('on', b.dataset.filter === 'all'));
    poll();
  } catch (e) { flash(e.message); }
};

// ---------- Étape 4 : progression et résultats ----------
const doneKey = () => `done:${state.job.id}`;
function doneSet() { try { return new Set(JSON.parse(localStorage.getItem(doneKey()) || '[]')); } catch { return new Set(); } }
function saveDone(set) { try { localStorage.setItem(doneKey(), JSON.stringify([...set])); } catch { /* stockage indisponible */ } }

async function poll() {
  try {
    const job = await api(`/api/jobs/${state.job.id}?since=${state.results.length}`);
    state.job = { ...job, results: undefined };
    state.results.push(...job.results);
    renderJob();
    if (job.status === 'running') setTimeout(poll, 1000);
  } catch (e) { flash(e.message); }
}

const STATUS = {
  found: ['✓', 'Trouvé'],
  unsure: ['?', 'À vérifier'],
  not_found: ['✕', 'Introuvable'],
  error: ['!', 'Erreur'],
  skipped: ['…', 'Non traité'],
  search_link: ['⌕', 'Lien de recherche'],
  already: ['＝', 'Déjà dans la playlist'],
};

function renderJob() {
  const job = state.job;
  const links = job.mode === 'links';
  const pct = job.total ? Math.round((job.done / job.total) * 100) : 0;
  const panda = $('#job-panda');
  const running = job.status === 'running';
  panda.src = running || job.status === 'error' ? '/panda.svg' : '/panda-happy.svg';
  panda.classList.toggle('groove', running);
  $('#back-4').hidden = running;
  renderSteps();
  $('#bar').style.width = pct + '%';
  $('#phase').textContent = job.status === 'running' ? `${job.done} / ${job.total} — ${job.phase || ''}` : '';
  $('#job-title').textContent = job.status === 'running'
    ? `Transfert vers ${job.targetName}…`
    : job.status === 'error' ? 'Le transfert a échoué' : `« ${job.playlistName} » vers ${job.targetName} : terminé`;
  if (job.error) flash(job.error);
  if (job.warning) { $('#job-warning').hidden = false; $('#job-warning').textContent = job.warning; }

  if (job.playlistUrl) { $('#open-playlist').href = job.playlistUrl; $('#open-playlist').hidden = false; }
  if (job.status !== 'running') { $('#cancel').hidden = true; $('#restart').hidden = false; }

  const count = s => state.results.filter(r => r.status === s).length;
  const added = state.results.filter(r => r.added).length;
  const pills = [];
  if (!links) pills.push(`<span class="pill added">${added} ajouté${added > 1 ? 's' : ''} à la playlist</span>`);
  if (count('already')) pills.push(`<span class="pill found">${count('already')} déjà présent${count('already') > 1 ? 's' : ''}</span>`);
  if (job.target === 'youtube' && job.skippedSearches) {
    pills.push(`<span class="pill added">≈ ${(job.skippedSearches * 100).toLocaleString('fr-FR')} unités de quota économisées</span>`);
  }
  if (job.target === 'soundcloud') pills.push(`<span class="pill unsure">${count('search_link')} liens de recherche</span>`);
  else pills.push(`<span class="pill found">${count('found')} trouvé${count('found') > 1 ? 's' : ''}</span>`);
  if (count('unsure')) pills.push(`<span class="pill unsure">${count('unsure')} à vérifier</span>`);
  const nf = count('not_found') + count('error') + count('skipped');
  if (nf) pills.push(`<span class="pill not_found">${nf} introuvable${nf > 1 ? 's' : ''}</span>`);
  $('#summary').innerHTML = pills.join('');

  renderRecap();
  $('#links-hint').hidden = !links;
  $$('#filters .only-auto').forEach(b => { b.hidden = links; });
  $('#filters').hidden = job.target === 'soundcloud';
  renderResults();
}

// Récapitulatif : ce qui a été ajouté, ce qui était déjà là, ce qui n'a pas été ajouté.
const REASON = {
  not_found: 'introuvable',
  unsure: 'à vérifier',
  error: 'erreur',
  skipped: 'quota du jour atteint',
};
function renderRecap() {
  const job = state.job;
  const box = $('#recap');
  if (job.mode === 'links' || job.status === 'running' && !state.results.length) { box.hidden = true; return; }
  const added = state.results.filter(r => r.added);
  const already = state.results.filter(r => r.status === 'already');
  const missing = state.results.filter(r => !r.added && r.status !== 'already');
  const line = r => `<li>${esc(r.source.title)} <span class="a">— ${esc((r.source.artists || []).join(', '))}</span>${REASON[r.status] ? ` <em>(${REASON[r.status]})</em>` : ''}</li>`;
  const col = (cls, rows, label, empty) => `
    <details class="recap-col ${cls}"${rows.length && rows.length <= 8 ? ' open' : ''}>
      <summary><b>${rows.length}</b> ${label}</summary>
      ${rows.length ? `<ul>${rows.map(line).join('')}</ul>` : `<p class="a">${empty}</p>`}
    </details>`;
  const where = job.existing ? `ta playlist « ${esc(job.playlistName)} »` : `la nouvelle playlist « ${esc(job.playlistName)} »`;
  let intro;
  if (job.status === 'running') intro = `Pandoo compare et ajoute les titres dans ${where}…`;
  else if (job.existing) {
    intro = already.length
      ? `J'ai comparé ta sélection avec ${where} : <b>${already.length} titre${already.length > 1 ? 's étaient' : ' était'} déjà dedans</b>, je ne les ai pas ajoutés en double.`
      : `J'ai comparé ta sélection avec ${where} : aucun titre n'y était déjà.`;
  } else {
    intro = `Voici ce qui se trouve maintenant dans ${where}.`;
    if (already.length) intro += ` ${already.length} doublon${already.length > 1 ? 's' : ''} de ta sélection n'${already.length > 1 ? 'ont' : 'a'} été ajouté${already.length > 1 ? 's' : ''} qu'une fois.`;
  }
  box.hidden = false;
  box.innerHTML = `
    <div class="recap-head"><img src="/panda-happy.svg" alt=""><p>${intro}</p></div>
    <div class="recap-grid">
      ${col('added', added, `ajouté${added.length > 1 ? 's' : ''}`, 'Aucun titre ajouté.')}
      ${col('already', already, job.existing ? 'déjà dans la playlist' : 'doublons écartés', job.existing ? 'Aucun titre en commun.' : 'Aucun doublon.')}
      ${col('missing', missing, `non ajouté${missing.length > 1 ? 's' : ''}`, 'Rien à signaler.')}
    </div>
    ${missing.length && job.status !== 'running' ? '<p class="hint">Pour les titres non ajoutés, utilise le filtre « Introuvables » ou « À vérifier » ci-dessous : chaque titre a un lien de recherche.</p>' : ''}`;
}

function renderResults() {
  const links = state.job.mode === 'links';
  const done = doneSet();
  const f = state.filter;
  const rows = state.results.filter(r =>
    f === 'all' || r.status === f
    || (f === 'added' && r.added)
    || (f === 'found' && r.status === 'already')
    || (f === 'not_found' && ['not_found', 'error', 'skipped'].includes(r.status)));
  $('#results').innerHTML = rows.map(r => {
    const [icon, label] = STATUS[r.status] || ['?', r.status];
    const tag = links ? '' : r.added ? '<span class="tag added">Ajouté</span>'
      : r.status === 'already' ? '<span class="tag already">Déjà dans la playlist</span>'
      : '<span class="tag missing">Non ajouté</span>';
    const match = tag + (r.match ? `<div class="t">${esc(r.match.title)}</div><div class="a">${esc((r.match.artists || []).join(', '))}</div>`
      : `<div class="a">${r.status === 'search_link' ? 'Recherche sur ' + esc(state.job.targetName) : 'Pas de correspondance sûre'}</div>`);
    const openLabel = links
      ? (r.status === 'found' || r.status === 'unsure' ? 'Ouvrir le titre ↗' : 'Rechercher ↗')
      : (r.added || r.status === 'already' ? '' : 'Rechercher ↗');
    const href = links ? r.url : r.searchUrl;
    return `<tr class="${links && done.has(r.index) ? 'checked' : ''}">
      <td><span class="status ${r.status}" title="${esc(label)}">${icon}</span></td>
      <td><div class="t">${r.source.url ? `<a class="src" href="${esc(r.source.url)}" target="_blank" rel="noopener">${esc(r.source.title)}</a>` : esc(r.source.title)}</div><div class="a">${esc((r.source.artists || []).join(', '))}</div></td>
      <td>${match}</td>
      <td><div class="cell-actions">
        ${openLabel && href ? `<a class="open" href="${esc(href)}" target="_blank" rel="noopener">${openLabel}</a>` : ''}
        ${links ? `<input type="checkbox" title="Ajouté" data-done="${r.index}" ${done.has(r.index) ? 'checked' : ''}>` : ''}
      </div></td></tr>`;
  }).join('');
}

$('#results').addEventListener('change', e => {
  const i = e.target.dataset.done;
  if (i === undefined) return;
  const set = doneSet();
  e.target.checked ? set.add(Number(i)) : set.delete(Number(i));
  saveDone(set);
  e.target.closest('tr').classList.toggle('checked', e.target.checked);
});

$('#filters').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  state.filter = b.dataset.filter;
  $$('#filters button').forEach(x => x.classList.toggle('on', x === b));
  renderResults();
});

$('#export-csv').onclick = () => {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Titre', 'Artiste', 'Statut', 'Correspondance', 'Artiste correspondance', 'Lien'].map(q).join(',')];
  for (const r of state.results) {
    lines.push([r.source.title, (r.source.artists || []).join(', '), (STATUS[r.status] || [])[1] || r.status,
      r.match?.title, (r.match?.artists || []).join(', '), r.url].map(q).join(','));
  }
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(state.job.playlistName || 'playlist').replace(/[^\w\- ]+/g, '')} - ${state.job.targetName}.csv`;
  a.click();
};

$('#copy-links').onclick = async () => {
  const text = state.results.map(r => `${(r.source.artists || [])[0] || ''} - ${r.source.title}\t${r.url}`).join('\n');
  try { await navigator.clipboard.writeText(text); flash('Liens copiés dans le presse-papiers.', true); }
  catch { flash('Impossible de copier automatiquement.'); }
};

$('#cancel').onclick = () => api(`/api/jobs/${state.job.id}/cancel`, {}).catch(() => {});
$('#restart').onclick = () => { flash(''); state.target = null; goto(3); renderTargets(); };
$$('[data-goto]').forEach(b => b.onclick = () => goto(Number(b.dataset.goto)));
$('#back-4').onclick = () => { flash(''); goto(3); renderTargets(); };

// ---------- Démarrage ----------
async function refreshProviders() {
  const { providers, siteName, contactEmail } = await api('/api/providers');
  state.providers = providers;
  state.siteName = siteName;
  state.contactEmail = contactEmail;
}

// Acceptation des CGU et de la politique de confidentialité (exigé avant toute utilisation)
const CONSENT_KEY = 'legal-accepted-2026-12-14';
let consentInMemory = false;
function hasConsent() { try { return consentInMemory || localStorage.getItem(CONSENT_KEY) === '1'; } catch { return consentInMemory; } }
function showConsent() {
  if (hasConsent()) return;
  $('#consent').hidden = false;
  $('#consent-check').onchange = e => { $('#consent-ok').disabled = !e.target.checked; };
  $('#consent-ok').onclick = () => {
    consentInMemory = true;
    try { localStorage.setItem(CONSENT_KEY, '1'); } catch { /* stockage indisponible */ }
    $('#consent').hidden = true;
  };
}

$('#forget').onclick = async () => {
  if (!confirm('Déconnecter tous tes comptes et effacer tes transferts et ta progression ?')) return;
  try {
    await api('/api/forget', {});
    try {
      Object.keys(localStorage).filter(k => k.startsWith('done:')).forEach(k => localStorage.removeItem(k));
      sessionStorage.clear();
    } catch { /* stockage indisponible */ }
    location.href = '/?forgotten=1';
  } catch (e) { flash(e.message); }
};

(async function init() {
  await refreshProviders();
  showConsent();
  const params = new URLSearchParams(location.search);
  if (params.get('error')) flash(params.get('error'));
  if (params.get('forgotten')) flash('Tes comptes sont déconnectés et tes données effacées.', true);
  const restricted = provider(params.get('restricted'));
  if (restricted) {
    flash(`${restricted.id === 'youtube' ? 'La connexion à YouTube Music a été annulée ou refusée. ' : 'Ton compte Spotify n\'est pas encore autorisé sur ce site. '}${restrictedText(restricted, 'target').replace(/<\/?p>/g, ' ')}`, 'warn', true);
  }
  history.replaceState(null, '', '/');

  const draft = (params.get('connected') || params.get('restricted') || params.get('error')) ? loadDraft() : null;
  renderSources();
  if (draft && draft.tracks?.length) {
    // Retour d'une connexion lancée à l'étape « destination »
    Object.assign(state, { source: draft.source, sourceInput: draft.sourceInput, playlist: draft.playlist, name: draft.name, target: draft.target });
    showTracks(draft.tracks, draft.checked);
    goto(3);
    renderTargets();
    if (params.get('connected')) flash(`Compte ${provider(params.get('connected'))?.name || ''} connecté.`, true);
  } else {
    if (params.get('connected')) {
      state.source = params.get('connected');
      renderSources();
      renderSourceExtra();
      flash(`Compte ${provider(state.source)?.name || ''} connecté.`, true);
    }
    goto(1);
  }
})();
