# PaksitPhotos — AWS Pricing Estimate

> Last updated: March 19, 2026 | Region: US West (N. California) `us-west-1`

---

## AWS Services Used

| Service | Purpose | Pricing Model |
|---|---|---|
| **AWS Rekognition** | AI — face detection & search | Pay per API call, billed monthly |
| **AWS S3** | Storage — keeps all photo files | Pay per GB stored, billed monthly |

---

## AWS Rekognition (AI)

**Price: $1.00 per 1,000 images = $0.001 per photo**

### Per-Event Cost (one-time at upload)

| Feature | 10K Photos | 15K Photos | 20K Photos |
|---|---|---|---|
| Face detection (`IndexFaces`) | $10 (₱560) | $15 (₱840) | $20 (₱1,120) |

### Ongoing AI Costs (after upload)

| Item | Cost |
|---|---|
| Face search (per participant selfie search) | **$0.001/search** (₱0.056) |
| Face storage | **$0.00001/face/month** |
| Browsing gallery | **FREE** |

### Face Search Examples

| Searches/Month | Cost |
|---|---|
| 1,000 | $1.00 (₱56) |
| 5,000 | $5.00 (₱280) |
| 10,000 | $10.00 (₱560) |

📎 [AWS Rekognition Pricing Page](https://aws.amazon.com/rekognition/pricing/)

---

## AWS S3 (Storage)

**Price: $0.023 per GB per month** (₱1.29/GB/month)

### Per GB Cost

| Storage | Monthly Cost |
|---|---|
| 1 GB | $0.023 (₱1.29) |
| 100 GB | $2.30 (₱129) |
| 1 TB (1,000 GB) | $23.00 (₱1,288) |

### Storage Growth Per Event (assuming 10MB avg per photo)

**With auto-cleanup enabled** (EventCleanup Lambda at 30 days + S3 lifecycle at 45 days), storage does NOT accumulate indefinitely. Only events from the last ~45 days occupy space.

| Scenario | Max Storage | Monthly S3 Cost |
|---|---|---|
| 1 event/month (20K photos) | ~200 GB (1 event in flight) | ~$3.00 (₱168) |
| 2 events/month (40K photos) | ~400 GB (2 events in flight) | ~$6.00 (₱336) |
| 4 events/month (80K photos) | ~800 GB (4 events in flight) | ~$12.00 (₱672) |

> Storage is capped because events are auto-deleted after 30 days. See [S3 Lifecycle Rules](./s3_lifecycle_rules.md) for details.

<details>
<summary>Without auto-cleanup (if disabled)</summary>

| After Event # | Total Photos | Total Storage | Monthly S3 Cost |
|---|---|---|---|
| 1 event (20K) | 20,000 | 200 GB | $4.60 (₱258) |
| 2 events (40K) | 40,000 | 400 GB | $9.20 (₱515) |
| 4 events (80K) | 80,000 | 800 GB | $18.40 (₱1,030) |
| 12 events (240K) | 240,000 | 2.4 TB | $55.20 (₱3,091) |
| 52 events / 1 year | 1,040,000 | ~10 TB | $230 (₱12,880) |

> Storage cost grows every month as old photos stay in S3.

</details>

### Data Transfer

| | Price |
|---|---|
| Uploading photos to S3 | **FREE** |
| First 100 GB downloads/month | **FREE** |
| Beyond 100 GB | $0.09/GB |

📎 [AWS S3 Pricing Page](https://aws.amazon.com/s3/pricing/)

---

## Monthly Bill Scenarios

### Single Event Month (20K photos, face indexing)

| Item | Cost |
|---|---|
| Rekognition — face indexing | $20 |
| Rekognition — 1K face searches | $1 |
| S3 — storing ~200 GB (with Intelligent-Tiering) | ~$3.00 |
| **Total** | **~$24** (₱1,344) |

### 4-Event Month (80K photos, face indexing)

| Item | Cost |
|---|---|
| Rekognition — face indexing | $80 |
| Rekognition — 5K face searches | $5 |
| S3 — storing ~800 GB (with Intelligent-Tiering) | ~$12.00 |
| **Total** | **~$97** (₱5,432) |

> Costs assume 30-day auto-cleanup is enabled. Lambda and SQS costs are negligible (within free tier for this volume).

---

## After You Stop Uploading

| Item | Monthly Cost |
|---|---|
| S3 storage (keeps all photos) | Depends on total GB stored |
| Face searches | $0.001 per search |
| Face storage (Rekognition) | ~$2–20/mo depending on total faces |

---

> **Exchange rate**: $1 USD ≈ ₱56 PHP (approximate, March 2026)
