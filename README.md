# Rébus Battle — Julia vs Florio

Jeu de rébus à deux, hébergé sur Netlify.

- `public/` : le site (écran VS, création, jeu, scores, historique).
- `netlify/functions/api.mts` : l'API (`/api/*`). Parties stockées dans Netlify Blobs (store `rebu`).
- L'IA (Claude) découpe le mot en rébus et dessine chaque image en SVG.

## Variables d'environnement (Netlify > Project configuration > Environment variables)

| Nom | Rôle |
|---|---|
| `ANTHROPIC_API_KEY` | Clé API Anthropic. Sans elle, la création se fait à la main (mots + emojis). |
| `REBU_CODE` | Optionnel. Code d'accès demandé à l'entrée, pour garder le jeu privé. |
| `REBU_MODEL` | Optionnel. Modèle Claude utilisé (défaut `claude-opus-5-5`). |

Après ajout ou modification d'une variable, relancer un déploiement.

## Points

- Trouvé au 1er essai : 3 pts, au 2e : 2 pts, ensuite : 1 pt.
- Indice utilisé : −1 pt (minimum 1). Rébus difficile : points doublés.
- Abandon : 1 pt pour le créateur.
