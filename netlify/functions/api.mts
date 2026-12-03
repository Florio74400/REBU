import type { Config, Context } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

const PLAYERS = ["julia", "florio"] as const;
type Player = (typeof PLAYERS)[number];

type Piece = {
  kind: "image" | "text";
  value: string; // mot dessiné (image) ou lettres affichées (text)
  emoji?: string;
  img?: string; // identifiant de l'image générée (stockée dans Blobs)
  show?: "img" | "emoji";
};

type Puzzle = {
  id: string;
  creator: Player;
  solver: Player;
  answer: string;
  difficulty: "facile" | "difficile";
  pieces: Piece[];
  hint: string;
  reading: string;
  createdAt: number;
  status: "open" | "solved" | "abandoned";
  attempts: number;
  guesses: string[];
  hintUsed: boolean;
  points: number; // points gagnés par celui qui devine
  creatorPoints: number; // points gagnés par le créateur (abandon)
  solvedAt?: number;
};

const store = () => getStore({ name: "rebu", consistency: "strong" });
const json = (data: unknown, status = 200) => Response.json(data, { status });
const fail = (message: string, status = 400) => json({ error: message }, status);
const other = (p: Player): Player => (p === "julia" ? "florio" : "julia");

/* ---------- comparaison des réponses ---------- */

const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]/g, "");

function distance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

function isCorrect(guess: string, answer: string) {
  const g = normalize(guess);
  const a = normalize(answer);
  if (!g) return false;
  if (g === a) return true;
  return a.length >= 6 && distance(g, a) <= 1; // une faute de frappe tolérée sur les mots longs
}

function scoreFor(p: Puzzle) {
  const base = p.attempts <= 1 ? 3 : p.attempts === 2 ? 2 : 1;
  const afterHint = Math.max(1, base - (p.hintUsed ? 1 : 0));
  return afterHint * (p.difficulty === "difficile" ? 2 : 1);
}

/* ---------- ce que chaque joueur a le droit de voir ---------- */

function view(p: Puzzle, me: Player, full: boolean) {
  const secret = p.status === "open" && me !== p.creator;
  return {
    id: p.id,
    creator: p.creator,
    solver: p.solver,
    difficulty: p.difficulty,
    status: p.status,
    attempts: p.attempts,
    points: p.points,
    creatorPoints: p.creatorPoints,
    createdAt: p.createdAt,
    solvedAt: p.solvedAt ?? null,
    hintUsed: p.hintUsed,
    hasHint: Boolean(p.hint),
    answer: secret ? null : p.answer,
    reading: secret ? null : p.reading,
    hint: secret && !p.hintUsed ? null : p.hint,
    guesses: p.guesses,
    pieces: full
      ? p.pieces.map((x) => ({
          kind: x.kind,
          emoji: x.emoji ?? "",
          img: x.img ?? "",
          show: x.show ?? "emoji",
          value: x.kind === "text" || !secret ? x.value : null,
        }))
      : undefined,
  };
}

async function loadAll(): Promise<Puzzle[]> {
  const s = store();
  const { blobs } = await s.list({ prefix: "puzzle/" });
  const all = await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" }) as Promise<Puzzle | null>));
  return all.filter((p): p is Puzzle => p !== null).sort((a, b) => b.createdAt - a.createdAt);
}

async function loadOne(id: string): Promise<Puzzle | null> {
  if (!/^[a-z0-9]{6,20}$/.test(id)) return null;
  return (await store().get(`puzzle/${id}`, { type: "json" })) as Puzzle | null;
}

const save = (p: Puzzle) => store().setJSON(`puzzle/${p.id}`, p);

/* ---------- IA : découpage du rébus et dessins ---------- */

const MODEL = () => Netlify.env.get("REBU_MODEL") || "claude-opus-5-5";
const hasAI = () => Boolean(Netlify.env.get("ANTHROPIC_API_KEY") || Netlify.env.get("NETLIFY_AI_GATEWAY_KEY"));
// La fonction Netlify est coupée à 60 s : on échoue proprement avant.
const claude = () => new Anthropic({ timeout: 50_000, maxRetries: 0 });

