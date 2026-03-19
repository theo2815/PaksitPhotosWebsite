# Pre-Deployment Checklist

> Migration from Asia to US West completed on **19 Mar 2026**.
> Remaining steps: Quota approval → template update → redeploy → test → Vercel deploy.

---

## Current Production Setup (US West — `us-west-1`)

| Resource | Value | Status |
|---|---|---|
| Supabase Project | `https://miavlahvsbilyfxsqdsr.supabase.co` | Active (West US / N. California) |
| AWS Region | `us-west-1` | Active |
| S3 Bucket | `paksitphotos-uploads-prod` | Active |
| Rekognition Collection | `paksitphotos-faces` | Active (`FaceCount: 0`) |
| SQS Queue | `https://sqs.us-west-1.amazonaws.com/242417635684/PaksitPhotos-IndexQueue` | Active |
| SQS DLQ | `https://sqs.us-west-1.amazonaws.com/242417635684/PaksitPhotos-IndexDLQ` | Active |
| FaceIndexer Lambda | `PaksitPhotos-FaceIndexer` | Active |
| Cleanup Lambda | `PaksitPhotos-EventCleanup` | Active (daily schedule) |
| SAM Stack | `PaksitPhotos` in `us-west-1` | Deployed |
| S3 → SQS Notification | Attached (prefix: `events/`) | Active |
| AWS Account ID | `242417635684` | — |

### Old Asia Resources (to be cleaned up after production is verified)

| Resource | Value | Region |
|---|---|---|
| Supabase Project | `https://udbytycjvijqawdhuhzc.supabase.co` | Tokyo (`ap-northeast-1`) |
| S3 Bucket | `paksitphotos-uploads` | Singapore (`ap-southeast-1`) |
| Rekognition Collection | `paksitphotos-faces` | Singapore (`ap-southeast-1`) |
| SAM Stack | `PaksitPhotos` | Singapore (`ap-southeast-1`) |

---

## Completed Migration Steps

These steps have already been completed. Kept here for reference.

### Step 0: Supabase Migration (DONE)

- Created new Supabase project in **West US (N. California)**
- Ran all database migrations (`001` through `009`) via SQL Editor
- Migration `003_realtime_and_status.sql` threw a harmless error (`photos already member of supabase_realtime`) — this is expected on new projects
- Created admin user in Authentication
- Updated `.env.local` with new Supabase credentials

### Step 1: S3 Bucket (DONE)

- Created `paksitphotos-uploads-prod` in `us-west-1` (used `-prod` suffix since the old bucket name `paksitphotos-uploads` was still in use)
- CORS configured (AllowedOrigins: `*`, Methods: GET/PUT)
- Public access blocked

### Step 2: Rekognition Collection (DONE)

- Created `paksitphotos-faces` in `us-west-1`
- FaceModelVersion: 7.0, FaceCount: 0

### Step 3: SAM Stack Deployment (DONE)

- Deployed `PaksitPhotos` stack to `us-west-1`
- S3 → SQS event notification attached via `aws/s3-notification.json`

**Issues encountered and resolved during deployment:**

1. **IAM role name conflict** — IAM roles are global per account. The Singapore stack's `PaksitPhotos-FaceIndexerRole` and `PaksitPhotos-CleanupRole` conflicted. Fixed by adding region suffix: `PaksitPhotos-FaceIndexerRole-${AWS::Region}`

2. **Lambda concurrency limit** — `us-west-1` account default is only **10 concurrent executions** (not 1,000 like Singapore). `ReservedConcurrentExecutions: 15` exceeded this. Fixed by removing `ReservedConcurrentExecutions` temporarily until quota is approved.

3. **SQS batch size > 10** — AWS requires `MaximumBatchingWindowInSeconds > 0` when `BatchSize > 10`. Fixed by adding `MaximumBatchingWindowInSeconds: 5` to the SQS trigger.

### Step 4: Environment Variables (DONE)

`.env.local` updated with all US West values. Current contents:

