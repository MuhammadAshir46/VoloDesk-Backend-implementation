# GitHub Actions — CI Workflows

Phase 13-D (Chunk 13-D) — test-only CI, no deployment.

## Workflows

### `ci.yml`

Runs on:
- Push to `main`
- Pull requests targeting `main`
- Manual `workflow_dispatch`

### Jobs

| Job | Purpose | Runtime | Needs |
| --- | --- | --- | --- |
| `checks` | Fast static checks + config tests | ~30-60s | — |
| `test` | Full test suite with PostgreSQL 16.4 + Redis 7.4 | ~10-15 min | `checks` |
| `docker-build` | Validates `docker/Dockerfile` builds cleanly | ~3-5 min | `checks` |

`test` and `docker-build` are gated on `checks` — they only run if static checks pass. This gives fast fail-fast feedback and saves CI minutes on trivial mistakes.

## Environment

The CI test job spins up two service containers:

- **PostgreSQL 16.4** (`postgres:16.4-alpine`) on port 5432 — matches `docker/docker-compose.prod.yml`
- **Redis 7.4** (`redis:7.4-alpine`) on port 6379 — matches `docker/docker-compose.prod.yml`

Test DB name: `fyp_pm_test` (isolated from any local dev DB).

Environment variables are set at the workflow level (see `env:` block in `ci.yml`) — no `.env` file needed. `src/config/env.ts` reads directly from `process.env` (dotenv no-ops when `.env` is absent).

## Coverage

`npm run test:coverage` runs with the current `vitest.config.ts` coverage config — **attachments module only, ≥80% enforced**. This satisfies a real NFR-TEST-01 gate for the attachments module while full-codebase coverage expansion is deferred to Phase 14+.

Coverage reports are uploaded as workflow artifacts (`coverage-report`, retention 7 days) for inspection.

## What's NOT in CI (per D9)

Manual `ops/deploy.sh` handles production deployment. CI is **test + build validation only** — no:

- GHCR image push (`docker push`)
- SSH deployment to servers
- Multi-environment (staging/prod) promotion
- Auto-deploy on merge
- Security scanning (Snyk/Trivy/npm audit)
- Release/tag workflows
- Multi-arch Docker builds

## Local Verification

Simulate CI locally before pushing:

```powershell
# Fast checks (matches `checks` job)
npm ci
npx prisma generate
npm run typecheck
npm run lint
npm run prisma:validate
npx vitest run tests/unit/config/

# Full suite (matches `test` job — requires PG + Redis running)
# Ensure local PG has database `fyp_pm_test` + run migrations:
$env:DATABASE_URL = 'postgresql://postgres:test@localhost:5432/fyp_pm_test?schema=public'
$env:REDIS_URL = 'redis://localhost:6379'
$env:NODE_ENV = 'test'
npx prisma generate
npm run prisma:deploy
npm run test:coverage

# Docker build (matches `docker-build` job)
docker build -f docker/Dockerfile -t fyp-pm-backend:ci .
```

## Prerequisites Before Pushing

1. **`package-lock.json` must be committed** — required for `npm ci` and `actions/setup-node` `cache: npm`.
   - Generate locally: `npm install --package-lock-only` (or `npm run prepare:docker`)
   - Commit: `git add package-lock.json && git commit -m "chore: add package-lock.json for CI"`
2. **Default branch name** — workflow uses `main`. If your repo uses `master`, edit:
   ```yaml
   on:
     push:
       branches: [master]   # was: main
     pull_request:
       branches: [master]   # was: main
   ```

## Future Considerations (Phase 14+)

- Expand coverage gate to full codebase (would need `vitest.config.ts` `coverage.include` broadening)
- Add `npm audit --audit-level=high` as non-blocking informational step
- Add security scanning (Snyk/Trivy) if scope requires
- Consider `--profile green` integration test in CI for blue-green workflow validation
- Consider E2E with docker compose (slower, more complex — FYP scope may not need)

## Related Docs

- `docs/SRS_3.0_CONSOLIDATED_BASELINE_e782668d.md` §10.4 — CI/CD Pipeline requirements
- `docs/Sprint 13 module deployment..md` — deployment design
- `ops/deploy.sh` — manual blue-green deployment (used for actual deployment, not CI)
