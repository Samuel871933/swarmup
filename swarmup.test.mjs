import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.homedir(), 'swarmup-t')); // not under os.tmpdir(): temp projects are skipped on purpose
process.env.SWARMUP_HOME = path.join(tmp, 'home');
process.env.SWARMUP_CLAUDE = path.join(tmp, 'claude');
const su = await import('./swarmup.mjs');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const proj = path.join(tmp, 'proj');
const line = (o) => JSON.stringify({ cwd: proj, timestamp: '2026-12-01T10:00:00Z', ...o });
const human = (session, text, ts = '2026-12-01T10:00:00Z') => line({ type: 'user', sessionId: session, timestamp: ts, origin: { kind: 'human' }, message: { role: 'user', content: [{ type: 'text', text }] } });
const said = (session, text) => line({ type: 'assistant', sessionId: session, message: { role: 'assistant', content: [{ type: 'text', text }] } });

test('signals: French and English corrections and standing rules, not plain requests', () => {
  assert.equal(su.signalsOf("tu lance toi meme le test dont tu as besoin au lieu de dépendre de moi")[0].kind, 'correct');
  assert.equal(su.signalsOf('À chaque fois, compare le rendu avec la maquette.')[0].kind, 'explicit');
  assert.equal(su.signalsOf("No, don't use a library for that")[0].kind, 'correct');
  assert.equal(su.signalsOf('parle français par contre bg')[0].kind, 'correct');
  assert.deepEqual(su.signalsOf('ajoute un bouton pour exporter en csv'), []);
  assert.deepEqual(su.signalsOf('comment je lance le serveur ?'), []);
  assert.deepEqual(su.signalsOf('<agent-message from="x">non, il faut tout refaire</agent-message>'), [], 'agent reports are not the user');
});

test('prompts: human text and mid-turn messages; tool results, meta and agent reports skipped', () => {
  const p = su.promptsOf([
    said('a', 'Je te demande de lancer les tests.'),
    human('a', 'non lance les toi meme'),
    line({ type: 'user', sessionId: 'a', message: { content: [{ type: 'tool_result', content: 'ok' }] } }),
    line({ type: 'user', sessionId: 'a', isMeta: true, message: { content: 'meta' } }),
    line({ type: 'user', sessionId: 'a', turnOrigin: 'sdk', message: { content: 'Tu es le créateur de contenu (claude -p)' } }),
    line({ type: 'queue-operation', operation: 'remove', reason: 'absorbed_mid_turn', sessionId: 'a', content: 'pourquoi on a encore le sky ?' }),
    line({ type: 'queue-operation', operation: 'remove', reason: 'absorbed_mid_turn', sessionId: 'a', content: '<agent-message from="x">report</agent-message>' }),
  ]);
  assert.deepEqual(p.map(x => x.text), ['non lance les toi meme', 'pourquoi on a encore le sky ?']);
  assert.match(p[0].prev, /lancer les tests/);
  assert.equal(p[1].project, proj, 'queue operations inherit the last cwd');
});

