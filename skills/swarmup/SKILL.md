---
name: swarmup
description: Second brain that learns how the user works (disagreements, standing rules, approved approaches, choices and habits) and writes proven rules into CLAUDE.md. Use when a <swarmup> block is in context, or the user says "swarmup", asks what Claude has learned about them, wants to review, add or forget a learned rule, or asks to learn from past sessions.
---

# swarmup — the user's second brain

You are the main detector, and you learn from everything that says how the user works, not only from displeasure.
Note it once with `note`, already labelled (the session-start line gives the exact command):
- they refuse, correct or are unhappy with your work, in any wording (irony, "???", a screenshot) → `label`;
- they state a standing rule or preference → `label!`;
- they approve HOW you did something, or ask again for the same habit or workflow → `label+`;
- they pick again a stack, library, tool or style → `prefers-<thing>+`.
`+` rows prove a rule like corrections do, but never mark it as broken; after the rule is written they confirm it.

The hooks do the cheap part, at zero tokens, as a safety net for what you miss:
- At each Stop, they capture the user's corrections and standing instructions from the transcript, in French or English.
  That covers what the user types and what they send mid-turn.
- At each SessionStart, they catch up on every transcript and print a `<swarmup>` block only when there is something to do.

- Every other user message (short, with your text before it) waits in a review queue; every 20 messages the `<swarmup>`
  block lists them for you to review in one batch.

Your part is the semantic one. Keep it to one or two Bash calls and never ask the user's approval:

1. **Tag.** Give each signal a kebab label naming the lasting expectation behind it, such as `run-checks-yourself` or
   `match-mockup-pixel`. Reuse a known label when it is the same expectation in other words: that is how repeats get counted.
   - `label!` marks a standing rule the user states (always, every time, from now on).
   - `label+` marks an approval of the approach the agent just took (read the text after ←) or a repeated habit.
   - `-` marks a one-off task request, a bug report, a plain question or noise. Most signals are `-`. Be strict.
2. **Review.** For queued messages, keep only what shows how the user works: a proposal or system accepted without
   complaint is approved (`label+`) even with no praise. Skip plain task requests. `review` with no pair clears the queue.
3. **Learn.** A label is proven at 3 times in 2 sessions, or at once with `!`. Word its rule as one imperative line in the
   user's language. Make it concrete and checkable: say how to verify when you can, for example "compare a screenshot of
   the mockup and of the render before saying it is done".
   - Scope `global` when it is about how the user works, `project` when it is about this codebase.
   - If CLAUDE.md or memory already holds it, it is being broken: write it stronger and more precise.
4. **Rewrite.** A `REWRITE` item is a rule the user corrected again in 2 or more sessions after it was written. Reword it
   with the same label so it is followed: more specific, with a check, or with a stated trigger.
5. **Reject** bad practices, even frequent ones: skipping tests or hooks, committing secrets, force-push, ignoring errors.
   The script also rejects them by pattern.

Then tell the user in one line what was learned, and go on with their request.

## Commands
Run `node <this skill's base directory>/../../swarmup.mjs <cmd>`:

| cmd | does |
|---|---|
| `todo` | everything untagged plus what is proven: use it for a backfill or a review on request |
| `note <label>[!\|+] --session <id> "<the user's words>"` | the main detector: corrections, rules, approvals, habits, choices (the session-start line gives the id and known labels) |
| `review r3=label+ r9=label` | keeps the reviewed messages that show how the user works (accepted proposal, repeated habit, preference), clears the queue |
| `tag s12=label s13=- s14=label! s15=label+` | tags signals and prints what is now proven |
| `learn <label> --scope global\|project "<rule>"` | writes or rewrites the rule in the `swarmup` block of CLAUDE.md |
| `reject <label> "<why>"` | the label never becomes a rule |
| `forget <label>` | removes the rule; deleting its line in CLAUDE.md by hand does the same |
| `show <label\|sN>` | the user's exact words behind a label, with what the agent had just said |
| `stats` | corrections per 100 prompts by month (the KPI: it should go down), rules, labels |

## Notes
- Data lives in Claude's own folder, never in a project: `~/.claude/swarmup/` (`journal.jsonl`, `state.json`).
  Secrets and emails are redacted before anything is written.
- Rules live between `<!-- swarmup:start -->` and `<!-- swarmup:end -->`: in `~/.claude/CLAUDE.md` (global), or in
  Claude's memory for that project (`~/.claude/projects/<project>/memory/`: one `swarmup-rule-<label>.md` feedback
  file per rule, indexed in its `MEMORY.md`). Never in the repo. Text outside the block, and memory files swarmup did
  not write, are never touched; a rule line the state does not know is kept.
- When you run `note`, keep the user's words short and free of quotes, `$` and backticks (they go through a shell).
- After 90 days with no session touching a rule's topic, the rule is retired from CLAUDE.md.
- `stats` shows, for each rule, its label's corrections per 100 sessions before and after it was written.
