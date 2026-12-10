<p align="center">
  <img src="docs/icon.svg" width="112" alt="">
</p>

<h1 align="center">swarmup</h1>

<p align="center">
  <b>Un second cerveau pour Claude Code : il apprend ta façon de travailler (tes désaccords, tes exigences, ce que tu valides, tes choix et tes habitudes), puis l'écrit en règles que Claude suit.</b><br>
  Capture en deux couches (un filet à 0 token, puis une relecture par Claude de tout le reste), règles prouvées par la répétition, et mesure de l'effet de chaque règle : celle que Claude ne suit pas est réécrite.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-8a7fd0?style=flat-square&labelColor=161a21" alt="Licence MIT"></a>
  <img src="https://img.shields.io/badge/Claude%20Code-plugin-8a7fd0?style=flat-square&labelColor=161a21" alt="Plugin Claude Code">
  <img src="https://img.shields.io/badge/d%C3%A9pendances-aucune-8a7fd0?style=flat-square&labelColor=161a21" alt="Aucune dépendance">
  <img src="https://img.shields.io/badge/donn%C3%A9es-locales-7bc47f?style=flat-square&labelColor=161a21" alt="Données locales">
</p>

<p align="center">
  <a href="#le-principe">Principe</a> ·
  <a href="#ce-que-swarmup-apprend">Exemples</a> ·
  <a href="#sécurité-et-garde-fous">Sécurité</a> ·
  <a href="#inspiré-de">Inspiré de</a> ·
  <a href="#mesures">Mesures</a> ·
  <a href="#installer">Installer</a> ·
  <a href="#commandes">Commandes</a> ·
  <a href="#limites">Limites</a>
</p>

<p align="center"><img src="docs/overview.svg" width="100%" alt="Tes corrections sont captées, regroupées par le sens, prouvées par la répétition, écrites dans la mémoire de Claude, puis surveillées : une règle encore corrigée est réécrite. Les données vivent dans ~/.claude/swarmup, les règles dans ~/.claude/CLAUDE.md ou la mémoire du projet, jamais dans le repo."></p>

swarmup tourne uniquement en local : un script Node sans dépendance (`swarmup.mjs`), appelé par deux hooks de Claude Code. Il n'envoie rien ailleurs que dans ta propre session.

Ce qu'il écrit chez toi, toujours dans le dossier de Claude et jamais dans tes projets :
- `~/.claude/swarmup/` : `journal.jsonl` (tes phrases de correction, secrets et emails masqués) et `state.json` (étiquettes, règles, compteurs).
- `~/.claude/CLAUDE.md` : les règles globales, dans un bloc `<!-- swarmup:start -->` … `<!-- swarmup:end -->`.
- `~/.claude/projects/<projet>/memory/` : les règles propres à un projet, une mémoire native `swarmup-rule-<étiquette>.md` par règle, indexée dans `MEMORY.md`.

## Le principe

Tu répètes les mêmes choses à Claude : « lance les tests toi-même », « parle français », « compare avec la maquette ». Tu valides certaines façons de faire, tu reprends toujours la même stack, tu enchaînes les mêmes étapes. La mémoire native de Claude Code n'en garde une trace que si Claude le remarque sur le moment. Elle ne compte rien, ne prouve rien, et ne sait pas si la règle est ensuite respectée.

