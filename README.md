# Playlist Transfer

Une app web inspirée de TuneMyMusic et Soundiiz pour transférer une playlist d'une plateforme de streaming à une autre.

| Plateforme    | Comme source                          | Comme destination                                    |
|---------------|---------------------------------------|------------------------------------------------------|
| Spotify       | ✅ tes playlists + titres likés       | ✅ playlist créée automatiquement                    |
| YouTube Music | ✅ tes playlists                      | ✅ playlist créée automatiquement (≈ 60 titres/jour) |
| Deezer        | ✅ playlists publiques (sans connexion) | 🔗 lien direct vers chaque titre trouvé             |
| Apple Music   | 📋 via « Texte ou CSV »               | 🔗 lien direct vers chaque titre trouvé             |
| SoundCloud    | 📋 via « Texte ou CSV »               | 🔗 lien de recherche précis pour chaque titre       |

En mode 🔗, l'app retrouve chaque titre sur la plateforme cible et affiche la liste avec un lien. Tu ajoutes ensuite les titres un par un et tu les coches au fur et à mesure (la progression est gardée dans le navigateur). L'export CSV est disponible.

## Pourquoi ces différences ?

Ce sont les règles des plateformes, pas des limites du code :

- **Deezer** a fermé la création de nouvelles apps développeur : on peut lire les playlists publiques, mais pas en créer.
- **Apple Music** demande un compte Apple Developer payant pour créer des playlists. La recherche se fait donc via l'API publique iTunes (sans clé, environ 20 requêtes par minute, soit environ 3 secondes par titre).
- **SoundCloud** ne donne une clé d'API qu'aux abonnés Artist Pro. Sans clé, l'app génère un lien de recherche par titre.
- **Spotify** (offre « Personal », ex-mode développement) : le propriétaire de l'app doit avoir Spotify Premium, et seuls les comptes que tu ajoutes à la liste des utilisateurs de l'app peuvent s'y connecter.
- **YouTube** : le quota gratuit est de 10 000 unités par jour. Une recherche coûte 100 unités et un ajout 50, ce qui fait environ 60 titres par jour. Au-delà, les titres restants sont donnés en liens.

## Lancer l'app sur ton ordinateur

