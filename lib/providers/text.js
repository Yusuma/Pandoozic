// Source "Texte / CSV" : pour partir d'Apple Music, SoundCloud ou n'importe quelle liste.
// Formats acceptés :
//   - une ligne par titre : "Artiste - Titre"
//   - un CSV avec en-têtes (ex. export Exportify : "Track Name", "Artist Name(s)", "ISRC"…)

function parseCsvLine(line, sep) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map(s => s.trim());
}

function findCol(headers, names) {
  const h = headers.map(x => x.toLowerCase());
  for (const n of names) {
    const i = h.findIndex(x => x === n || x.includes(n));
    if (i !== -1) return i;
  }
  return -1;
}

function parseText(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return [];

  const sep = [',', ';', '\t'].find(s => lines[0].includes(s) && /title|titre|track|name|artist/i.test(lines[0]));
  if (sep) {
    const headers = parseCsvLine(lines[0], sep);
    const iTitle = findCol(headers, ['track name', 'title', 'titre', 'name', 'song', 'morceau']);
    const iArtist = findCol(headers, ['artist name', 'artist', 'artiste']);
    const iAlbum = findCol(headers, ['album name', 'album']);
    const iIsrc = findCol(headers, ['isrc']);
    const iDur = findCol(headers, ['duration (ms)', 'duration_ms', 'duration', 'durée']);
    if (iTitle !== -1) {
      return lines.slice(1).map(l => {
        const c = parseCsvLine(l, sep);
        const dur = iDur !== -1 ? Number(c[iDur]) : NaN;
        return {
          title: c[iTitle] || '',
          artists: iArtist !== -1 ? (c[iArtist] || '').split(/\s*[,;&]\s*/).filter(Boolean) : [],
          album: iAlbum !== -1 ? c[iAlbum] : '',
          durationMs: Number.isFinite(dur) && dur > 0 ? (dur < 10000 ? dur * 1000 : dur) : null,
          isrc: iIsrc !== -1 ? c[iIsrc] || null : null,
          url: null,
        };
      }).filter(t => t.title);
    }
  }

  return lines.map(l => {
    const cleaned = l.replace(/^\d+[\.\)]\s*/, '');
    const parts = cleaned.split(/\s+[-–—]\s+/);
    if (parts.length >= 2) {
      return { title: parts.slice(1).join(' - '), artists: [parts[0]], album: '', durationMs: null, isrc: null, url: null };
    }
    return { title: cleaned, artists: [], album: '', durationMs: null, isrc: null, url: null };
  });
}

module.exports = { parseText };