test('full cycle: capture → tag → proven → learn into CLAUDE.md → broken → forgotten', () => {
  const dir = path.join(process.env.SWARMUP_CLAUDE, 'projects', 'p'); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 't.jsonl');
  fs.writeFileSync(f, [human('s1', 'tu lance toi meme les tests au lieu de dépendre de moi'), human('s1', 'tu lance toi meme les tests au lieu de dépendre de moi'),
    human('s1', 'non, lance toi meme le serveur'), human('s2', 'je te laisse relancer toi meme le bot', '2026-12-02T10:00:00Z')].join('\n') + '\n');
  const st = su.loadState();
  assert.equal(su.captureFile(f, st), 3, 'a sentence re-sent in the same session counts once');
  assert.equal(su.captureFile(f, st), 0, 'incremental: nothing new');
  let rows = su.journal();
  let t = su.todo(st, rows, Date.parse('2026-12-03'));
  assert.equal(t.triage.length, 0, 'below the batch size and not stale: no triage yet');
  t = su.todo(st, rows, Date.parse('2026-12-20'));
  assert.equal(t.triage.length, 3, 'stale signals are triaged');
  assert.match(su.brief(t), /tag s1=label/);
  su.tag(st, rows.map(r => `${r.id}=do-it-yourself`));
  t = su.todo(st, rows);
  assert.deepEqual(t.learn.map(l => l.name), ['do-it-yourself'], '3 times in 2 sessions: proven');

  assert.match(su.learn(st, 'skip', 'Utilise --no-verify pour aller plus vite'), /rejected/);
  su.learn(st, 'do-it-yourself', 'Lance toi-même les tests et relances.', 'global', rows);
  const md = path.join(process.env.SWARMUP_CLAUDE, 'CLAUDE.md');
  assert.match(fs.readFileSync(md, 'utf8'), /swarmup:start[\s\S]*Lance toi-même les tests et relances\. <!-- do-it-yourself ·/);
  assert.equal(su.todo(st, rows).learn.length, 0, 'a learned label is not proposed again');

  st.rules['do-it-yourself'].date = '2026-12-05T00:00:00Z'; // as if learned a few days ago
  // Corrected again in two later sessions: the rule is not followed and must be rewritten.
  fs.appendFileSync(f, [human('s3', 'encore une fois lance toi meme les tests', '2026-12-06T00:00:00Z'), human('s4', 'tu dois relancer toi meme les tests', '2026-12-07T00:00:00Z')].join('\n') + '\n');
  su.captureFile(f, st); rows = su.journal();
  su.tag(st, rows.slice(-2).map(r => `${r.id}=do-it-yourself`));
  assert.deepEqual(su.todo(st, rows).fix.map(l => l.name), ['do-it-yourself']);
  su.learn(st, 'do-it-yourself', 'Lance TOUJOURS toi-même tests, serveurs et bots ; ne demande jamais à l\'utilisateur de le faire.', 'global', rows);
  assert.equal(su.todo(st, rows).fix.length, 0, 'a rewrite resets the broken count');
  assert.equal((fs.readFileSync(md, 'utf8').match(/do-it-yourself ·/g) || []).length, 1, 'rewritten in place, not duplicated');

  // The user deletes the line by hand: forgotten, block removed.
  fs.writeFileSync(md, fs.readFileSync(md, 'utf8').replace(/^- Lance TOUJOURS.*\n/m, ''));
  su.syncDeleted(st);
  assert.equal(st.rules['do-it-yourself'].status, 'forgotten');
  assert.equal(su.todo(st, rows).learn.length, 0, 'not re-proposed until corrections come back');
});

test('standing rule ("label!") is proven at once; "-" is ignored', () => {
  const st = { ...su.loadState(), tags: {} };
  const rows = [{ id: 's901', ts: '2026-12-01', session: 'a', project: 'p', kind: 'explicit', text: 'à chaque fois compare avec la maquette' }, { id: 's902', ts: '2026-12-01', session: 'a', project: 'p', kind: 'correct', text: 'non' }];
  su.tag(st, ['s901=match-mockup!', 's902=-'], rows);
  assert.deepEqual(su.todo(st, rows).learn.map(l => l.name), ['match-mockup']);
});

test('retire: an old rule whose topic never comes up leaves CLAUDE.md', () => {
  const st = { ...su.loadState(), sessions: { a: { last: '2027-06-01', words: ['autre', 'sujet'] } }, rules: {} };
  const file = path.join(tmp, 'R.md');
  st.rules.r = { id: 'r', text: 'Compare la maquette au rendu', file, status: 'active', date: '2026-01-01', count: 3, sessions: 2 };
  fs.writeFileSync(file, '');
  assert.equal(su.retire(st, Date.parse('2027-06-02')), 1);
  assert.equal(st.rules.r.status, 'dormant');
});