1. **Capter tout ce qui dit comment tu travailles.** Le détecteur principal est Claude lui-même : il lit déjà chacun de tes messages et comprend le sens, quelle que soit la forme. Une ligne d'environ 250 tokens au démarrage lui fait noter, avec `swarmup note` et déjà étiquetés :

   | ce que tu fais | exemple | étiquette |
   |---|---|---|
   | tu n'es pas d'accord, tu corriges, tu râles | « non », « ??? », une capture d'un bug, de l'ironie | `label` |
   | tu poses une exigence durable | « à chaque fois… », « jamais de… » | `label!` (prouvée tout de suite) |
   | tu valides une façon de faire | « parfait, c'est exactement ça », tu gardes son approche | `label+` |
   | tu refais la même demande, la même étape | toujours « audit avant push », toujours « teste dans l'app » | `label+` |
   | tu reprends un choix | une stack, une librairie, un outil, un style | `prefers-…+` |

   Les validations et habitudes (`+`) prouvent une règle comme les corrections, mais ne la marquent jamais comme « non suivie » : après son écriture, elles la **confirment**.
   **Accepter sans râler, c'est approuver.** Un « ok », « go » ou « continue » juste après une proposition ou une question de Claude valide l'approche proposée, même sans félicitation.

   **Deux couches en dessous**, pour ne rien laisser passer :
   - à 0 token : à chaque fin de tour, un hook lit les nouveaux octets du transcript et garde tes corrections, tes règles énoncées et tes validations nettes, en français comme en anglais. Il compte aussi chaque techno que tu demandes : redemandée dans 3 projets, elle devient « propose X par défaut ». Le texte collé, les rappels système, les rapports de sous-agents et les sessions lancées dans un dossier temporaire (benchmarks) sont écartés ;
   - relecture par Claude : tous les autres messages (~200 caractères chacun, avec ce que Claude venait de dire) attendent en file. Tous les 20 messages, Claude les relit en un lot et garde ceux qui montrent ta façon de travailler : un système accepté sans plainte, une étape redemandée, une préférence. Environ 1,5k tokens par lot : un peu de coût, pour ne rien laisser passer.
2. **Regrouper par le sens.** Dès que 8 signaux attendent, ou que le plus ancien a une semaine, le démarrage de session demande à Claude de les étiqueter en une commande (`s12=work-autonomously s13=-`). C'est le modèle qui reconnaît la même attente sous d'autres mots. La plupart des signaux reçoivent `-` : une demande ponctuelle, un bug, une question.
3. **Prouver.** Une étiquette devient une règle à 3 occurrences sur 2 sessions. Une règle énoncée telle quelle (« à chaque fois… »), marquée `!`, passe tout de suite.
4. **Écrire.** Une ligne impérative, concrète et vérifiable, dans ta langue : globale si c'est ta façon de travailler, projet si c'est propre à ce code.
5. **Surveiller.** `stats` compare, pour chaque règle, les corrections de son étiquette pour 100 sessions **avant et après** son écriture. Si tu dois encore la corriger dans 2 sessions ou plus, swarmup la signale comme **non suivie** et la fait réécrire plus précisément. Une règle dont le sujet n'est revenu dans aucune session depuis 90 jours est retirée.

## Ce que swarmup apprend

Règles réellement apprises sur l'historique de l'auteur (305 transcripts, 2 mois) :

```md
- Quand l'utilisateur te laisse travailler (« je te laisse », « en autonomie », « je pars »), enchaîne seul
  build → tests → correctifs → relances jusqu'au résultat vérifié […]   <!-- work-autonomously · 31× 22 sessions -->
- Avant de dire qu'un changement visible (UI, extension, plugin installé) est fait, vérifie-le dans l'app réelle
  […] ; sinon dis précisément ce que tu n'as pas vu.                     <!-- verify-in-real-app · 4× 3 sessions -->
- Avant de développer un outil, cherche l'existant (GitHub, logiciels du domaine) et inspire-t'en […]
- Pour tout nouveau projet ou back-end, propose par défaut Node.js + Sequelize […]
```

`work-autonomously` venait de 31 phrases différentes (« je te laisse », « lance toi-même les tests », « arrête de demander mes approbations ») et n'était écrite nulle part.

## Sécurité et garde-fous

