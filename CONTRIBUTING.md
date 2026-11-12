# Contributing

Requirements: Node >= 22.13.

```
npm ci
npm run typecheck
npm test
npm run build
```

- Tests use fixtures. Anonymise any captured LinkedIn HTML (names, URLs, photos) before committing it; raw captures go in `tests/fixtures/raw/`, which is git-ignored.
- One browser owns the LinkedIn session. Do not add code that signals, restarts or takes over another running instance.
- Keep changes small, with a test, and run the three commands above before opening a PR.
- Design notes live in `docs/superpowers/specs` and `docs/superpowers/plans`.
