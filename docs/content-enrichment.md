# Content enrichment pipeline

The pipeline is an admin-only, approval-gated layer over the existing `Kalaam` model. Original titles, lyrics and language variants are never rewritten during scanning, normalization, duplicate detection or AI processing.

## Architecture

- `server/model/KalaamEnrichment.js` stores normalized text, heuristic language/script detection, AI suggestions, video candidates, status and audit entries.
- `server/model/KalaamDuplicate.js` stores pairwise duplicate candidates and their review state. Records are never deleted or merged automatically.
- `server/services/contentEnrichment.js` implements Unicode normalization, limited language/script heuristics, exact/formatting/fuzzy matching, optional embedding matching, strict metadata validation, optional OpenAI-compatible metadata generation and optional YouTube search.
- `server/services/enrichmentJobs.js` and `server/model/EnrichmentJob.js` provide persisted, bounded background jobs with progress and stale-job recovery.
- `server/services/kalaamMerge.js` and `server/model/KalaamMerge.js` preserve complete pre-merge snapshots and mark the duplicate recoverably instead of deleting it.
- `server/routes/contentEnrichment.js` exposes the pipeline at `/api/admin/content-enrichment/*` using the existing JWT + admin-role middleware.
- `/admin/enrichment` is the review and processing screen in the existing Next admin panel.

## Environment variables

Required by the existing application: `MONGO_URI`, `JWT_SECRET`.

Optional enrichment integrations:

```text
OPENAI_API_KEY=...
AI_API_URL=https://api.openai.com/v1/chat/completions
AI_MODEL=gpt-4o-mini
AI_EMBEDDING_MODEL=text-embedding-3-small
AI_TIMEOUT_MS=30000
YOUTUBE_API_KEY=...
```

Without the AI key, normalization, heuristic detection and duplicate scanning still work. Without the YouTube key, video discovery returns a skipped result and makes no changes.

## API

All endpoints below require an admin Bearer token.

- `GET /overview`, `GET /items`, `GET /jobs`, `GET /review-queue`, `GET /duplicates`
- `POST /scan` (optional `{ ids: [...] }`, max 100)
- `POST /detect-language`, `/detect-duplicates`, `/generate-metadata`, `/find-videos`, `/process-batch`, `/retry-failed`
- `PATCH /:id/approve` with `{ fields: {...} }` (only explicitly selected fields are applied)
- `PATCH /:id/reject`
- `PATCH /duplicates/:id` with `{ status: "confirmed" | "rejected" | "linked" }`
- `GET /duplicate-groups`
- `GET /jobs/:id`
- `POST /bulk-approve` with `{ ids: [...], fields: {...} }`
- `POST /duplicates/:groupId/merge` with `{ confirm: true, primaryId, duplicateId }`
- `POST /merges/:id/restore` with `{ confirm: true }`
- `PATCH /:enrichmentId/videos/:videoId` with `{ status: "selected" | "verified" | "rejected" }`
- `POST /:enrichmentId/videos/manual` with `{ url }`

Approval is the only ordinary pipeline action that updates the original kalaam, and it updates only explicitly selected metadata fields. Merge requires `confirm: true`, a primary and duplicate ID, runs consistency checks, stores complete snapshots in `KalaamMerge`, hides but does not delete the duplicate, and prevents repeated merging.

## First batch

1. Open `/admin/enrichment` as an administrator.
2. Run `Scan / detect language` and inspect counts.
3. Run `Detect duplicates`; confirm or reject candidates in the duplicate API.
4. Configure `OPENAI_API_KEY` if AI suggestions are wanted, then run `Generate metadata`.
5. Review `needs_review` records and approve only trusted suggestions.
6. Configure `YOUTUBE_API_KEY`, run `Find videos`, then inspect candidates through the API. Candidate selection/verification and manual attachment remain separate from enrichment approval.

The pipeline stores failures per record and supports retrying them. Duplicate comparison uses candidate blocking and optional embeddings. Without `OPENAI_API_KEY`, cross-script matching is conservative and remains a manual-review limitation. Jobs are persisted in MongoDB and processed by the lightweight Node worker.

## Current limitations

- Arabic-script text is heuristically labeled Urdu; Persian and Arabic language separation require an AI/provider-backed detector or a manual correction workflow.
- Multilingual matching uses the configured embedding provider when available; it is still a suggestion only and requires review. Without embeddings, true translation detection is not guaranteed.
- Merge restoration is recoverable and audited; the primary kalaam is never reverted during restoration.
- YouTube candidates can be selected, rejected, verified and manually attached. Only verified/manual candidates become the official reference.
- The worker is in-process rather than Redis/BullMQ; serverless deployments should use a long-lived Node host for reliable job completion.

## Integration tests

Integration tests are disabled unless `ENRICHMENT_TEST_MONGO_URI` is set to an explicitly test, staging or local URI. They use the `bayaaz-enrichment-test` database by default and cover merge, restoration, visibility recovery and repeated-restore protection. Never point this variable at production.