const RebusSchema = z.object({
  pieces: z.array(
    z.object({
      kind: z.enum(["image", "text"]),
      value: z.string(),
      sound: z.string(),
      emoji: z.string(),
      visual: z.string(),
    }),
  ),
  reading: z.string(),
});

const REBUS_SYSTEM = `Tu es un créateur de rébus français, façon jeu de société entre amis.
On te donne un mot ou un nom (souvent un prénom ou un surnom). Tu le découpes phonétiquement en une suite d'éléments qui, lus à voix haute dans l'ordre, font entendre le mot.

Chaque élément est :
- soit une image ("kind": "image") : un nom commun concret, facile à dessiner et à reconnaître, dont la prononciation française donne le son voulu (loup, riz, chat, scie, nez, thé, dé, lit, mât, pont, rat, dos, eau, haie, nid, noeud, pain, vin, banc, dent, roue, oeuf, an...) ;
- soit du texte ("kind": "text") : une lettre ou une courte syllabe affichée telle quelle, à lire par son nom ou son son (I, A, O, "ne", "ti").

Exemple : "Loupi" -> image "loup" + texte "I".

Règles :
- La justesse phonétique passe avant tout : on doit retrouver le mot en lisant les éléments à voix haute. C'est le son qui compte, pas l'orthographe.
- De 1 à 6 éléments. Jamais le mot entier ni une image qui représente directement la réponse.
- Pas de nom propre, de marque ou de personne réelle en image.
- Niveau "facile" : mots très courants, images évidentes, lettres en texte autorisées autant que nécessaire.
- Niveau "difficile" : presque tout en images, mots moins évidents, approximations phonétiques ou liaisons tolérées, découpage inattendu ; au plus un élément texte.

Pour chaque élément :
- "value" : le mot à dessiner (image) ou les lettres à afficher (texte) ;
- "sound" : le son produit, écrit simplement ;
- "emoji" : l'emoji unique le plus proche du mot pour une image, chaîne vide s'il n'y en a pas de vraiment juste ou si c'est du texte ;
- "visual" : pour une image, une description courte du dessin (sujet seul, sans texte) ; chaîne vide pour du texte.
"reading" : la lecture complète, par exemple "loup + I = Loupi".`;

const IMAGE_MODEL = () => Netlify.env.get("REBU_IMAGE_MODEL") || "gemini-3.1-flash-image";
// Netlify injecte les clés à la demande : une instance fraîche peut ne pas encore voir GEMINI_API_KEY.
// Ce test ne sert qu'à l'affichage ; la génération, elle, tente toujours l'appel.
const hasImages = () => Boolean(Netlify.env.get("GEMINI_API_KEY") || Netlify.env.get("NETLIFY_AI_GATEWAY_KEY"));
const IMG_ID = /^[a-z0-9]{16,40}$/;

const imagePrompt = (word: string, visual: string) =>
  `Photo réaliste pour un jeu de rébus. Sujet : « ${word} »${visual ? ` (${visual})` : ""}.
Montre ce mot comme dans un imagier : sa représentation la plus courante, celle qu'on nomme sans hésiter (un aliment se montre servi ou en quantité, pas à l'unité ; un animal entier ; un objet en entier).
Sujet bien centré, qui occupe l'essentiel du cadre.
Fond uni clair, lumière de studio douce, couleurs franches, cadrage carré serré.
Aucun texte, aucune lettre, aucun chiffre, aucun logo, aucun cadre.`;

function aiError(error: unknown) {
  if (error instanceof Anthropic.AuthenticationError) return fail("L'IA n'est pas branchée ou sa clé est invalide.", 502);
  if (error instanceof Anthropic.RateLimitError) return fail("L'IA est saturée, réessaie dans une minute.", 429);
  if (error instanceof Anthropic.APIConnectionError) return fail("L'IA met trop de temps à répondre, réessaie.", 504);
  if (error instanceof Anthropic.APIError) return fail(`Erreur de l'IA (${error.status ?? "?"}).`, 502);
  throw error;
}

