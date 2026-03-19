# S3 Lifecycle Rules — `paksitphotos-uploads-prod`

> Bucket: `paksitphotos-uploads-prod`
> Region: US West (N. California) `us-west-1`
> Created: 19 Mar 2026

---

## Rule 1: `auto-delete-expired-objects`

| Setting | Value |
|---|---|
| Status | Enabled |
| Scope | Entire bucket |
| Action | Expire current version objects after **45 days** |

**Purpose:** Safety net to auto-delete all objects after 45 days, in case the EventCleanup Lambda (which runs daily at 30-day retention) misses anything.

**How it works with the Lambda:**
- Day 30 — EventCleanup Lambda deletes S3 objects + Rekognition faces + Supabase records (coordinated cleanup)
- Day 45 — S3 lifecycle hard-deletes any remaining objects (S3 only, no DB/Rekognition cleanup)

The 15-day buffer ensures the Lambda handles cleanup first. If the Lambda fails, this rule prevents indefinite storage costs.

> **Note:** This rule only deletes S3 objects. If it triggers before the Lambda, orphaned Supabase records and Rekognition face mappings may remain. This is unlikely with the 15-day buffer but worth knowing.

---

## Rule 2: `abort-incomplete-uploads`

| Setting | Value |
|---|---|
| Status | Enabled |
| Scope | Entire bucket |
| Action | Delete incomplete multipart uploads after **1 day** |

**Purpose:** Cleans up failed or abandoned multipart uploads that consume storage without being usable. This happens when a browser upload starts but doesn't complete (network drop, tab closed, etc.).

**Cost impact:** Prevents paying for partially uploaded files that would otherwise sit in the bucket indefinitely.

---

## Rule 3: `intelligent-tiering`

| Setting | Value |
|---|---|
| Status | Enabled |
| Scope | Entire bucket |
| Action | Move objects to Intelligent-Tiering on **Day 0** |

**Purpose:** Automatically moves objects between access tiers based on usage patterns to reduce storage costs.

**How Intelligent-Tiering works:**
- Days 0–30 (Frequent Access) — same price as Standard ($0.023/GB)
- After 30 days without access (Infrequent Access) — $0.0125/GB (~46% cheaper)
- Monitoring fee: $0.0025 per 1,000 objects/month

**Realistic savings for this project:**
- Objects live max 45 days (Rule 1 deletes them)
- Only 15 days in the cheaper Infrequent tier (days 30–45)
- For a 20K-photo event (~100GB): ~$0.48 net savings per event
- Minimal but not harmful — savings increase if retention is extended in the future

> Objects smaller than 128KB (some thumbnails) stay in Frequent Access tier automatically and are not monitored.

---

## Cost Summary

For a typical single event (20,000 photos, ~100GB):

| Period | Storage Class | Rate | Monthly Cost |
|---|---|---|---|
| Days 0–30 | IT Frequent Access | $0.023/GB | ~$2.30 |
| Days 30–45 | IT Infrequent Access | $0.0125/GB | ~$0.63 (half month) |
| Monitoring | — | $0.0025/1K objects | ~$0.05 |
| **Total** | | | **~$2.98** |

Without Intelligent-Tiering (Standard only): ~$3.45
Without lifecycle rules (no auto-delete): storage accumulates indefinitely across events.

---

## Relationship to EventCleanup Lambda

| Responsibility | EventCleanup Lambda | S3 Lifecycle |
|---|---|---|
| Deletes S3 objects | Yes (at 30 days) | Yes (at 45 days) |
| Deletes Rekognition faces | Yes | No |
| Deletes Supabase records | Yes | No |
| Runs on schedule | Daily (CloudWatch Events) | Automatic (S3 internal) |
| Configured in | `aws/template.yaml` (`RetentionDays: 30`) | S3 Console / CLI |

The Lambda handles full coordinated cleanup. The lifecycle rules are a cost-safety fallback.
