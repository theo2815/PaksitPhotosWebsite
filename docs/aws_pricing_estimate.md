# PaksitPhotos — AWS Pricing Estimate

> Last updated: March 14, 2026

---

## AWS Services Used

| Service | Purpose | Pricing Model |
|---|---|---|
| **AWS Rekognition** | AI — face detection & bib OCR | Pay per API call, billed monthly |
| **AWS S3** | Storage — keeps all photo files | Pay per GB stored, billed monthly |

---

## AWS Rekognition (AI)

**Price: $1.00 per 1,000 images = $0.001 per photo**

### Per-Event Cost (one-time at upload)

| Feature | 10K Photos | 15K Photos | 20K Photos |
|---|---|---|---|
| Face detection (`IndexFaces`) | $10 (₱560) | $15 (₱840) | $20 (₱1,120) |
| Bib OCR (`DetectText`) | $10 (₱560) | $15 (₱840) | $20 (₱1,120) |
| **Both features** | **$20** (₱1,120) | **$30** (₱1,680) | **$40** (₱2,240) |
| **Face only** | **$10** (₱560) | **$15** (₱840) | **$20** (₱1,120) |

### Ongoing AI Costs (after upload)

| Item | Cost |
|---|---|
| Face search (per participant selfie search) | **$0.001/search** (₱0.056) |
| Bib number search | **FREE** (database lookup) |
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

| After Event # | Total Photos | Total Storage | Monthly S3 Cost |
|---|---|---|---|
| 1 event (20K) | 20,000 | 200 GB | $4.60 (₱258) |
| 2 events (40K) | 40,000 | 400 GB | $9.20 (₱515) |
| 4 events (80K) | 80,000 | 800 GB | $18.40 (₱1,030) |
| 12 events (240K) | 240,000 | 2.4 TB | $55.20 (₱3,091) |
| 52 events / 1 year | 1,040,000 | ~10 TB | $230 (₱12,880) |

> ⚠️ Storage cost grows every month as old photos stay in S3.

### Data Transfer

| | Price |
|---|---|
| Uploading photos to S3 | **FREE** |
| First 100 GB downloads/month | **FREE** |
| Beyond 100 GB | $0.09/GB |

📎 [AWS S3 Pricing Page](https://aws.amazon.com/s3/pricing/)

---

## Monthly Bill Scenarios

### Single Event Month (20K photos, face + bib)

| Item | Cost |
|---|---|
| Rekognition — AI processing | $40 |
| Rekognition — 1K face searches | $1 |
| S3 — storing 200 GB | $4.60 |
| **Total** | **~$46** (₱2,576) |

### 4-Event Month (80K photos, face + bib)

| Item | Cost |
|---|---|
| Rekognition — AI processing | $160 |
| Rekognition — 5K face searches | $5 |
| S3 — storing 800 GB (cumulative) | $18.40 |
| **Total** | **~$183** (₱10,248) |

### 4-Event Month (face detection only, no bib OCR)

| Item | Cost |
|---|---|
| Rekognition — face only | $80 |
| Rekognition — 5K face searches | $5 |
| S3 — storing 800 GB (cumulative) | $18.40 |
| **Total** | **~$103** (₱5,768) |

---

## After You Stop Uploading

| Item | Monthly Cost |
|---|---|
| S3 storage (keeps all photos) | Depends on total GB stored |
| Face searches | $0.001 per search |
| Bib searches | FREE |
| Face storage (Rekognition) | ~$2–20/mo depending on total faces |

---

> **Exchange rate**: $1 USD ≈ ₱56 PHP (approximate, March 2026)