async function generate(body: any) {
  const answer = String(body.answer ?? "").trim();
  const difficulty = body.difficulty === "difficile" ? "difficile" : "facile";
  const guidance = String(body.guidance ?? "").trim().slice(0, 400);
  if (!answer || answer.length > 60) return fail("Donne un mot ou un nom (60 caractères max).");

  try {
    const response = await claude().messages.parse({
      model: MODEL(),
      max_tokens: 16000,
      system: REBUS_SYSTEM,
      output_config: { effort: "medium", format: zodOutputFormat(RebusSchema) },
      messages: [
        {
          role: "user",
          content:
            `Mot à faire deviner : "${answer}"\nNiveau : ${difficulty}` +
            (guidance ? `\nConsigne du créateur : ${guidance}` : ""),
        },
      ],
    });
    if (response.stop_reason === "refusal") return fail("L'IA a refusé ce mot. Essaie autre chose.", 422);
    const out = response.parsed_output;
    if (!out || out.pieces.length === 0) return fail("L'IA n'a pas trouvé de découpage. Réessaie.", 502);
    return json({
      reading: out.reading,
      pieces: out.pieces.slice(0, 8).map((p) => ({
        kind: p.kind,
        value: p.value.slice(0, 40),
        emoji: p.kind === "image" ? p.emoji.slice(0, 16) : "",
        visual: p.visual.slice(0, 300),
      })),
    });
  } catch (error) {
    return aiError(error);
  }
}

async function draw(body: any) {
  const word = String(body.word ?? "").trim().slice(0, 40);
  const visual = String(body.visual ?? "").trim().slice(0, 300);
  if (!word) return fail("Mot manquant.");

  let response;
  try {
    // La fonction Netlify est coupée à 60 s : on échoue proprement avant.
    const genai = new GoogleGenAI({ httpOptions: { timeout: 25_000 } });
    const request = {
      model: IMAGE_MODEL(),
      contents: imagePrompt(word, visual),
      config: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "1:1" } },
    };
    // Une seconde tentative couvre les ratés passagers ; deux fois 25 s tiennent dans la limite de 60 s.
    response = await genai.models.generateContent(request).catch((error) => {
      console.error("image generation failed, retrying", error);
      return genai.models.generateContent(request);
    });
  } catch (error) {
    console.error("image generation failed", error);
    return fail("L'image n'a pas pu être générée, réessaie.", 502);
  }
  const parts = response.candidates?.[0]?.content?.parts ?? [];
  const data = parts.find((part) => part.inlineData?.data)?.inlineData;
  if (!data?.data) return fail("L'IA n'a pas renvoyé d'image pour ce mot. Reformule ou réessaie.", 422);

  const id = crypto.randomUUID().replace(/-/g, "");
  const bytes = Buffer.from(data.data, "base64");
  await store().set(`img/${id}`, new Blob([bytes]), { metadata: { type: data.mimeType || "image/png" } });
  return json({ img: id });
}