```env
# Supabase US base Keys
NEXT_PUBLIC_SUPABASE_URL=https://miavlahvsbilyfxsqdsr.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_wfsG1dkqb290Ww7yWWSZqA_NZcUlUg7
SUPABASE_SERVICE_ROLE_KEY=sb_secret_23Auw-cBZy2zsV2bqcE1lQ_t-VD0_-H

# AWS (US West - N. California)
AWS_REGION=us-west-1
AWS_ACCESS_KEY_ID=AKIATQ4JXSFSOHSF55F5
AWS_SECRET_ACCESS_KEY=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
AWS_S3_BUCKET_NAME=paksitphotos-uploads-prod
AWS_REKOGNITION_COLLECTION_ID=paksitphotos-faces
AWS_SQS_QUEUE_URL=https://sqs.us-west-1.amazonaws.com/242417635684/PaksitPhotos-IndexQueue
```

---

## Remaining Steps (TODO)

### Step 5: Request AWS Quota Increases in `us-west-1`

Your `us-west-1` account has very low default limits. You need to request increases for production use.

#### 5a. How to request a quota increase

1. Sign in to the **[AWS Console](https://console.aws.amazon.com/)**
2. In the **top-right corner**, switch region to **US West (N. California) `us-west-1`**
3. Search for **"Service Quotas"** in the top search bar and open it
4. Click **"AWS services"** in the left sidebar

#### 5b. Request Rekognition IndexFaces TPS increase

1. Search for **"Amazon Rekognition"** → click on it
2. Find **"IndexFaces transactions per second"** → click on it
3. Click **"Request increase at account level"**
4. Enter **`100`** in the increase value field
5. In the use case description, paste:

```
We operate a photo management platform for marathon/running events. Each
event generates 10,000–20,000 photos that require IndexFaces processing
for participant face search.

At 5 TPS, a single event takes over 1 hour to index. At 100 TPS, indexing
completes in 3–4 minutes, enabling timely delivery to event participants
in the US West Coast region.

Use case: 1–4 events/month, 10K–20K IndexFaces calls per event.
Client location: Northern California, US.
```

6. Click **"Request"** and note the **Case ID**

#### 5c. Request Lambda Concurrent Executions increase

1. Go back to **Service Quotas → AWS services**
2. Search for **"AWS Lambda"** → click on it
3. Find **"Concurrent executions"** → click on it
4. Click **"Request increase at account level"**
5. Enter **`1001`**
6. In the use case description, paste:

```
We run SQS-triggered Lambda functions for bulk photo processing
(Rekognition face indexing, thumbnail generation, display image creation)
for marathon event photography.

Events involve 10,000–20,000 photos uploaded in bursts. We allocate 50
reserved concurrency to our photo processor to match our Rekognition TPS
quota. Increasing the account limit to 1,001 ensures the reserved pool
does not consume all unreserved capacity for other account functions.

Use case: 1–4 burst processing events/month.
Client location: Northern California, US.
```

7. Click **"Request"** and note the **Case ID**

#### 5d. Track your requests

1. In Service Quotas, click **"Quota request history"** in the left sidebar
2. Make sure you're viewing **us-west-1** (check top-right)
3. Typical approval time: **1–3 business days**

#### Existing Singapore quota requests (for reference only)

| Service | Case ID | Requested Value | Region | Status |
|---|---|---|---|---|
| Amazon Rekognition IndexFaces TPS | `177376374000449` | 100 TPS | `ap-southeast-1` | Case Opened |
| AWS Lambda Concurrent executions | `177374741900149` | 1,001 count | `ap-southeast-1` | Case Opened |

> These Singapore quotas are irrelevant for `us-west-1` production. They remain open for development use.

---

### Step 6: Update SAM Template and Redeploy (After Quota Approval)

**Do this only after BOTH `us-west-1` quota requests are approved.**

#### 6a. Edit `aws/template.yaml` — Uncomment ReservedConcurrentExecutions

Find this block in the `FaceIndexerFunction` section (~line 163):

```yaml
# Current state (concurrency removed due to low account limit):
#ReservedConcurrentExecutions: 50
#ReservedConcurrentExecutions: 15
# NOTE: ReservedConcurrentExecutions removed for us-west-1 deployment because account default is only 10.
# Re-add after Lambda quota increase is approved.
```

Replace with:

```yaml
ReservedConcurrentExecutions: 50  # 50 Lambdas × 15 batch. Matches 100 TPS Rekognition quota.
```

#### 6b. Edit `aws/template.yaml` — Update RekognitionTPS

Find the `RekognitionTPS` parameter (~line 37):

```yaml
# Current state:
Default: 5
MaxValue: 100
```

Change to:

```yaml
Default: 100
MaxValue: 200
```

#### 6c. Rebuild and redeploy

```bash
cd aws
sam build
sam deploy --region us-west-1
```

> No need for `--guided` — SAM remembers parameters in `samconfig.toml`.

#### 6d. Re-attach S3 event notification

**The S3 → SQS notification must be re-attached after every SAM redeploy.** Run:

```bash
aws s3api put-bucket-notification-configuration \
  --bucket paksitphotos-uploads-prod \
  --region us-west-1 \
  --notification-configuration file://aws/s3-notification.json
```

> The `aws/s3-notification.json` file was created during the initial deployment and is already configured with the correct QueueArn.

#### 6e. Verify the update

```bash
# Confirm Lambda has reserved concurrency
aws lambda get-function-configuration \
  --function-name PaksitPhotos-FaceIndexer \
  --region us-west-1 \
  --query "ReservedConcurrentExecutions"

# Should return: 50
```

---

### Step 7: Test the Full Pipeline

#### 7a. Upload test photos

1. Start dev server: `npm run dev`
2. Log in, create a test event
3. Upload 5–10 photos
4. Verify photos land in S3:
   ```bash
   aws s3 ls s3://paksitphotos-uploads-prod/events/ --region us-west-1 --recursive | head -10
   ```

#### 7b. Verify Lambda processing

```bash
# Check Lambda logs (last 5 minutes)
aws logs tail /aws/lambda/PaksitPhotos-FaceIndexer \
  --region us-west-1 \
  --since 5m

# Check DLQ is empty (no failed messages)
aws sqs get-queue-attributes \
  --queue-url https://sqs.us-west-1.amazonaws.com/242417635684/PaksitPhotos-IndexDLQ \
  --attribute-names ApproximateNumberOfMessages \
  --region us-west-1
```

Expected: `ApproximateNumberOfMessages: "0"`.

#### 7c. Verify face search

1. Wait for photos to show "done" processing status in the UI
2. Go to the event page → click "Find a Person"
3. Upload a reference face photo
4. Confirm matching results appear with confidence scores

#### 7d. Verify downloads

1. Select photos from search results
2. Click download — confirm the filename modal appears
3. Enter a custom name and confirm files download correctly

#### 7e. Verify thumbnails and display images

```bash
# Should see generated thumbnails
aws s3 ls s3://paksitphotos-uploads-prod/thumbnails/ --region us-west-1 --recursive | head -5

# Should see generated display images
aws s3 ls s3://paksitphotos-uploads-prod/display/ --region us-west-1 --recursive | head -5
```

---

### Step 8: Deploy to Vercel

#### 8a. Set Vercel environment variables

1. Go to **Vercel Dashboard** → your project → **Settings** → **Environment Variables**
2. Set **AWS** variables:
   - `AWS_REGION` → `us-west-1`
   - `AWS_ACCESS_KEY_ID` → `AKIATQ4JXSFSOHSF55F5`
   - `AWS_SECRET_ACCESS_KEY` → (your secret key)
   - `AWS_S3_BUCKET_NAME` → `paksitphotos-uploads-prod`
   - `AWS_REKOGNITION_COLLECTION_ID` → `paksitphotos-faces`
   - `AWS_SQS_QUEUE_URL` → `https://sqs.us-west-1.amazonaws.com/242417635684/PaksitPhotos-IndexQueue`
3. Set **Supabase** variables:
   - `NEXT_PUBLIC_SUPABASE_URL` → `https://miavlahvsbilyfxsqdsr.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` → `sb_publishable_wfsG1dkqb290Ww7yWWSZqA_NZcUlUg7`
   - `SUPABASE_SERVICE_ROLE_KEY` → (your service role key)

#### 8b. Change Vercel function region

1. Go to **Settings** → **Functions**
2. Change **Region** to **US West (N. California) `us-west-1`** (Vercel defaults to `us-east-1`)

> This ensures Vercel serverless functions run in the same region as your AWS resources for lowest latency.

#### 8c. Deploy

```bash
# If connected to GitHub — just push
git push origin master

# Or deploy manually
npx vercel --prod
```

#### 8d. Verify production

1. Visit your Vercel production URL
2. Log in with client credentials
3. Create an event, upload a few test photos
4. Run a face search
5. Download results
6. Confirm everything works end-to-end

---

### Step 9: Clean Up Old Asia Resources

**Only do this after confirming everything works in production.**

#### Delete old Supabase project (Tokyo)

1. Go to **[Supabase Dashboard](https://supabase.com/dashboard)**
2. Select the old project (`udbytycjvijqawdhuhzc`)
3. Go to **Settings → General**
4. Scroll to the bottom → **"Delete project"**
5. Type the project name to confirm

> There is no undo. Only delete after full production verification.

#### Delete old S3 bucket (Singapore)

```bash
# First empty the bucket (required before deletion)
aws s3 rm s3://paksitphotos-uploads --recursive --region ap-southeast-1

# Then delete the bucket
aws s3api delete-bucket --bucket paksitphotos-uploads --region ap-southeast-1
```

#### Delete old Rekognition collection (Singapore)

```bash
aws rekognition delete-collection \
  --collection-id paksitphotos-faces \
  --region ap-southeast-1
```

#### Delete old SAM stack (Singapore)

```bash
aws cloudformation delete-stack \
  --stack-name PaksitPhotos \
  --region ap-southeast-1
```

#### Verify cleanup

```bash
# Should return error (bucket gone)
aws s3api head-bucket --bucket paksitphotos-uploads --region ap-southeast-1

# Should return error (collection gone)
aws rekognition describe-collection \
  --collection-id paksitphotos-faces \
  --region ap-southeast-1
```

---

## Quick Reference

| What | Old (Asia) | New (US West — Production) |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://udbytycjvijqawdhuhzc.supabase.co` (Tokyo) | `https://miavlahvsbilyfxsqdsr.supabase.co` (N. California) |
| `AWS_REGION` | `ap-southeast-1` | `us-west-1` |
| `AWS_S3_BUCKET_NAME` | `paksitphotos-uploads` | `paksitphotos-uploads-prod` |
| `AWS_REKOGNITION_COLLECTION_ID` | `paksitphotos-faces` | `paksitphotos-faces` |
| `AWS_SQS_QUEUE_URL` | `https://sqs.ap-southeast-1.amazonaws.com/...` | `https://sqs.us-west-1.amazonaws.com/242417635684/PaksitPhotos-IndexQueue` |
| Rekognition IndexFaces TPS | 5 (default) | 5 now → 100 after quota approval |
| Lambda concurrent executions | 10 (account default) | 10 now → 1,001 after quota approval |
| Lambda ReservedConcurrentExecutions | removed | removed now → 50 after quota approval |

---

## Template Changes Made During Migration

These changes were applied to `aws/template.yaml` during migration:

| Change | Why | File Location |
|---|---|---|
| `RoleName: !Sub 'PaksitPhotos-FaceIndexerRole-${AWS::Region}'` | IAM roles are global — avoid name conflict with Singapore stack | ~line 113 |
| `RoleName: !Sub 'PaksitPhotos-CleanupRole-${AWS::Region}'` | Same reason | ~line 188 |
| `ReservedConcurrentExecutions` commented out | `us-west-1` account only has 10 concurrent Lambda limit | ~line 163 |
| `MaximumBatchingWindowInSeconds: 5` added | Required by AWS when SQS `BatchSize > 10` | ~line 180 |

---

## Important Reminders

- **Supabase does not support region migration** — you must create a new project and re-run migrations
- Supabase only stores metadata (events, photo records, face mappings) — actual photos live in S3
- Rekognition collections and S3 buckets are **region-bound** — just changing `AWS_REGION` without creating new resources will break the app
- Face indexes do **not** transfer across regions — all photos must be re-uploaded and re-indexed
- Vercel serverless functions default to `us-east-1` — configure Vercel's function region to `us-west-1` in project settings for lowest latency to your N. California client
- Quota increases are **per-region** — your Singapore quotas do not apply in US West
- The S3 → SQS notification is a **manual CLI step** after every SAM deploy (use `aws/s3-notification.json`)
- After updating Vercel env vars, you must **redeploy** for changes to take effect
- **After quota approval**: update `template.yaml` (Step 6) → rebuild → redeploy → re-attach S3 notification
