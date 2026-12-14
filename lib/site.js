// Informations du site et de l'éditeur, lues dans les variables d'environnement,
// et insérées dans les pages HTML (balises {{NOM}}).

const LEGAL_UPDATED = '14 décembre 2026';
const DEFAULT_HOSTING =
  'Render Services, Inc., 525 Brannan Street, Suite 300, San Francisco, CA 94107, États-Unis — https://render.com';

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const todo = name => `<mark class="todo">[à compléter : variable ${name}]</mark>`;
const env = name => (process.env[name] || '').trim();
const field = name => (env(name) ? esc(env(name)) : todo(name));
const isTrue = name => !/^(0|false|non|no)$/i.test(env(name) || 'true');

function siteInfo() {
  return {
    siteName: env('SITE_NAME') || 'Pandoozic',
    contactEmail: env('LEGAL_EMAIL') || null,
    restricted: { spotify: isTrue('SPOTIFY_RESTRICTED'), youtube: isTrue('YOUTUBE_RESTRICTED') },
  };
}

function editorBlock() {
  if (/^(1|true|oui|yes)$/i.test(env('LEGAL_ANONYMOUS'))) {
    return `<p>Le site est édité par une personne physique agissant à titre non professionnel, qui a choisi de ne pas rendre publics ses nom et adresse, comme le permet la loi n° 2004-575 du 21 juin 2004 pour la confiance dans l'économie numérique (LCEN). Ses coordonnées complètes ont été communiquées à l'hébergeur indiqué ci-dessous.</p>
      <p>Contact : ${env('LEGAL_EMAIL') ? `<a href="mailto:${esc(env('LEGAL_EMAIL'))}">${esc(env('LEGAL_EMAIL'))}</a>` : todo('LEGAL_EMAIL')}</p>`;
  }
  const phone = env('LEGAL_PHONE') ? `<li>Téléphone : ${esc(env('LEGAL_PHONE'))}</li>` : '';
  return `<ul>
      <li>Nom ou raison sociale : ${field('LEGAL_NAME')}</li>
      <li>Statut : ${env('LEGAL_STATUS') ? esc(env('LEGAL_STATUS')) : 'particulier (personne physique)'}</li>
      <li>Adresse : ${field('LEGAL_ADDRESS')}</li>
      <li>E-mail : ${env('LEGAL_EMAIL') ? `<a href="mailto:${esc(env('LEGAL_EMAIL'))}">${esc(env('LEGAL_EMAIL'))}</a>` : todo('LEGAL_EMAIL')}</li>
      ${phone}
    </ul>`;
}

function render(html) {
  const info = siteInfo();
  const email = env('LEGAL_EMAIL');
  const values = {
    SITE_NAME: esc(info.siteName),
    SITE_URL: esc(process.env.BASE_URL || ''),
    LEGAL_NAME: field('LEGAL_NAME'),
    LEGAL_EMAIL: email ? `<a href="mailto:${esc(email)}">${esc(email)}</a>` : todo('LEGAL_EMAIL'),
    DIRECTOR: env('PUBLICATION_DIRECTOR') ? esc(env('PUBLICATION_DIRECTOR'))
      : env('LEGAL_NAME') ? esc(env('LEGAL_NAME')) : todo('PUBLICATION_DIRECTOR'),
    HOSTING: esc(env('HOSTING_INFO') || DEFAULT_HOSTING),
    EDITOR_BLOCK: editorBlock(),
    MEDIATION_BLOCK: env('LEGAL_STATUS')
      ? `<p>L'éditeur agissant à titre professionnel, l'utilisateur consommateur peut, après une réclamation écrite restée sans réponse satisfaisante, recourir gratuitement au médiateur de la consommation suivant (articles L.612-1 et suivants du Code de la consommation) : ${field('MEDIATOR')}.</p>`
      : `<p>Le service est fourni gratuitement par un particulier agissant à titre non professionnel : le dispositif de médiation de la consommation ne s'applique pas.</p>`,
    UPDATED: LEGAL_UPDATED,
  };
  return html.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in values ? values[k] : m));
}

module.exports = { siteInfo, render, LEGAL_UPDATED };
