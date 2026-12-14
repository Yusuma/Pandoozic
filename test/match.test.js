// Tests du moteur de correspondance :  node --test
const test = require('node:test');
const assert = require('node:assert');
const { pickBest, scoreCandidate, normalizeTitle } = require('../lib/match');
const { parseVideo } = require('../lib/providers/youtube');
const { parseText } = require('../lib/providers/text');

test('normalisation des titres', () => {
  assert.strictEqual(normalizeTitle('Bohemian Rhapsody - Remastered 2011'), 'bohemian rhapsody');
  assert.strictEqual(normalizeTitle('Get Lucky (feat. Pharrell Williams)'), 'get lucky');
  assert.strictEqual(normalizeTitle('Déjà Vu [Official Video]'), 'deja vu');
});

test("l'ISRC identique donne une correspondance parfaite", () => {
  assert.strictEqual(scoreCandidate({ title: 'A', isrc: 'GBUM71029604' }, { title: 'B', isrc: 'gbum71029604' }), 1);
});

test('choisit la bonne version et rejette un autre titre du même artiste', () => {
  const src = { title: 'Get Lucky (feat. Pharrell Williams & Nile Rodgers)', artists: ['Daft Punk', 'Pharrell Williams'], durationMs: 369000 };
  const cands = [
    { title: 'Instant Crush', artists: ['Daft Punk'], durationMs: 337000 },
    { title: 'Get Lucky - Radio Edit', artists: ['Daft Punk'], durationMs: 248000 },
    { title: 'Get Lucky', artists: ['Daft Punk', 'Pharrell Williams', 'Nile Rodgers'], durationMs: 369000 },
  ];
  const best = pickBest(src, cands);
  assert.strictEqual(best.status, 'found');
  assert.strictEqual(best.candidate.durationMs, 369000);
  assert.ok(scoreCandidate(src, cands[0]) < 0.5);
});

test('accents et casse', () => {
  const best = pickBest({ title: 'Balance ton quoi', artists: ['Angèle'] }, [{ title: 'Balance Ton Quoi', artists: ['Angele'] }]);
  assert.strictEqual(best.status, 'found');
});

test('candidat YouTube (titre libre)', () => {
  const src = { title: 'Alors on danse', artists: ['Stromae'], durationMs: 206000 };
  const v = parseVideo('Stromae - Alors On Danse (Official Music Video)', 'StromaeVEVO');
  assert.deepStrictEqual(v, { title: 'Alors On Danse', artists: ['Stromae'] });
  const best = pickBest(src, [
    { ...v, freeText: 'Stromae - Alors On Danse (Official Music Video) StromaeVEVO', durationMs: 210000 },
    { title: 'Papaoutai', artists: ['Stromae'], freeText: 'Stromae - Papaoutai StromaeVEVO', durationMs: 232000 },
  ]);
  assert.strictEqual(best.status, 'found');
  assert.strictEqual(best.candidate.title, 'Alors On Danse');
});

test('chaîne « - Topic » de YouTube Music', () => {
  assert.deepStrictEqual(parseVideo('Starboy', 'The Weeknd - Topic'), { title: 'Starboy', artists: ['The Weeknd'] });
});

test('aucune correspondance', () => {
  assert.strictEqual(pickBest({ title: 'Wonderwall', artists: ['Oasis'] }, [{ title: 'Yellow', artists: ['Coldplay'] }]).status, 'not_found');
});

test('lecture de texte et de CSV Exportify', () => {
  const lines = parseText('1. Daft Punk - Get Lucky\nAngèle - Balance ton quoi');
  assert.strictEqual(lines.length, 2);
  assert.deepStrictEqual(lines[0].artists, ['Daft Punk']);
  assert.strictEqual(lines[0].title, 'Get Lucky');
  const csv = parseText('"Track Name","Artist Name(s)","Duration (ms)","ISRC"\n"Get Lucky","Daft Punk, Pharrell Williams","369626","USQX91300108"');
  assert.strictEqual(csv[0].title, 'Get Lucky');
  assert.deepStrictEqual(csv[0].artists, ['Daft Punk', 'Pharrell Williams']);
  assert.strictEqual(csv[0].isrc, 'USQX91300108');
  assert.strictEqual(csv[0].durationMs, 369626);
});

test('comparaison avec une playlist YouTube existante (titre déjà présent)', () => {
  const src = { title: 'Get Lucky (feat. Pharrell Williams & Nile Rodgers)', artists: ['Daft Punk', 'Pharrell Williams', 'Nile Rodgers'], durationMs: 369000 };
  const existing = [
    { ...parseVideo('Daft Punk - Get Lucky (Official Audio) ft. Pharrell Williams, Nile Rodgers', 'DaftPunkVEVO'),
      freeText: 'Daft Punk - Get Lucky (Official Audio) ft. Pharrell Williams, Nile Rodgers DaftPunkVEVO', durationMs: 368000 },
    { ...parseVideo('Starboy', 'The Weeknd - Topic'), freeText: 'Starboy The Weeknd - Topic', durationMs: 230000 },
  ];
  assert.strictEqual(pickBest(src, existing).status, 'found');
  assert.strictEqual(pickBest({ title: 'Instant Crush', artists: ['Daft Punk'], durationMs: 337000 }, existing).status, 'not_found');
});

test('comparaison avec une playlist Spotify existante (même ISRC)', () => {
  const src = { title: 'Alors on danse - Radio Edit', artists: ['Stromae'], isrc: 'BE6F50900015' };
  const existing = [{ title: 'Alors on danse', artists: ['Stromae'], isrc: 'BE6F50900015' }];
  assert.strictEqual(pickBest(src, existing).status, 'found');
});
