#!/usr/bin/env node
// swarmup — second brain for Claude Code: learns how the user works from their own corrections.
// Capture is plain code (0 tokens). The model only spends tokens to tag a batch of new signals with a
// label (semantic grouping) and to word a rule once a label is proven: repeated across sessions, or a
// standing instruction ("toujours", "à chaque fois"). Rules that keep being corrected are flagged as broken.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Data lives in Claude's own folder (~/.claude/swarmup), never in a project. Older installs used ~/.swarmup: moved once.
export const HOME = () => process.env.SWARMUP_HOME || path.join(CLAUDE(), 'swarmup');
const CLAUDE = () => process.env.SWARMUP_CLAUDE || path.join(os.homedir(), '.claude');
const SELF = fileURLToPath(import.meta.url);
const START = '<!-- swarmup:start -->', END = '<!-- swarmup:end -->';
export const CFG = { minCount: 3, minSessions: 2, minChoice: 3, batch: 8, staleDays: 7, maxTriage: 6, maxRules: 30, dormantDays: 90, broken: 2, review: 20, maxReview: 40, showReview: 6, maxLearn: 5 }; // maxTriage/showReview/maxLearn keep the SessionStart brief under Claude Code's 10k-char hook limit

// ---------- text ----------
const strip = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’`]/g, "'");
const STOP = new Set(strip(`les des une est pas que qui pour par sur dans avec mais plus tout tous toute cette ces son ses
 leur nous vous ils elle elles moi toi lui ton tes mon mes notre votre aux etre avoir ont sont comme donc alors bien aussi
 encore deja meme quand quoi comment pourquoi oui non nan bon ben bah juste vraiment trop tres peu rien chose truc genre
 voila dois doit peux peut veux veut faut fais fait faire the and for that this with you are not but have was what when your
 can just dont should would could will from they there them then than into also only very more some any all its apres avant
 puis ici maintenant toujours jamais chaque fois desormais always never every each time now`).split(/\s+/));
// Stems: accent-free words ≥3 letters cut to 5 chars (crude, language-agnostic). Used for topic relevance only.
export const stems = text => [...new Set(strip(text).split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)).map(w => w.slice(0, 5)))];

// What the user typed: no pasted blocks, IDE context, reminders, agent reports or command wrappers.
export const cleanPrompt = s => String(s)
  .replace(/<(pasted_content|system-reminder|ide_selection|ide_opened_file|command-[a-z]+|local-command-[a-z]+|task-notification|agent-message)[^>]*>[\s\S]*?<\/\1>/g, ' ')
  .replace(/<[^>\n]{1,80}>/g, ' ').replace(/```[\s\S]*?```/g, ' ').trim();

// Displeasure in everyday words (from the author's real sessions); triage drops the ones that are not about the agent's work.
const NEG = String.raw`\bnul(le)?s?\b|de la merde|pas ouf|pas terrible|\bbof\b|\bnaze|pourri|\bmoche|degueu|a chier|n'importe quoi|rien a voir|hors sujet|\bwtf\b|^\?{2,}|j'aime pas|je n'aime pas|j'aime pas ca|(ca|a quoi ca) sert a (quoi|rien)|t'es sur que|tu es sur que|abuse|c'est casse|t'as (tout )?casse|ca a casse|regression|trop (lent|long|cher|complique)|c'est pire|i don't like|\bsucks\b|useless|broken|terrible|awful`;
// French + English. explicit = a standing rule; correct = fixing or redirecting what the agent did.
const EXPLICIT = /\b(a chaque fois|chaque fois que|toujours|jamais|desormais|dorenavant|a l'avenir|la prochaine fois|n'oublie (pas|jamais)|retiens|souviens[- ]toi|always|never|from now on|every time|each time|next time|remember to|don't forget)\b/;
const CORRECT = /(^(non|nan|nope|no|stop|arrete|pas ca|pas comme ca)\b|je t'ai (dit|demande)|je te l'ai (dit|demande)|on (l'avait|avait) (dit|supprime|decide|retire|enleve)|i told you|i said|encore une fois|pourquoi (tu|t'as|as-tu|on a encore|c'est encore|il y a encore|y a encore|j'ai encore)|c'est pas (ce que|ca)|ce n'est pas (ce que|ca)|au lieu de|plutot que|instead of|pas besoin de|arrete[rz]? (de|le|la|les)|stop (doing|using|asking)|tu (dois|devrais|aurais du|aurais pu)|il (faut|faudrait|fallait)|faut pas|t'as oublie|tu as oublie|you forgot|you should|don't (do|use|ask|add|create)|do not|ne (me )?demande pas|sans (me )?demander|toi[- ]meme|yourself|c'est faux|that's wrong|ca marche pas|ca ne marche pas|toujours pas|still not|doesn't work|pour rappel|je (le )?repete|par contre|quand je (disais|parlais)|je voulais (dire|parler)|^pq\b|inspire[- ]toi|tjrs pas|je te laisse|en autonomie|poursuis seul|continue seul|ne (modifie|touche|change|supprime|push|commit)\w* (rien|pas|jamais)|verifie (bien |d'abord |deja )?(que|qu'|qu)|doit etre|doivent etre|let me|i want you to|make sure)/;
const NEGRX = new RegExp(NEG);
// Approval of what the agent just did: the approach to keep doing (its meaning is in the agent text before it).
const CONFIRM = /^(parfait|nickel|impeccable|exactement|excellent|genial|top|bien joue|bravo|j'adore|c'est (exactement |pile )?(ca|ce que je voulais)|c'est parfait|perfect|exactly|love it|great job|well done|that's (it|exactly))\b/;
// Accepting a proposal without complaint is approval too: "ok"/"go"/"continue" right after the agent proposed or asked.
const ACCEPT = /^(ok|okay|oui|yes|yep|go|vas[- ]y|continue|d'accord|dac|valide|let's go|fais[- ]le|on y va|do it|sounds good)\b/;
const PROPOSED = /\?|propos|recommand|suggest|je peux|veux-tu|tu veux|on part sur|should i|want me|shall i|would you like/i;
const QUESTION = /^(est-ce que|est ce que|tu peux|peux-tu|comment|combien|quel|quelle|quels|what|how|can you|could you|is it|are there)\b[^.!]*\?$/;

// Choices: tech the user asks for by name. Picked again in several projects = a default to propose.
// shortcut: fixed lexicon, ambiguous words left out ("vite", "next", "express" alone); the model's note() covers the rest.
const TECH = ['node','nodejs','sequelize','prisma','typeorm','mongoose','mongodb','postgres','postgresql','mysql','mariadb','sqlite','redis','supabase','firebase',
  'nestjs','fastify','expressjs','react','vuejs','nuxt','nextjs','svelte','angular','tailwind','bootstrap','typescript','python','django','flask','fastapi',
  'php','laravel','symfony','wordpress','prestashop','docker','vercel','netlify','ovh','stripe','threejs','electron','flutter','expo','jest','vitest','playwright','duckdb'];
const TECHRX = new RegExp(`\\b(${TECH.join('|')})\\b`, 'g');
const ALIAS = { nodejs: 'node', postgresql: 'postgres', expressjs: 'express', vuejs: 'vue' };
export const techOf = text => [...new Set([...strip(cleanPrompt(text)).replace(/\b(node|express|vue|next|three)\.js\b/g, '$1js').matchAll(TECHRX)].map(m => ALIAS[m[1]] || m[1]))];

export function signalsOf(text) {
  const t = cleanPrompt(text); if (!t || t.length > 4000) return [];
  const out = [];
  for (const raw of t.split(/(?<=[.!?;])\s+|\n+/)) {
    const s = raw.trim(); if (s.length < 3 || s.length > 400) continue;
    const n = strip(s); const kind = EXPLICIT.test(n) ? 'explicit' : CORRECT.test(n) || NEGRX.test(n) ? 'correct' : CONFIRM.test(n) ? 'confirm' : null;
    if (!kind || kind === 'correct' && QUESTION.test(n) || kind !== 'confirm' && stems(s).length < 2) continue;
    out.push({ kind, text: s.slice(0, 300) });
  }
  return out;
}

// Secrets and emails never reach the journal, even when the user pastes them inside a correction.
export const redact = s => String(s)
  .replace(/\b(sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|xox[abprs]-[\w-]{10,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})/g, '[secret]')
  .replace(/\b((?:pass(?:word|wd)?|mdp|mot de passe|token|secret|api[_ -]?key|cl[eé] api)\s*[:=]\s*)\S+/gi, '$1[secret]')
  .replace(/\b(?=[A-Za-z0-9+/_]*\d)(?=[A-Za-z0-9+/_]*[A-Za-z])[A-Za-z0-9+/_]{32,}={0,2}/g, '[secret]')
  .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]');

// ---------- transcripts ----------
const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b?.type === 'text').map(b => b.text).join('\n') : '';
const SKIP = /^(This session is being continued|Caveat:|<task-notification|<agent-message|\[SYSTEM|Continue from where you left off|\[Request interrupted)/;

// Human prompts (typed or sent mid-turn) with the assistant text just before them (what the user reacted to).
export function promptsOf(lines) {
  const out = []; let prev = '', interrupted = false, cwd = '';
  for (const l of lines) {
    let j; try { j = JSON.parse(l); } catch { continue; }
    if (j.cwd) cwd = j.cwd;
    if (j.isSidechain) continue;
    if (j.type === 'assistant') { const t = textOf(j.message?.content); if (t) prev = t; continue; }
    let text = null;
    if (j.type === 'queue-operation' && j.operation === 'remove' && j.reason === 'absorbed_mid_turn' && typeof j.content === 'string') text = j.content;
    else if (j.type === 'user' && !j.isMeta && !j.isCompactSummary) {
      const c = j.message?.content;
      if (Array.isArray(c) && c.some(b => b?.type === 'tool_result')) { if (JSON.stringify(c).includes('[Request interrupted by user')) interrupted = true; continue; }
      if (j.origin && j.origin.kind !== 'human') continue;
      if (j.turnOrigin && j.turnOrigin !== 'human') continue; // claude -p / SDK runs: a script's prompt, not the user's words
      text = textOf(c);
      if (/^\[Request interrupted by user/.test(text)) { interrupted = true; continue; }
    }
    if (!text || SKIP.test(text.trim())) continue;
    out.push({ ts: j.timestamp, session: j.sessionId, project: cwd, text: redact(text), prev: redact(prev.replace(/\s+/g, ' ').slice(-160)), interrupted });
    interrupted = false;
  }
  return out;
}

// ---------- store ----------
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeAtomic = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, s); fs.renameSync(t, f); };
// One writer at a time: parallel sessions end turns together, and a lost write would duplicate ids or offsets.
export function locked(fn) {
  const f = path.join(HOME(), '.lock'); fs.mkdirSync(HOME(), { recursive: true });
  for (let i = 0; ; i++) {
    try { fs.closeSync(fs.openSync(f, 'wx')); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - fs.statSync(f).mtimeMs > 15e3) { fs.rmSync(f, { force: true }); continue; } } catch { continue; } // left by a killed process
      if (i > 100) throw new Error('state is locked by another session');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try { return fn(); } finally { fs.rmSync(f, { force: true }); }
}
// Copy, not rename: on Windows a rename fails while another session holds a file open, and a fresh scan would then
// start from an empty state and rewrite CLAUDE.md without the rules learned so far. Runs under the lock.
export function migrate() {
  const old = path.join(os.homedir(), '.swarmup');
  if (process.env.SWARMUP_HOME || fs.existsSync(S()) || !fs.existsSync(path.join(old, 'state.json'))) return;
  for (const f of ['journal.jsonl', 'state.json']) if (fs.existsSync(path.join(old, f))) fs.copyFileSync(path.join(old, f), path.join(HOME(), f));
  try { fs.renameSync(old, old + '.migrated'); } catch {} // harmless if it fails: state.json now exists here
}
const J = () => path.join(HOME(), 'journal.jsonl'), S = () => path.join(HOME(), 'state.json');
export const loadState = () => ({ files: {}, sessions: {}, n: 0, tags: {}, rules: {}, rejected: {}, ...readJson(S(), {}) });
export const saveState = st => writeAtomic(S(), JSON.stringify(st));
export const journal = () => { try { return fs.readFileSync(J(), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const norm = p => p ? path.resolve(p).toLowerCase() : '';
const isTmp = p => !p || norm(p).startsWith(norm(os.tmpdir()));
const hash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36); };

// Read the new bytes of one transcript; append its signals to the journal. Returns how many were added.
export function captureFile(file, st) {
  let size; try { size = fs.statSync(file).size; } catch { return 0; }
  const seen = st.files[file] || 0; if (size <= seen) return 0;
  const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(size - seen); fs.readSync(fd, buf, 0, buf.length, seen); fs.closeSync(fd);
  const end = buf.lastIndexOf(10); if (end < 0) return 0;
  st.files[file] = seen + end + 1;
  const rows = [];
  for (const p of promptsOf(buf.subarray(0, end).toString('utf8').split('\n'))) {
    if (!p.session || isTmp(p.project)) continue;
    const s = st.sessions[p.session] ||= { project: norm(p.project), first: p.ts, prompts: 0, words: [], h: [] };
    s.prompts++; s.last = p.ts;
    s.words = [...new Set([...s.words, ...stems(cleanPrompt(p.text)).slice(0, 40)])].slice(-400);
    for (const t of techOf(p.text)) {
      const k = (st.tech ||= {})[t] ||= { projects: [], quotes: [] };
      if (!k.projects.includes(norm(p.project))) { k.projects.push(norm(p.project)); k.quotes.push(`[${proj(p.project)}] ${cleanPrompt(p.text).replace(/\s+/g, ' ').slice(0, 120)}`); }
      k.last = p.ts;
    }
    const sig = signalsOf(p.text);
    const said = cleanPrompt(p.text);
    if (!sig.length && said.length < 120 && ACCEPT.test(strip(said)) && PROPOSED.test(p.prev)) sig.push({ kind: 'confirm', text: said });
    if (p.interrupted && !sig.length && stems(cleanPrompt(p.text)).length >= 2) sig.push({ kind: 'correct', text: cleanPrompt(p.text).slice(0, 300) });
    // Model layer over the 0-token net: every prompt the regex did not flag waits for a batch review by the session model,
    // which sees silent approvals, habits and systems kept in place that no pattern can.
    if (!sig.length && said.length >= 2 && !s.rep?.some(r => overlap(stems(said), r) >= 0.6)) { (st.recent ||= []).push({ r: (st.rn = (st.rn || 0) + 1), ts: p.ts, session: p.session, project: p.project, text: said.replace(/\s+/g, ' ').slice(0, 200), prev: p.prev.slice(-120) }); st.recent = st.recent.slice(-CFG.maxReview); }
    for (const x of sig) {
      const h = hash(strip(x.text) + (x.kind === 'confirm' ? p.prev : '')); if (s.h.includes(h)) continue; // the same sentence re-sent in one session counts once
      if (s.rep?.some(r => overlap(stems(x.text), r) >= 0.6)) continue; // already noted by the model
      s.h.push(h);
      rows.push({ id: 's' + ++st.n, ts: p.ts, session: p.session, project: p.project, ...x, prev: p.prev });
    }
  }
  if (rows.length) { fs.mkdirSync(HOME(), { recursive: true }); fs.appendFileSync(J(), rows.map(r => JSON.stringify(r)).join('\n') + '\n'); }
  return rows.length;
}

export function transcripts() {
  const root = path.join(CLAUDE(), 'projects'); const out = [];
  for (const d of fs.existsSync(root) ? fs.readdirSync(root) : []) {
    let names; try { names = fs.readdirSync(path.join(root, d)); } catch { continue; }
    for (const f of names) if (f.endsWith('.jsonl')) out.push(path.join(root, d, f));
  }
  return out;
}

// ---------- labels ----------
// A label is one expectation of the user, named by the model when it tags signals ("run-tests-yourself").
// "label!" marks a standing instruction: it is proven at once. "-" means noise or a one-off task request.
export function labels(st, rows = journal()) {
  const by = {};
  for (const r of rows) {
    const t = st.tags[r.id]; if (!t || t === '-') continue;
    const name = t.replace(/[!+]$/, ''); const L = by[name] ||= { name, rows: [], standing: false };
    L.rows.push(r); if (t.endsWith('!')) L.standing = true; if (t.endsWith('+')) (L.plus ||= new Set()).add(r.id);
  }
  for (const L of Object.values(by)) {
    L.count = L.rows.length; L.sessions = new Set(L.rows.map(r => r.session)).size; L.projects = new Set(L.rows.map(r => norm(r.project))).size;
    L.last = L.rows.map(r => r.ts).sort().at(-1);
    const rule = st.rules[L.name];
    // Corrections after the rule was written (or last rewritten), in distinct sessions: the rule is not followed.
    // "label+" rows (approved approach, habit kept) prove a rule but never break it; after the rule they confirm it.
    const after = rule?.status === 'active' ? L.rows.filter(r => r.ts > (rule.fixedAt || rule.date)) : [];
    L.broken = new Set(after.filter(r => !L.plus?.has(r.id)).map(r => r.session)).size;
    L.confirmed = after.filter(r => L.plus?.has(r.id)).length;
    L.since = rule?.status === 'forgotten' ? L.rows.filter(r => r.ts > rule.forgotAt).length : 0;
  }
  return by;
}
const proven = L => L.standing || L.count >= CFG.minCount && L.sessions >= CFG.minSessions;

export function todo(st, rows = journal(), now = Date.now()) {
  const L = labels(st, rows);
  const untagged = rows.filter(r => !(r.id in st.tags));
  const stale = untagged.length && now - Date.parse(untagged[0].ts) > CFG.staleDays * 864e5;
  const learn = [], fix = [];
  for (const l of Object.values(L)) {
    const rule = st.rules[l.name];
    l.rule = rule;
    if (rule?.status === 'active') { if (l.broken >= CFG.broken) fix.push(l); continue; }
    if (rule?.status === 'forgotten' && l.since < CFG.minCount) continue;
    if (st.rejected[l.name] || !proven(l)) continue;
    learn.push(l);
  }
  for (const [t, k] of Object.entries(st.tech || {})) {
    const name = 'prefers-' + t;
    if (k.projects.length >= CFG.minChoice && !st.rules[name] && !st.rejected[name] && !learn.some(l => l.name === name))
      learn.push({ name, count: k.projects.length, sessions: k.projects.length, projects: k.projects.length, choice: t, rows: k.quotes.slice(-3).map(text => ({ text })) });
  }
  const rv = st.recent || [], review = rv.length >= CFG.review || rv.length && now - Date.parse(rv[0].ts) > CFG.staleDays * 864e5 ? rv.slice(0, CFG.showReview) : [];
  return { triage: untagged.length >= CFG.batch || stale ? untagged.slice(0, CFG.maxTriage) : [], review, learn: learn.slice(0, CFG.maxLearn), fix, labels: L };
}

const q = (s, n = 150) => `"${s.length > n ? s.slice(0, n) + '…' : s}"`;
const proj = p => path.basename(p || '') || '?';
const overlap = (a, b) => a.filter(x => b.includes(x)).length / Math.max(1, Math.min(a.length, b.length));

// The model is the main detector: it reads every message and understands displeasure in any wording.
export function note(st, label, words, session, project = process.cwd(), now = new Date().toISOString()) {
  words = redact(String(words || '').replace(/\s+/g, ' ').trim());
  if (!/^(-|[a-z0-9][a-z0-9-]*[!+]?)$/i.test(label || '') || !words || !session) throw new Error('usage: note <label|label!|label+|-> --session <id> "<the user\'s words>"');
  const s = st.sessions[session] ||= { project: norm(project), first: now, prompts: 0, words: [], h: [] };
  (s.rep ||= []).push(stems(words));
  const row = { id: 's' + ++st.n, ts: now, session, project, kind: 'reported', text: words.slice(0, 300), prev: '' };
  fs.mkdirSync(HOME(), { recursive: true }); fs.appendFileSync(J(), JSON.stringify(row) + '\n');
  st.tags[row.id] = label.toLowerCase();
  const t = todo(st);
  return [`noted ${row.id}`, ...(t.learn.length || t.fix.length ? [learnPart(t, `node "${SELF}"`)] : [])].join('\n');
}
export function watch(st, session) {
  const known = Object.values(labels(st)).sort((a, b) => b.count - a.count).slice(0, 12).map(l => l.name).join(', ');
  return `swarmup (learns how the user works): run once \`node "${SELF}" note <label> --session ${session} "<their words, short, no quotes, $ or backticks>"\` when the user 1) refuses, corrects or is unhappy with your work (any wording, irony, "???", a bug screenshot) → label; 2) states a standing rule or preference → label!; 3) approves HOW you did something, with or without praise ("parfait", "ok go" to your proposal, keeps using a system you set up) or repeats a habit/workflow they ask for again and again → label+; 4) picks again a stack, library, tool or style → prefers-<thing>+. Label = kebab name of the lasting expectation (reuse one of: ${known || 'none yet'}). Skip one-off tasks that say nothing about how to work.`;
}

export function brief(t) {
  if (!t.triage.length && !t.review?.length && !t.learn.length && !t.fix.length) return '';
  const cmd = `node "${SELF}"`;
  const out = ['<swarmup>', 'swarmup (second brain, learns how the user works). Before the user\'s task, do this in one or two Bash calls, without asking the user:'];
  if (t.triage.length) {
    const known = Object.values(t.labels).sort((a, b) => b.count - a.count).slice(0, 30).map(l => `${l.name}(${l.count})`).join(' ');
    out.push(`1. Tag these new signals (corrections, rules, approvals: read the agent text after ←). Same expectation as a known label → reuse it; a new lasting expectation about HOW to work → a new short kebab label; add "!" if the user states it as a standing rule (always/every time/from now on), "+" if they approve the approach the agent just took or repeat a habit (label it by that approach); "-" for a one-off task request, a bug report, a question or noise.`,
      `Known labels: ${known || '(none yet)'}`);
    for (const r of t.triage) out.push(`${r.id} [${proj(r.project)}] ${q(r.text, 110)}${r.prev ? `  ← after: ${q(r.prev, 70)}` : ''}`);
    out.push(`→ \`${cmd} tag s1=label s2=- s3=label! …\` (it prints what to learn next).`);
  }
  if (t.review?.length) {
    out.push(`2. Review the user's other recent messages (agent text after ←). Keep only those that show how they work: a proposal or system accepted without complaint, a habit or workflow asked again, a preference, a choice. Label them like signals (label, label!, label+); skip plain task requests.`);
    for (const x of t.review) out.push(`r${x.r} [${proj(x.project)}] ${q(x.text, 100)}${x.prev ? `  ← after: ${q(x.prev, 60)}` : ''}`);
    out.push(`→ \`${cmd} review r3=label+ r9=label …\` (no pair if none: it clears the batch).`);
  }
  if (t.learn.length || t.fix.length) out.push(learnPart(t, cmd));
  out.push('Then tell the user in one line what swarmup learned, and go on with their request.', '</swarmup>');
  return out.join('\n');
}
function learnPart(t, cmd) {
  const out = [];
  for (const l of t.learn) out.push(l.choice ? `- learn ${l.name} — the user asked for ${l.choice} in ${l.projects} different projects (a default to PROPOSE first, scope global, unless they say otherwise): ${l.rows.map(r => q(r.text, 110)).join(' / ')}` : `- learn ${l.name} — ${l.count}× in ${l.sessions} sessions, ${l.projects} project(s)${l.standing ? ', stated as a rule' : ''}: ${l.rows.slice(-3).map(r => q(r.text, 110)).join(' / ')}`);
  for (const l of t.fix) out.push(`- REWRITE ${l.name} — rule not followed (corrected again in ${l.broken} sessions): "${l.rule.text}" latest: ${q(l.rows.at(-1).text, 110)}`);
  out.push(`Word each as ONE imperative line in the user's language, concrete and checkable (say how to verify when possible). If it already exists in CLAUDE.md or memory but keeps being corrected, make it stronger or more precise. \`${cmd} learn <label> --scope global|project "<rule>"\` (global = how the user works anywhere, project = this codebase). \`${cmd} reject <label> "<why>"\` if it is a bad practice (skip tests, secrets, force-push, ignore errors) or not a lasting rule.`);
  return out.join('\n');
}

// ---------- rules in CLAUDE.md ----------
// Project rules live in Claude's own memory for that project (~/.claude/projects/<encoded cwd>/memory), never in the repo:
// one native "feedback" memory file per rule, indexed in that folder's MEMORY.md, which Claude Code loads each session.
export function memDir(project) {
  const root = path.join(CLAUDE(), 'projects'), enc = String(project).replace(/[^a-zA-Z0-9]/g, '-');
  let found; try { found = fs.readdirSync(root).find(n => n.toLowerCase() === enc.toLowerCase()); } catch {}
  return path.join(root, found || enc, 'memory');
}
const fileFor = (scope, project) => scope === 'global' ? path.join(CLAUDE(), 'CLAUDE.md') : path.join(memDir(project), 'MEMORY.md');
const tail = r => `<!-- ${r.id} · ${r.count}× ${r.sessions} sessions · ${r.date.slice(0, 10)} -->`;
// known = every rule id the state knows: lines with other ids (state lost or from another machine) are kept, never erased.
export function writeBlock(file, rules, known) {
  const mem = path.basename(file) === 'MEMORY.md', dir = path.dirname(file);
  let src = ''; try { src = fs.readFileSync(file, 'utf8'); } catch {}
  const a = src.indexOf(START), b = src.indexOf(END);
  const keep = known && a >= 0 && b > a ? src.slice(a, b).split('\n').filter(l => { const id = l.match(/<!-- ([a-z0-9-]+) ·/i)?.[1]; return id && !known.has(id); }) : [];
  const kept = keep.map(l => l.match(/<!-- ([a-z0-9-]+) ·/i)[1]);
  const lines = rules.map(r => mem ? `- [${r.id}](swarmup-rule-${r.id}.md) — ${r.text} ${tail(r)}` : `- ${r.text} ${tail(r)}`).concat(keep);
  const body = lines.length ? [START, ...(mem ? [] : ['## Façon de travailler (appris par swarmup — supprime une ligne pour l\'oublier)']), ...lines, END].join('\n') : '';
  const out = (a >= 0 && b > a ? src.slice(0, a) + body + src.slice(b + END.length) : body ? src.replace(/\s*$/, src.trim() ? '\n\n' : '') + body + '\n' : src).replace(/\n{3,}/g, '\n\n');
  if (mem) { // one memory file per rule; files of rules no longer listed are removed
    for (const r of rules) writeAtomic(path.join(dir, `swarmup-rule-${r.id}.md`), `---\nname: swarmup-rule-${r.id}\ndescription: ${r.text.slice(0, 110).replace(/\n/g, ' ')}\nmetadata:\n  type: feedback\n---\n\n${r.text}\n\n**Why:** learned by swarmup from the user's own words (${r.count}× in ${r.sessions} sessions).\n**How to apply:** follow it in this project; \`swarmup show ${r.id}\` gives the user's exact words.\n`);
    // Only files swarmup wrote (its marker line) are removed: Claude's own memories may also start with "swarmup-".
    try { for (const f of fs.readdirSync(dir)) if (/^swarmup-.+\.md$/.test(f) && ![...rules.map(r => r.id), ...kept].some(id => f === `swarmup-rule-${id}.md`) && fs.readFileSync(path.join(dir, f), 'utf8').includes('learned by swarmup from')) fs.rmSync(path.join(dir, f)); } catch {}
  }
  if (out === src) return;
  if (!out.trim() && !mem) { fs.rmSync(file, { force: true }); return; } // a file that only held our block (older versions)
  writeAtomic(file, out);
}
function render(st) {
  const by = {}; for (const r of Object.values(st.rules)) (by[r.file] ||= []).push(...(r.status === 'active' ? [r] : []));
  for (const [file, rules] of Object.entries(by)) writeBlock(file, rules.sort((a, b) => b.count - a.count).slice(0, CFG.maxRules), new Set(Object.keys(st.rules)));
}
// A rule line the user deleted by hand is forgotten: it comes back only if the corrections start again.
export function syncDeleted(st) {
  for (const r of Object.values(st.rules)) {
    if (r.status !== 'active') continue;
    let src; try { src = fs.readFileSync(r.file, 'utf8'); } catch { src = ''; }
    if (!src.includes(`<!-- ${r.id} ·`)) { r.status = 'forgotten'; r.forgotAt = new Date().toISOString(); }
  }
}
// A rule whose topic has not come up in any session for months leaves CLAUDE.md (kept in state).
export function retire(st, now = Date.now()) {
  const recent = Object.values(st.sessions).filter(s => now - Date.parse(s.last || s.first) < CFG.dormantDays * 864e5);
  let n = 0;
  for (const r of Object.values(st.rules)) {
    if (r.status !== 'active' || now - Date.parse(r.date) < CFG.dormantDays * 864e5) continue;
    const keys = stems(r.text);
    if (!recent.some(s => keys.filter(k => s.words.includes(k)).length >= 2)) { r.status = 'dormant'; n++; }
  }
  if (n) render(st);
  return n;
}

// A frequent habit is not always a good one: these never become rules.
export const BAD = /(--no-verify|skip\w* (the )?tests?|sauter les tests|desactiv\w* (les )?(tests?|lint|hooks?)|sans (lancer )?(les )?tests|disable (the )?(tests?|lint|hooks?)|commit\w*.{0,30}(secret|\.env|token|password|mot de passe|cle api|api key)|push\w* (--force|-f)\b|force[- ]push|ignore\w* (les |the )?(erreurs|errors|warnings|lint)|chmod 777|rm -rf \/|sans review|without review)/;

export function learn(st, name, text, scope, rows = journal()) {
  text = redact(String(text || '').replace(/<!--|-->/g, '').replace(/\s+/g, ' ').trim()).slice(0, 400);
  if (name && !/^[a-z0-9][a-z0-9-]*$/i.test(name)) throw new Error(`bad label ${name}`);
  if (!name || !text) throw new Error('usage: learn <label> --scope global|project "<rule>"');
  if (BAD.test(strip(text))) { st.rejected[name] = `bad practice: ${text}`; return `rejected ${name}: bad practice`; }
  const L = labels(st, rows)[name], old = st.rules[name];
  scope ||= old?.scope || (L?.projects > 1 ? 'global' : 'project');
  const project = !L?.rows?.length && old?.file && old.scope === 'project' ? path.dirname(old.file) : L?.rows?.length ? Object.entries(L.rows.reduce((m, r) => (m[r.project] = (m[r.project] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1])[0][0] : process.cwd();
  const now = new Date().toISOString();
  st.rules[name] = { id: name, text, scope, file: fileFor(scope, project), count: L?.count || st.tech?.[name.replace(/^prefers-/, '')]?.projects.length || 1, sessions: L?.sessions || st.tech?.[name.replace(/^prefers-/, '')]?.projects.length || 1,
    date: old?.date || now, fixedAt: old ? now : undefined, status: 'active' };
  if (old && old.file !== st.rules[name].file) writeBlock(old.file, Object.values(st.rules).filter(r => r.status === 'active' && r.file === old.file && r !== st.rules[name]), new Set(Object.keys(st.rules)));
  render(st);
  return `learned ${name} → ${st.rules[name].file}`;
}

export function tag(st, pairs, rows = journal()) {
  const ids = new Set(rows.map(r => r.id)); let n = 0;
  for (const p of pairs) { const m = p.match(/^(s\d+)=(-|[a-z0-9][a-z0-9-]*[!+]?)$/i); if (m && ids.has(m[1])) { st.tags[m[1]] = m[2].toLowerCase(); n++; } }
  const t = todo(st, rows); const out = [`tagged ${n}`];
  if (t.learn.length || t.fix.length) out.push(learnPart(t, `node "${SELF}"`));
  return out.join('\n');
}

// Reviewed messages worth keeping join the journal, already labelled; the batch is cleared either way.
export function review(st, pairs) {
  const by = Object.fromEntries((st.recent || []).map(x => ['r' + x.r, x])); const rows = [];
  for (const p of pairs) {
    const m = p.match(/^(r\d+)=([a-z0-9][a-z0-9-]*[!+]?)$/i), x = m && by[m[1]]; if (!x) continue;
    const row = { id: 's' + ++st.n, ts: x.ts, session: x.session, project: x.project, kind: 'reviewed', text: x.text, prev: x.prev };
    rows.push(row); st.tags[row.id] = m[2].toLowerCase();
  }
  if (rows.length) { fs.mkdirSync(HOME(), { recursive: true }); fs.appendFileSync(J(), rows.map(r => JSON.stringify(r)).join('\n') + '\n'); }
  st.recent = (st.recent || []).slice(CFG.showReview); // only the batch the brief showed
  const t = todo(st); return [`reviewed, kept ${rows.length}`, ...(t.learn.length || t.fix.length ? [learnPart(t, `node "${SELF}"`)] : [])].join('\n');
}

export function stats(st, rows = journal()) {
  const months = {};
  for (const s of Object.values(st.sessions)) { if (s.prompts < 2) continue; const m = months[s.first.slice(0, 7)] ||= { s: 0, p: 0, c: 0 }; m.s++; m.p += s.prompts; }
  for (const r of rows) { const m = months[st.sessions[r.session]?.first?.slice(0, 7)]; if (m && st.tags[r.id] && st.tags[r.id] !== '-') m.c++; }
  const out = ['month    sessions prompts   repeated asks (tagged)  per 100 prompts'];
  for (const [m, v] of Object.entries(months).sort()) out.push(`${m} ${String(v.s).padStart(8)} ${String(v.p).padStart(7)} ${String(v.c).padStart(23)} ${(100 * v.c / v.p).toFixed(1).padStart(16)}`);
  const L = labels(st, rows);
  out.push('', `signals ${rows.length}, tagged ${Object.keys(st.tags).length}, labels ${Object.keys(L).length}`, '', 'rules:');
  // Does each rule pay? Its label's corrections per 100 sessions before vs after it was written.
  const ses = Object.values(st.sessions).filter(s => s.prompts >= 2), per = (n, d) => d ? (100 * n / d).toFixed(1) : '–';
  for (const r of Object.values(st.rules)) {
    const b = ses.filter(s => s.first < r.date).length, rs = (L[r.id]?.rows || []).filter(x => !L[r.id].plus?.has(x.id)), rb = rs.filter(x => x.ts < r.date).length;
    out.push(`- [${r.status}] ${r.id}: ${r.text.slice(0, 90)} — corrections per 100 sessions ${per(rb, b)} before → ${per(rs.length - rb, ses.length - b)} after; corrected again in ${L[r.id]?.broken || 0} sessions, approved ${L[r.id]?.confirmed || 0}×`);
  }
  out.push('', 'labels:');
  for (const l of Object.values(L).sort((a, b) => b.count - a.count)) out.push(`- ${l.name}${l.standing ? '!' : ''} ${l.count}×${l.plus ? ` (${l.plus.size} approvals)` : ''} ${l.sessions}s ${l.projects}p${proven(l) ? ' proven' : ''}`);
  return out.join('\n');
}

// Sessions older than twice the dormancy window keep their counts for stats but drop their word lists.
export function prune(st, now = Date.now()) {
  for (const s of Object.values(st.sessions)) if (s.words?.length && now - Date.parse(s.last || s.first) > 2 * CFG.dormantDays * 864e5) { s.words = []; s.h = []; delete s.rep; }
}
const stdin = () => { try { return JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { return {}; } };
export function main(argv) {
  const [cmd, ...a] = argv; const st = loadState();
  const save = r => (saveState(st), r);
  switch (cmd) {
    case 'capture': { const h = stdin(); if (h.transcript_path) captureFile(h.transcript_path, st); return save(''); } // Stop hook
    case 'session': { const h = stdin(); for (const f of transcripts()) captureFile(f, st); syncDeleted(st); retire(st); prune(st); return save([h.session_id ? watch(st, h.session_id) : '', brief(todo(st))].filter(Boolean).join('\n')); } // SessionStart hook
    case 'scan': { let n = 0;
      // --again: re-read all history with the current patterns; known sentences are skipped (per-session hashes), tags kept.
      if (a[0] === '--again') { st.files = {}; for (const s of Object.values(st.sessions)) { s.prompts = 0; s.words = []; } } const f = transcripts(); for (const x of f) n += captureFile(x, st); return save(`swarmup: ${n} new signals from ${f.length} transcripts`); }
    case 'todo': return brief({ ...todo(st), triage: journal().filter(r => !(r.id in st.tags)).slice(0, CFG.maxTriage) }) || 'swarmup: nothing to do';
    case 'tag': return save(tag(st, a));
    case 'review': return save(review(st, a));
    case 'note': { const i = a.indexOf('--session'); const sid = i >= 0 ? a.splice(i, 2)[1] : undefined; return save(note(st, a[0], a.slice(1).join(' '), sid)); }
    case 'learn': { const i = a.indexOf('--scope'); const scope = i >= 0 ? a.splice(i, 2)[1] : undefined; return save(learn(st, a[0], a.slice(1).join(' '), scope)); }
    case 'reject': st.rejected[a[0]] = a.slice(1).join(' ') || 'rejected'; return save(`rejected ${a[0]}`);
    case 'forget': { const r = st.rules[a[0]]; if (!r) return `no rule ${a[0]}`; r.status = 'forgotten'; r.forgotAt = new Date().toISOString(); render(st); return save(`forgot ${a[0]}`); }
    case 'stats': return stats(st);
    case 'show': return journal().filter(r => (st.tags[r.id] || '').replace(/[!+]$/, '') === a[0] || r.id === a[0]).map(r => `${r.id} ${r.ts?.slice(0, 10)} [${proj(r.project)}] ${r.text}\n   ← ${r.prev}`).join('\n') || `nothing for ${a[0]}`;
    default: return 'usage: swarmup scan | todo | tag s1=label … | learn <label> [--scope global|project] "<rule>" | reject <label> "<why>" | forget <label> | show <label|sN> | stats';
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  try { const out = locked(() => (migrate(), main(process.argv.slice(2)))); if (out) console.log(out); }
  catch (e) { if (!/^(capture|session)$/.test(process.argv[2] || '')) { console.error(`swarmup: ${e.message}`); process.exitCode = 1; } } // hooks never block a session
}