async function serveImage(id: string) {
  if (!IMG_ID.test(id)) return fail("Image introuvable.", 404);
  const entry = await store().getWithMetadata(`img/${id}`, { type: "arrayBuffer" });
  if (entry === null) return fail("Image introuvable.", 404);
  return new Response(entry.data, {
    headers: {
      "content-type": String(entry.metadata.type || "image/png"),
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
}

/* ---------- parties ---------- */

async function createPuzzle(body: any, me: Player) {
  const answer = String(body.answer ?? "").trim();
  if (!answer || answer.length > 60) return fail("Réponse manquante (60 caractères max).");
  if (!Array.isArray(body.pieces) || body.pieces.length < 1 || body.pieces.length > 8)
    return fail("Un rébus contient entre 1 et 8 éléments.");

  const pieces: Piece[] = [];
  for (const raw of body.pieces) {
    const kind = raw?.kind === "text" ? "text" : "image";
    const value = String(raw?.value ?? "").trim().slice(0, 40);
    const emoji = String(raw?.emoji ?? "").trim().slice(0, 16);
    const img = typeof raw?.img === "string" && IMG_ID.test(raw.img) ? raw.img : "";
    if (kind === "text" && !value) return fail("Un élément texte est vide.");
    if (kind === "image" && !img && !emoji) return fail(`L'élément "${value || "image"}" n'a ni dessin ni emoji.`);
    pieces.push({ kind, value, emoji, img, show: img && raw?.show !== "emoji" ? "img" : "emoji" });
  }

  const puzzle: Puzzle = {
    id: crypto.randomUUID().replace(/-/g, "").slice(0, 10),
    creator: me,
    solver: other(me),
    answer,
    difficulty: body.difficulty === "difficile" ? "difficile" : "facile",
    pieces,
    hint: String(body.hint ?? "").trim().slice(0, 200),
    reading: String(body.reading ?? "").trim().slice(0, 300),
    createdAt: Date.now(),
    status: "open",
    attempts: 0,
    guesses: [],
    hintUsed: false,
    points: 0,
    creatorPoints: 0,
  };
  await save(puzzle);
  return json({ puzzle: view(puzzle, me, true) }, 201);
}

async function act(action: string, body: any, me: Player) {
  const puzzle = await loadOne(String(body.id ?? ""));
  if (!puzzle) return fail("Rébus introuvable.", 404);
  if (puzzle.solver !== me) return fail("Ce rébus n'est pas pour toi.", 403);
  if (puzzle.status !== "open") return fail("Ce rébus est déjà terminé.", 409);

  let correct = false;
  if (action === "guess") {
    const guess = String(body.guess ?? "").trim().slice(0, 60);
    if (!guess) return fail("Propose une réponse.");
    puzzle.attempts += 1;
    puzzle.guesses.push(guess);
    correct = isCorrect(guess, puzzle.answer);
    if (correct) {
      puzzle.status = "solved";
      puzzle.solvedAt = Date.now();
      puzzle.points = scoreFor(puzzle);
    }
  } else if (action === "hint") {
    if (!puzzle.hint) return fail("Pas d'indice sur ce rébus.");
    puzzle.hintUsed = true;
  } else {
    puzzle.status = "abandoned";
    puzzle.solvedAt = Date.now();
    puzzle.creatorPoints = 1;
  }
  await save(puzzle);
  return json({ correct, puzzle: view(puzzle, me, true) });
}

/* ---------- routeur ---------- */

export default async (req: Request, context: Context) => {
  const route = context.params.route ?? "";
  const code = Netlify.env.get("REBU_CODE") || "";

  if (req.method === "GET" && route === "config") {
    return json({ ai: hasAI(), images: hasImages(), codeRequired: Boolean(code) });
  }
  // Les images sont chargées par des balises <img> : pas d'en-têtes, l'identifiant aléatoire fait office de clé.
  if (req.method === "GET" && route === "img") {
    return serveImage(new URL(req.url).searchParams.get("id") ?? "");
  }

  if (code && req.headers.get("x-rebu-code") !== encodeURIComponent(code)) return fail("Code d'accès incorrect.", 401);

  const me = req.headers.get("x-rebu-player") as Player;
  if (!PLAYERS.includes(me)) return fail("Joueur inconnu.", 401);

  if (req.method === "GET" && route === "state") {
    const all = await loadAll();
    return json({ puzzles: all.map((p) => view(p, me, false)) });
  }

  if (req.method === "GET" && route === "puzzle") {
    const puzzle = await loadOne(new URL(req.url).searchParams.get("id") ?? "");
    return puzzle ? json({ puzzle: view(puzzle, me, true) }) : fail("Rébus introuvable.", 404);
  }

  if (req.method !== "POST") return fail("Route inconnue.", 404);
  let body: any;
  try {
    body = await req.json();
  } catch {
    return fail("Requête illisible.");
  }

  switch (route) {
    case "generate":
      return generate(body);
    case "draw":
      return draw(body);
    case "puzzles":
      return createPuzzle(body, me);
    case "guess":
    case "hint":
    case "giveup":
      return act(route, body, me);
    default:
      return fail("Route inconnue.", 404);
  }
};

export const config: Config = {
  path: "/api/:route",
};