Il faut **Node.js 18 ou plus récent** ([nodejs.org](https://nodejs.org)). Aucune autre installation n'est nécessaire : le projet n'a aucune dépendance.

```bash
git clone https://github.com/<ton-compte>/playlist-transfer.git
cd playlist-transfer
cp .env.example .env     # puis remplis les clés (voir ci-dessous)
node server.js
```

Ouvre ensuite **http://127.0.0.1:8888**. Utilise bien `127.0.0.1` et pas `localhost` : Spotify refuse `localhost` dans les adresses de retour.

Sans aucune clé, Deezer (source), Texte/CSV (source), ainsi que Deezer, Apple Music et SoundCloud (destinations) fonctionnent déjà.

### 1. Clé Spotify (5 minutes)

1. Va sur <https://developer.spotify.com/dashboard> et connecte-toi avec un compte **Premium**.
2. Clique sur **Create app** :
   - nom et description : au choix ;
   - **Redirect URI** : `http://127.0.0.1:8888/callback/spotify` ;
   - coche **Web API**.
3. Dans **Settings**, copie le **Client ID** et le **Client secret** dans `.env`.
4. Dans **User Management**, ajoute l'e-mail Spotify de chaque personne qui utilisera l'app (toi compris si besoin), dans la limite fixée par Spotify.

### 2. Clé Google pour YouTube Music (10 minutes)

1. Va sur <https://console.cloud.google.com> et crée un projet.
2. **API et services › Bibliothèque** : active **YouTube Data API v3**.
3. **API et services › Écran de consentement OAuth** :
   - type **Externe** ;
   - remplis le nom de l'app et ton e-mail ;
   - dans **Utilisateurs test**, ajoute les comptes Google des personnes qui utiliseront l'app (jusqu'à 100 tant que l'app n'est pas validée par Google).
4. **Identifiants › Créer des identifiants › ID client OAuth** :
   - type **Application Web** ;
   - **URI de redirection autorisés** : `http://127.0.0.1:8888/callback/youtube`.
5. Copie l'**ID client** et le **Code secret** dans `.env`.

Au moment de la connexion, Google affiche « Google n'a pas validé cette application ». C'est normal pour une app en test : clique sur **Continuer**.

## Mettre l'app en ligne pour la partager

N'importe quel hébergeur Node.js convient (Render, Railway, Fly.io, un VPS…). La commande de démarrage est `node server.js`.

1. Définis les variables d'environnement de `.env` sur l'hébergeur, plus :
   - `HOST=0.0.0.0` ;
   - `BASE_URL=https://ton-domaine.com` (l'adresse publique, en https).
2. Ajoute les nouvelles adresses de retour dans les deux consoles :
   - `https://ton-domaine.com/callback/spotify` ;
   - `https://ton-domaine.com/callback/youtube`.

Pour ouvrir l'app à tout le monde :

- **Google** : soumets l'app à validation (écran de consentement › Publier l'application). Le scope YouTube demande une vérification.
- **Spotify** : il faut l'offre « Business ». Elle exige une entreprise enregistrée et une vérification. Tant que tu ne l'as pas, seuls les utilisateurs ajoutés à la main peuvent utiliser Spotify.
- **Apple Music, Deezer et SoundCloud** en mode liens fonctionnent pour tout le monde, sans limite d'utilisateurs.

Les sessions sont gardées en mémoire : un redémarrage du serveur déconnecte tout le monde. Pour un vrai service, remplace la `Map` de `server.js` par Redis ou une base de données.

## Pages légales et conformité

Le site contient des **mentions légales**, des **CGU**, une **politique de confidentialité** et une **politique relative aux cookies** (dossier `public/legal/`). Tes informations y sont insérées automatiquement à partir des variables d'environnement :

| Variable | Contenu |
|---|---|
| `SITE_NAME` | Nom du site (par défaut : Pandoozic) |
| `LEGAL_NAME` | Ton nom et prénom, ou le nom de ta société |
| `LEGAL_ADDRESS` | Ton adresse postale |
| `LEGAL_EMAIL` | E-mail de contact, aussi utilisé pour les demandes d'accès Spotify/YouTube |
| `LEGAL_STATUS` | Vide si tu es un particulier. Sinon, ton statut et ton SIRET |
| `MEDIATOR` | Médiateur de la consommation, seulement si tu es professionnel |
| `LEGAL_ANONYMOUS` | `true` pour ne pas publier ton nom et ton adresse (particulier non professionnel uniquement) |

Tant qu'une information obligatoire manque, la page affiche **« [à compléter] »** en rouge. Sur Render, ajoute ces variables dans **Environment**, comme les autres.

Ce qui est déjà en place dans l'app :

- **Acceptation des CGU et de la politique de confidentialité** à la première visite (exigé par YouTube).
- **Bouton « Déconnecter mes comptes et effacer mes données »**, avec révocation du jeton Google (exigé par Spotify et Google).
- **Uniquement tes propres playlists Spotify** comme source (règle III.9 de Spotify).
- **Attribution des informations des titres** à la plateforme d'origine, avec un lien vers chaque titre.
- **Mention d'indépendance** vis-à-vis des plateformes, sans aucun logo de marque.
- **Aucun stockage durable** de données personnelles, et aucun cookie qui nécessiterait un bandeau de consentement.
- **En-têtes de sécurité** et limite de 120 requêtes par minute par adresse IP.

⚠️ Ces documents sont un modèle sérieux, mais ils ne remplacent pas l'avis d'un avocat, surtout si le site devient commercial (publicité, abonnement). Relis-les et mets-les à jour si tu changes le fonctionnement du site.

## Comment fonctionne la correspondance des titres

Le fichier `lib/match.js` est le cœur du système.

1. **Code ISRC** (l'identifiant unique d'un enregistrement) : si la source le fournit (Spotify, Deezer), la recherche par ISRC donne une correspondance exacte.
2. Sinon, **recherche texte** sur la plateforme cible, puis calcul d'un score pour chaque résultat :
   - le titre compte pour 50 % ;
   - l'artiste compte pour 35 % ;
   - la durée compte pour 15 %.
   
   Avant de comparer, l'app nettoie les accents, les mentions « Remastered », « feat. », « Official Video »…
3. Le résultat est classé selon le score :
   - **≥ 0,72 : Trouvé**. Le titre est ajouté automatiquement sur Spotify et YouTube.
   - **0,55 – 0,72 : À vérifier**. Le titre n'est pas ajouté, mais un lien est fourni.
   - **< 0,55 : Introuvable**. Un lien de recherche est fourni.

Pour lancer les tests : `node --test`

## Structure du projet

```
server.js                  serveur HTTP, sessions, OAuth, transferts en arrière-plan
lib/match.js               moteur de correspondance
lib/http.js                appels API avec nouvelles tentatives et limiteur de débit
lib/providers/spotify.js   Spotify (lecture + création)
lib/providers/youtube.js   YouTube Music (lecture + création)
lib/providers/deezer.js    Deezer (lecture publique + liens)
lib/providers/apple.js     Apple Music (liens via iTunes Search)
lib/providers/soundcloud.js SoundCloud (liens de recherche)
lib/providers/text.js      source Texte / CSV (compatible exports Exportify)
public/                    l'interface (HTML, CSS, JavaScript)
test/                      tests du moteur de correspondance
```

Pour ajouter une plateforme, crée un fichier dans `lib/providers/` avec la même forme que les autres :

- `findTrack` et `fallbackUrl` pour une destination en mode liens ;
- en plus, `createPlaylist` et `addTracks` pour une destination avec création automatique ;
- `listPlaylists` et `getTracks` pour une source.

Ensuite, déclare le fichier dans `server.js`.

Si tu obtiens un jour une clé SoundCloud (Artist Pro) ou un compte Apple Developer, il suffira de compléter `soundcloud.js` ou `apple.js` pour passer ces plateformes en création automatique.

## Sécurité

Ne publie jamais ton fichier `.env` : il contient tes clés secrètes. Il est exclu par `.gitignore`. Seul `.env.example`, sans valeurs, est versionné.

## Licence

MIT, voir [LICENSE](LICENSE).
