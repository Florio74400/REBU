# Rébus Battle — Julia vs Florio

Jeu de rébus à deux, hébergé sur Netlify.

- `public/` : le site (écran VS, création, jeu, scores, historique).
- `netlify/functions/api.mts` : l'API (`/api/*`). Parties stockées dans Netlify Blobs (store `rebu`).
- Claude découpe le mot en rébus ; un modèle d'image Gemini génère chaque image (stockée dans Blobs, servie par `/api/img`).
- Les deux passent par Netlify AI Gateway : aucune clé à fournir tant que les fonctions IA du compte sont actives.

## Variables d'environnement (Netlify > Project configuration > Environment variables)

| Nom | Rôle |
|---|---|
| `ANTHROPIC_API_KEY` | Optionnel. Ta propre clé Anthropic, à la place de celle injectée par Netlify. |
| `REBU_IMAGE_MODEL` | Optionnel. Modèle d'image (défaut `gemini-3.1-flash-image`). |
| `REBU_CODE` | Optionnel. Code d'accès demandé à l'entrée, pour garder le jeu privé. |
| `REBU_MODEL` | Optionnel. Modèle Claude utilisé (défaut `claude-opus-5-5`). |

Après ajout ou modification d'une variable, relancer un déploiement.

## Points

- Trouvé au 1er essai : 3 pts, au 2e : 2 pts, ensuite : 1 pt.
- Indice utilisé : −1 pt (minimum 1). Rébus difficile : points doublés.
- Abandon : 1 pt pour le créateur.
