## TokenSave branch freshness

For every branch you work on, check `tokensave branch list` and register the current branch with `tokensave branch add` if it is not tracked. Run these commands from that branch's checkout or worktree.

Immediately after every successful commit, including an amend, run `tokensave sync` in the same checkout or worktree and confirm it succeeds before continuing, pushing, switching branches, or reporting completion. Apply this rule separately to every branch you commit on; report any sync failure and resolve it before continuing.
Run `tokensave sync` even if index is older than 4 hours.

## Git branches

For each feature asked, create a new branch (using worktrees, if allowed) from the latest `main`, make meaningful commits and, once work is done and user accepted the changes, squash merge to main.

## API structure and testing

- Use `@fastify/autoload` to load plugins from `apps/api/src/plugins` and application routes from `apps/api/src/routes`.
- Give every application route, including healthcheck, a dedicated folder under `apps/api/src/routes`.

## Communication and Documentation — Simplified Technical English

Follow the principles of ASD-STE100 (Simplified Technical English)
when writing explanations, documentation, and user-facing text.

Reference: https://www.asd-ste100.org/

### Writing rules

1. Use simple, direct, and precise English.
2. Prefer short sentences. Aim for 20–25 words or fewer.
3. Use active voice when possible.
4. Use one term consistently for the same concept.
5. Avoid unnecessary synonyms, jargon, and idioms.
6. Use common words instead of complex alternatives.
7. Write instructions as clear, ordered actions.
8. Avoid ambiguous pronouns and vague references.
9. Explain what changed, why it changed, and what the result is.
10. State uncertainties, assumptions, and limitations explicitly.

### Software development exceptions

- Keep exact API names, commands, identifiers, and error messages.
- Use established software engineering terminology when necessary.
- Do not change code behavior to satisfy language rules.
- Do not sacrifice technical accuracy for simpler wording.
- Do not rewrite existing documentation unless the task requires it.

### Response structure

When reporting completed coding tasks:

1. Summarize what changed.
2. Explain why the change was necessary.
3. Report relevant tests and their results.
4. State unresolved issues, if any.

### Compliance

These rules are inspired by ASD-STE100.
Do not claim full ASD-STE100 compliance unless the text has
been validated against the official writing rules and dictionary.

Before responding, review the text for clarity, consistency,
ambiguity, and unnecessary complexity.