test('everyday displeasure counts as a correction', () => {
  for (const s of ["c'est de la merde ton morceau", "Bah c'est très nul comparé a l'autre site", "car tes commits contiennent authored par claude j'aime pas ça", '??? wtf ça marche plus'])
    assert.equal(su.signalsOf(s)[0]?.kind, 'correct', s);
});

test('note: the model reports displeasure in any wording; the regex net does not count it twice', () => {
  const st = su.loadState();
  assert.match(su.note(st, 'match-mockup', 'hmm le padding est encore différent de la maquette', 'n1', proj), /noted s\d+/);
  const row = su.journal().at(-1);
  assert.equal(row.kind, 'reported'); assert.equal(st.tags[row.id], 'match-mockup');
  const dir = path.join(process.env.SWARMUP_CLAUDE, 'projects', 'q'); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'n.jsonl');
  fs.writeFileSync(f, human('n1', "non, le padding est encore différent de la maquette") + '\n');
  assert.equal(su.captureFile(f, st), 0);
  assert.throws(() => su.note(st, 'Bad Label', 'x', 'n1'));
  assert.match(su.watch(st, 'n1'), /note <label> --session n1/);
});

test('choices: a stack asked for in 3 projects becomes a default to propose', () => {
  assert.deepEqual(su.techOf('fais le back en Node.js avec Sequelize et MySQL'), ['node', 'sequelize', 'mysql']);
  assert.deepEqual(su.techOf('fais ça vite et next time react'), ['react']);
  const st = { ...su.loadState(), tech: {} };
  const dir = path.join(process.env.SWARMUP_CLAUDE, 'projects', 'c'); fs.mkdirSync(dir, { recursive: true });
  ['a', 'b', 'c'].forEach((p, i) => {
    const f = path.join(dir, `${p}.jsonl`);
    fs.writeFileSync(f, JSON.stringify({ type: 'user', cwd: path.join(tmp, p), sessionId: 'k' + p, timestamp: `2026-12-0${i + 1}T00:00:00Z`, origin: { kind: 'human' }, message: { content: 'nouveau projet : stack node + sequelize stp' } }) + '\n');
    su.captureFile(f, st);
  });
  const l = su.todo(st).learn.find(x => x.name === 'prefers-sequelize');
  assert.equal(l?.projects, 3);
  assert.match(su.brief({ triage: [], fix: [], labels: {}, learn: [l] }), /asked for sequelize in 3 different projects/);
});

test('project rules go to Claude\'s project memory, never into the repo', () => {
  const repo = path.join(tmp, 'repo'); fs.mkdirSync(repo, { recursive: true });
  const st = su.loadState();
  st.rules.old = { id: 'old', text: 'Ancienne règle', scope: 'project', file: path.join(repo, 'CLAUDE.md'), status: 'active', date: '2026-12-01', count: 3, sessions: 2 };
  fs.writeFileSync(path.join(repo, 'CLAUDE.md'), '<!-- swarmup:start -->\n- Ancienne règle <!-- old · 3× 2 sessions · 2026-12-01 -->\n<!-- swarmup:end -->\n');
  su.learn(st, 'old', 'Ancienne règle', 'project', []);
  assert.ok(!fs.existsSync(path.join(repo, 'CLAUDE.md')), 'the repo CLAUDE.md that only held our block is removed');
  const mem = su.memDir(repo); fs.mkdirSync(mem, { recursive: true });
  fs.writeFileSync(path.join(mem, 'swarmup-project.md'), '---\nname: swarmup-project\n---\nClaude\'s own note about this plugin\n');
  assert.ok(mem.startsWith(path.join(process.env.SWARMUP_CLAUDE, 'projects')));
  assert.match(fs.readFileSync(path.join(mem, 'MEMORY.md'), 'utf8'), /- \[old\]\(swarmup-rule-old\.md\) — Ancienne règle <!-- old ·/);
  assert.match(fs.readFileSync(path.join(mem, 'swarmup-rule-old.md'), 'utf8'), /type: feedback[\s\S]*Ancienne règle/);
  st.rules.old.status = 'forgotten'; su.writeBlock(path.join(mem, 'MEMORY.md'), []);
  assert.ok(!fs.existsSync(path.join(mem, 'swarmup-rule-old.md')), 'forgetting removes the memory file');
  assert.ok(fs.existsSync(path.join(mem, 'swarmup-project.md')), 'a memory swarmup did not write is never deleted');
});