- **Rien dans le repo.** Données et règles vivent dans `~/.claude/`. Un ancien `~/.swarmup/` est copié au premier lancement puis renommé `~/.swarmup.migrated`.
- **Secrets masqués avant écriture** : clés `sk-…`, `ghp_…`, `github_pat_…`, `glpat-…`, `xox…-`, `AKIA…`, `AIza…`, JWT, `mot de passe: …`, `token=…`, longues chaînes aléatoires, emails. Ça vaut pour le journal, les citations et le texte des règles.
- **Mauvaises pratiques refusées**, même fréquentes : `--no-verify`, sauter les tests, secrets dans un commit, force-push, erreurs ignorées.
- **Tes fichiers sont respectés** : le texte hors du bloc n'est jamais touché ; une mémoire que swarmup n'a pas écrite n'est jamais supprimée ; une ligne de règle que l'état ne connaît pas (état perdu, autre machine) est conservée. Le texte d'une règle ne peut pas fermer le bloc (`-->` retiré).
- **Sessions en parallèle** : un verrou fichier sérialise les écritures, pour ne perdre aucun signal ni dupliquer d'identifiant. Un verrou laissé par un processus tué expire après 15 s.
- **Les hooks ne bloquent jamais une session** : une erreur dans `capture` ou `session` est silencieuse.
- **Tu gardes la main** : supprime une ligne du bloc et la règle est oubliée ; elle ne revient que si les corrections recommencent.

## Inspiré de

**Travaux de recherche** :

