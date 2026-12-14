// SoundCloud — destination "liens".
// L'API SoundCloud demande un compte Artist Pro pour obtenir une clé : sans clé,
// on génère un lien de recherche précis par titre (la personne choisit le bon résultat).
const { searchQuery } = require('../match');

function fallbackUrl(track) {
  return `https://soundcloud.com/search/sounds?q=${encodeURIComponent(searchQuery(track))}`;
}

async function findTrack(_session, track) {
  return { status: 'search_link', score: null, candidate: { url: fallbackUrl(track) } };
}

module.exports = {
  id: 'soundcloud',
  name: 'SoundCloud',
  mode: 'links',
  isConfigured: () => true,
  findTrack,
  fallbackUrl,
};