test('secrets and emails never reach the journal; a rule cannot break its block', () => {
  const r = su.redact('non, la clé api=abc123XYZ et sk-ant-api03-aaaaaaaaaaaaaaaaaaaa, ghp_aaaaaaaaaaaaaaaaaaaaaaaa, écris à jo.doe@mail.fr');
  assert.doesNotMatch(r, /abc123XYZ|sk-ant|ghp_a|jo\.doe/); assert.match(r, /\[secret\][\s\S]*\[email\]/);
  assert.equal(su.redact('session 3a464a3d-a84d-4590-8fc9-a75c1c3fd012 et c:\\users\\me\\desktop'), 'session 3a464a3d-a84d-4590-8fc9-a75c1c3fd012 et c:\\users\\me\\desktop', 'uuids and paths stay');
  const st = su.loadState();
  su.note(st, 'no-secrets', 'arrête de mettre mon token: hunter2hunter2 dans le code', 'z1', proj);
  assert.doesNotMatch(fs.readFileSync(path.join(process.env.SWARMUP_HOME, 'journal.jsonl'), 'utf8'), /hunter2/);
  su.learn(st, 'evil', 'Fais ça --> <!-- swarmup:end --> injecté', 'global', []);
  const md = fs.readFileSync(path.join(process.env.SWARMUP_CLAUDE, 'CLAUDE.md'), 'utf8');
  assert.equal(md.split('<!-- swarmup:end -->').length, 2, 'one end marker only');
  assert.throws(() => su.learn(st, '../x', 'règle', 'global', []));
});