| Idée | Source | Dans swarmup |
|---|---|---|
| Apprendre de ses échecs par des leçons écrites en langage naturel, relues ensuite | [Reflexion](https://arxiv.org/abs/2303.11366) (Shinn et al., 2023) | une règle est une leçon en une ligne, relue à chaque session via CLAUDE.md |
| Extraire des « insights » d'expériences répétées, avec des votes qui les renforcent ou les font tomber | [ExpeL](https://arxiv.org/abs/2308.10144) (Zhao et al., 2023) | une étiquette compte ses occurrences ; une règle encore corrigée est réécrite ; une règle morte est retirée |
| Ne réfléchir que quand assez d'observations se sont accumulées | [Generative Agents](https://arxiv.org/abs/2304.03442) (Park et al., 2023) | le tri par le modèle n'a lieu que par lots de 8 signaux, donc rarement |
| Consolider la mémoire par ajout, mise à jour ou suppression plutôt que tout empiler | [Mem0](https://arxiv.org/abs/2504.19413) (Chhikara et al., 2025) | `learn` réécrit une règle en place, `forget` et la suppression à la main l'oublient |

**Outils existants** comparés : [claude-reflect](https://github.com/BayramAnnakov/claude-reflect), [claude-evolve](https://github.com/jack60810/claude-evolve), [claude-diary](https://github.com/rlancemartin/claude-diary), [context-lens `--learn`](https://github.com/AaryanJ45/context-lens/pull/3), [engram](https://github.com/toejough/engram), [memem](https://github.com/TT-Wang/memem).

| | swarmup | ailleurs |
|---|---|---|
| Capture | Claude note ce qui te déplaît, en tout format ; filet regex FR + EN à 0 appel modèle | regex en anglais seulement (claude-reflect), ou 1 à 8 appels LLM par session (claude-evolve, memem, claude-diary) |
| Regroupement | étiquettes posées par le modèle de la session, en lot : ~600 tokens pour 8 signaux | un appel Sonnet par signal (claude-reflect), des embeddings (engram, memem) |
| Preuve | 3 fois sur 2 sessions, ou règle énoncée | souvent dès la première occurrence |
| La règle est-elle suivie ? | **mesuré** : avant/après par règle, réécriture si elle est encore corrigée | non mesuré, ou auto-évalué par le LLM |
| Approbations | aucune ; le bloc se relit et s'édite | menus de validation à chaque ligne (claude-reflect) |
| Secrets | masqués avant d'écrire | stockés tels quels |
| Plateforme | Node seul, Windows / macOS / Linux | Python macOS/Linux (claude-evolve), Go + embeddings (engram) |

## Mesures

Historique réel de l'auteur : 305 transcripts sur 2 mois.

| | |
|---|---|
| Rattrapage complet de l'historique | 116 signaux en 1,9 s |
| Hook `Stop` / `SessionStart` | 0,15 s / 0,24 s |
| Tri | 116 signaux étiquetés en 5 lots, 14 étiquettes, 6 règles prouvées |
| Coût en régime normal | ligne de démarrage ~250 tokens ; tri des signaux ~600 tokens par lot de 8 ; relecture ~1,5k tokens tous les 20 messages ; 0 de plus quand rien n'attend |
| Relecture de l'historique | 8 signaux de plus, surtout des acceptations silencieuses (« Je peux le faire si tu veux. » → « OK, tu peux relancer ») |
| Vocabulaire familier | « c'est nul », « de la merde », « j'aime pas », « wtf » : 13 vrais retours de plus que la première version |

`stats` donne l'indicateur à suivre : attentes répétées pour 100 prompts par mois, et pour chaque règle ses corrections avant / après et le nombre de fois où tu l'as validée depuis. Ces chiffres doivent baisser à mesure que les règles sont suivies.

## Installer

```sh
/plugin marketplace add Samuel871933/swarmup
/plugin install swarmup@swarmup
```

Au premier démarrage, le hook rattrape tout l'historique de `~/.claude/projects`. Pour tout trier d'un coup, dis « swarmup, apprends de mes anciennes sessions ».

## Commandes

Claude les lance seul ; tu peux aussi les lancer avec `node swarmup.mjs <commande>` :

| commande | effet |
|---|---|
| `stats` | indicateur mensuel, effet de chaque règle, étiquettes |
| `show <étiquette\|sN>` | tes mots exacts derrière une étiquette, avec ce que Claude venait de dire |
| `forget <étiquette>` | oublie une règle (supprimer sa ligne fait pareil) |
| `reject <étiquette> "<raison>"` | l'étiquette ne deviendra jamais une règle |
| `learn <étiquette> --scope global\|project "<règle>"` | écrit ou réécrit une règle |
| `note <étiquette>[!\|+] --session <id> "<tes mots>"` | ce que Claude lance quand tu corriges, exiges, valides, choisis ou répètes |
| `review r3=étiquette+ r9=étiquette` | garde les messages relus qui montrent ta façon de travailler, vide la file |
| `tag s1=étiquette s2=- s3=étiquette! s4=étiquette+` | étiquette des signaux (`!` règle énoncée, `+` validation ou habitude) |
| `todo` | ce qui reste à étiqueter et ce qui est prouvé |
| `scan [--again]` | rattrape les transcripts (`--again` relit tout avec les motifs actuels) |

## Tests

```sh
npm test
claude plugin validate .
```

Les tests couvrent le cycle complet (capture → étiquette → preuve → règle → non suivie → réécrite → oubliée), le masquage des secrets, le verrou entre processus parallèles, et le fait qu'un état perdu ou une mémoire étrangère ne soient jamais effacés.

## Limites

- Le format des transcripts de Claude Code n'est pas une API publique : la capture peut casser à une mise à jour. Claude, qui note lui-même, reste alors le détecteur principal.
- Le filet regex ne comprend que le français et l'anglais, et ne voit pas les habitudes : sur l'historique de l'auteur, aucune formulation ne revenait mot pour mot d'une session à l'autre. C'est la relecture par Claude qui les trouve, au sens.
- La file de relecture garde les 40 derniers messages : au-delà, les plus anciens partent sans être relus.
- Le masquage des secrets se fait par motifs : un mot de passe court écrit sans `mot de passe:` devant n'est pas reconnu.
- L'effet avant / après d'une règle est une corrélation sur tes sessions, pas une expérience contrôlée.
- Les règles d'un projet sont liées à son chemin : un repo déplacé repart avec une mémoire de projet vide (les règles globales restent).

## Licence

MIT, voir [LICENSE](LICENSE).