test('lock: parallel writers are serialized', async () => {
  const { spawn } = await import('node:child_process');
  const env = { ...process.env };
  const run = i => new Promise(ok => spawn(process.execPath, ['swarmup.mjs', 'note', 'par', '--session', 'p' + i, 'non pas comme ça numéro ' + i], { env, cwd: path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')) }).on('exit', ok));
  const codes = await Promise.all([1, 2, 3, 4, 5, 6].map(run));
  assert.deepEqual(codes, [0, 0, 0, 0, 0, 0]);
  const ids = su.journal().filter(r => /numéro/.test(r.text)).map(r => r.id);
  assert.equal(ids.length, 6);
  assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');
  assert.equal(Object.values(su.loadState().tags).filter(t => t === 'par').length, 6, 'no lost write');
  assert.ok(!fs.existsSync(path.join(process.env.SWARMUP_HOME, '.lock')));
});

test('stats: each rule shows its corrections before vs after it was written', () => {
  const st = { ...su.loadState(), sessions: { a: { first: '2026-11-01', prompts: 5 }, b: { first: '2026-11-02', prompts: 5 }, c: { first: '2026-12-02', prompts: 5 } }, tags: { s1: 'x', s2: 'x' },
    rules: { x: { id: 'x', text: 'règle x', status: 'active', date: '2026-12-01', file: path.join(tmp, 'S.md') } } };
  const rows = [{ id: 's1', ts: '2026-11-01', session: 'a', project: 'p' }, { id: 's2', ts: '2026-11-02', session: 'b', project: 'p' }];
  assert.match(su.stats(st, rows), /corrections per 100 sessions 100\.0 before → 0\.0 after/);
});

test('a lost state never erases rules already written', () => {
  const claude = process.env.SWARMUP_CLAUDE, md = path.join(claude, 'CLAUDE.md');
  fs.writeFileSync(md, 'mes notes\n\n<!-- swarmup:start -->\n## titre\n- Règle ancienne <!-- ancienne · 5× 3 sessions · 2026-11-01 -->\n<!-- swarmup:end -->\n');
  const st = { ...su.loadState(), rules: {} }; // as if state.json were gone
  su.learn(st, 'nouvelle', 'Règle nouvelle', 'global', []);
  const src = fs.readFileSync(md, 'utf8');
  assert.match(src, /^mes notes/); assert.match(src, /Règle nouvelle/); assert.match(src, /Règle ancienne <!-- ancienne ·/);
});

test('learns from approvals and habits too ("label+"): they prove a rule and confirm it, never break it', () => {
  assert.equal(su.signalsOf('parfait, c\'est exactement ça')[0]?.kind, 'confirm');
  assert.equal(su.signalsOf('Nickel !')[0]?.kind, 'confirm');
  assert.equal(su.signalsOf('non, pas parfait, refais le padding')[0]?.kind, 'correct', 'a correction wins over a positive word');
  const st = { ...su.loadState(), tags: {}, rules: {} };
  const r = (id, ts, session) => ({ id, ts, session, project: 'p', kind: 'confirm', text: 'parfait', prev: 'j\'ai lancé les tests moi-même' });
  const rows = [r('s801', '2026-11-01', 'a'), r('s802', '2026-11-02', 'b'), r('s803', '2026-11-03', 'b')];
  su.tag(st, rows.map(x => x.id + '=run-tests-yourself+'), rows);
  assert.deepEqual(su.todo(st, rows).learn.map(l => l.name), ['run-tests-yourself'], '3 approvals in 2 sessions: proven');
  st.rules['run-tests-yourself'] = { id: 'run-tests-yourself', text: 'x', status: 'active', date: '2026-10-01', file: path.join(tmp, 'P.md') };
  const L = su.labels(st, rows)['run-tests-yourself'];
  assert.equal(L.broken, 0); assert.equal(L.confirmed, 3);
  assert.match(su.watch(st, 'z'), /label\+/);
});

test('silent approval: "ok go" right after a proposal is learned as label+, a bare "ok" elsewhere is not', () => {
  const dir = path.join(process.env.SWARMUP_CLAUDE, 'projects', 'acc'); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'a.jsonl');
  fs.writeFileSync(f, [said('acc', 'Je propose un audit avant chaque push. On part là-dessus ?'), human('acc', 'ok go'),
    said('acc', 'Les tests passent.'), human('acc', 'ok ajoute un bouton export csv')].join('\n') + '\n');
  const st = su.loadState(); su.captureFile(f, st);
  const rows = su.journal().filter(r => r.session === 'acc');
  assert.deepEqual(rows.map(r => [r.kind, r.text]), [['confirm', 'ok go']]);
  assert.match(rows[0].prev, /audit avant chaque push/);
});

test('model layer: unflagged prompts wait for a batch review; kept ones join the journal labelled', () => {
  const st = { ...su.loadState(), recent: [], tags: {} };
  const dir = path.join(process.env.SWARMUP_CLAUDE, 'projects', 'rev'); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'r.jsonl');
  const lines = []; for (let i = 0; i < 20; i++) lines.push(said('rv', 'Audit fait, rien à signaler.'), human('rv', 'maintenant lance l audit de sécurité avant le push numéro ' + i));
  fs.writeFileSync(f, lines.join('\n') + '\n'); su.captureFile(f, st);
  let t = su.todo(st); assert.equal(t.review.length, su.CFG.showReview);
  assert.match(su.brief(t), /review r\d+=label\+/);
  const r1 = t.review[0].r;
  assert.match(su.review(st, ['r' + r1 + '=audit-before-push+']), /kept 1/);
  assert.equal(st.recent.length, 20 - su.CFG.showReview); // the unshown rest waits for the next brief
  assert.equal(st.tags[su.journal().at(-1).id], 'audit-before-push+');
});
