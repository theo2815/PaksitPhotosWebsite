# Pre-Deployment Checklist

> Complete these steps **in order** before going live. Do not skip ahead.

---

## Current Dev Setup (Asia)

| Resource | Current Value | Current Region |
|---|---|---|
| Supabase Project | `https://xxx.supabase.co` | Asia — Tokyo (`ap-northeast-1`) |
| AWS Region | `ap-southeast-1` | Asia — Singapore |
| S3 Bucket | `paksitphotos-uploads` | Asia — Singapore |
| Rekognition Collection | `paksitphotos-faces` | Asia — Singapore |
| SQS Queue | `https://sqs.ap-southeast-1.amazonaws.com/242417635684/PaksitPhotos-IndexQueue` | Asia — Singapore |
| AWS Account ID | `242417635684` | — |

**Target production region:** `us-west-1` (N. California)

Client is based in Northern California, US — keeping resources in Singapore adds ~180-250ms latency per request.

---

## Pending AWS Quota Requests

These quota increases were filed and must be **approved** before deployment.

| Service | Quota Name | Case ID | Requested Value | Status | Date Filed |
|---|---|---|---|---|---|
| Amazon Rekognition | IndexFaces TPS per account | `177376374000449` | 100 TPS | Case Opened | 18 Mar 2026 |
| AWS Lambda | Concurrent executions | `177374741900149` | 1,001 count | Case Opened | 17 Mar 2026 |

### How to check status

```bash
# Check in the AWS Console:
# AWS Console → Service Quotas → My quota requests
# Filter by "Case Opened" to see pending requests
```

### Important: These quotas are for `ap-southeast-1`

Quota increases are **per-region**. After migrating to `us-west-1`, you will need to re-file these same requests in the new region (see Step 3).

---

## Step 0: Migrate Supabase Project to US West

Your current Supabase project is in **Asia — Tokyo**. Supabase does not support changing a project's region after creation, so you need to create a new project in a US region and migrate your data.

### 0a. Create a new Supabase project

1. Go to **[Supabase Dashboard](https://supabase.com/dashboard)**
2. Click **"New Project"**
3. Choose your organization
4. Set:
   - **Project name**: `paksitphotos-prod` (or any name you prefer)
   - **Database password**: choose a strong password — **save this somewhere safe**
   - **Region**: select **West US (North California)** to match your AWS `us-west-1` region
5. Click **"Create new project"** and wait for provisioning (~2 minutes)

### 0b. Note your new project credentials

After the project is created, go to **Settings → API** and save these values:

| Credential | Where to find |
|---|---|
| Project URL | `https://NEW-PROJECT-ID.supabase.co` |
| `anon` public key | Under **Project API keys** → `anon` `public` |
| `service_role` secret key | Under **Project API keys** → `service_role` `secret` |

### 0c. Run database migrations on the new project

You need to apply all your migrations to the new database. Use the Supabase CLI:

```bash
# 1. Link to the new project
supabase link --project-ref NEW-PROJECT-ID

# 2. Push all migrations
supabase db push
```

> If you don't have the Supabase CLI installed:
> ```bash
> npm install -g supabase
> supabase login
> ```

**Alternative (manual):** If the CLI gives you issues, you can run each migration SQL file manually:

1. Go to your new project's **SQL Editor** in the Supabase Dashboard
2. Open and run each file in order from `supabase/migrations/`:
   - `001_initial_schema.sql`
   - `002_...` through `009_add_performance_indexes.sql`
3. Run them **one at a time, in order** — later migrations depend on earlier ones

### 0d. Set up authentication

1. Go to **Authentication → Providers** in the new project
2. Enable the same auth provider(s) you use in your Tokyo project
3. If you use email/password auth, recreate your admin user:
   - Go to **Authentication → Users**
   - Click **"Add user"** → **"Create new user"**
   - Enter the admin email and password

### 0e. Verify RLS policies were applied

1. Go to **Table Editor** in the new project
2. Click on the `events` table → **RLS** tab
3. Confirm RLS policies are present (they should be if migrations ran successfully)
4. Repeat for `photos` and `face_mappings` tables

### 0f. Update environment variables with new Supabase credentials

**Local (`.env.local`):**

```env
# BEFORE (Tokyo)
NEXT_PUBLIC_SUPABASE_URL=https://OLD-PROJECT-ID.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-old-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-old-service-role-key

# AFTER (US West)
NEXT_PUBLIC_SUPABASE_URL=https://NEW-PROJECT-ID.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-new-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-new-service-role-key
```

### 0g. Test locally before proceeding

1. Run `npm run dev`
2. Log in with your admin credentials
3. Verify you can create an event (this confirms DB + Auth + RLS all work)
4. If login fails, double-check the auth user was created in Step 0d

> **Important**: Your old photos and face data do NOT need to be migrated — they are stored in AWS (S3 + Rekognition), not Supabase. The Supabase database only stores metadata (event records, photo records, face mappings). Since you're moving to a new production region with fresh AWS resources, all data will be re-uploaded from scratch.

---

## Step 1: Create New S3 Bucket in `us-west-1`

```bash
# Create the bucket
aws s3api create-bucket \
  --bucket paksitphotos-uploads \
  --region us-west-1 \
  --create-bucket-configuration LocationConstraint=us-west-1
```

> Unlike `us-east-1`, all other regions require `--create-bucket-configuration`. If the name `paksitphotos-uploads` is still taken by your old bucket, either delete the old one first (Step 9) or pick a new name like `paksitphotos-prod`.

### Configure CORS on the new bucket

```bash
aws s3api put-bucket-cors \
  --bucket paksitphotos-uploads \
  --region us-west-1 \
  --cors-configuration '{
    "CORSRules": [
      {
        "AllowedOrigins": ["*"],
        "AllowedMethods": ["GET", "PUT"],
        "AllowedHeaders": ["*"],
        "ExposeHeaders": ["ETag"],
        "MaxAgeSeconds": 3600
      }
    ]
  }'
```

> For production, replace `"AllowedOrigins": ["*"]` with your actual Vercel domain (e.g., `["https://paksitphotos.vercel.app"]`). You can add multiple origins.

### Block public access (keep default — bucket should NOT be public)

```bash
aws s3api put-public-access-block \
  --bucket paksitphotos-uploads \
  --region us-west-1 \
  --public-access-block-configuration '{
    "BlockPublicAcls": true,
    "IgnorePublicAcls": true,
    "BlockPublicPolicy": true,
    "RestrictPublicBuckets": true
  }'
```

### Verify

```bash
aws s3api head-bucket --bucket paksitphotos-uploads --region us-west-1
# Should return no error
```

---

## Step 2: Create New Rekognition Collection in `us-west-1`

```bash
aws rekognition create-collection \
  --collection-id paksitphotos-faces \
  --region us-west-1
```

### Verify

```bash
aws rekognition describe-collection \
  --collection-id paksitphotos-faces \
  --region us-west-1
```

Expected output should show `FaceCount: 0` and `StatusCode: ACTIVE`.

---

## Step 3: Re-file Quota Requests in `us-west-1`

Your current quota requests are for `ap-southeast-1`. You need the same increases in `us-west-1`.

1. Go to **AWS Console** → **Service Quotas** → change region to **US West (N. California)**
2. Request **Amazon Rekognition → IndexFaces TPS per account** → `100`
3. Request **AWS Lambda → Concurrent executions** → `1,001`
4. Note the new case IDs for tracking

> Typical approval time: 1–3 business days. You can deploy with default limits first and update later.

---

## Step 4: Deploy SAM Stack to `us-west-1`

### 4a. Build the stack

```bash
cd aws
sam build
```

### 4b. Deploy with guided setup

```bash
sam deploy --guided --region us-west-1
```

You'll be prompted for parameters. Enter these values:

| Parameter | Value |
|---|---|
| Stack Name | `PaksitPhotos` |
| AWS Region | `us-west-1` |
| S3BucketName | `paksitphotos-uploads` (or your new bucket name) |
| SupabaseUrl | Your **new** Supabase project URL from Step 0b (`https://NEW-PROJECT-ID.supabase.co`) |
| SupabaseServiceRoleKey | Your **new** Supabase service role key from Step 0b |
| RekognitionCollectionId | `paksitphotos-faces` |
| RetentionDays | `30` (or your preferred value) |
| RekognitionTPS | `5` (change to `100` after quota is approved — see Step 6) |
| LambdaTimeout | `120` |
| SQSBatchSize | `15` |

### 4c. Note the outputs

After deployment, SAM will print outputs. **Save these values**:

```
IndexQueueUrl         = https://sqs.us-west-1.amazonaws.com/242417635684/PaksitPhotos-IndexQueue
IndexQueueArn         = arn:aws:sqs:us-west-1:242417635684:PaksitPhotos-IndexQueue
DLQUrl                = https://sqs.us-west-1.amazonaws.com/242417635684/PaksitPhotos-IndexDLQ
S3NotificationCommand = (the CLI command to run next)
```

### 4d. Attach S3 event notification to bucket

**This is a manual step** — SAM cannot add notifications to a bucket it doesn't own. Run the command from the `S3NotificationCommand` output:

```bash
aws s3api put-bucket-notification-configuration \
  --bucket paksitphotos-uploads \
  --region us-west-1 \
  --notification-configuration '{
    "QueueConfigurations": [{
      "QueueArn": "arn:aws:sqs:us-west-1:242417635684:PaksitPhotos-IndexQueue",
      "Events": ["s3:ObjectCreated:*"],
      "Filter": {
        "Key": {
          "FilterRules": [{
            "Name": "prefix",
            "Value": "events/"
          }]
        }
      }
    }]
  }'
```

> Replace the `QueueArn` with the actual `IndexQueueArn` value from SAM output.

### 4e. Verify Lambda functions are deployed

```bash
aws lambda get-function --function-name PaksitPhotos-FaceIndexer --region us-west-1
aws lambda get-function --function-name PaksitPhotos-EventCleanup --region us-west-1
```

Both should return function details without error.

---

## Step 5: Update Environment Variables

### 5a. Local development (`.env.local`)

```env
# BEFORE (Singapore)
AWS_REGION=ap-southeast-1
AWS_S3_BUCKET_NAME=paksitphotos-uploads
AWS_REKOGNITION_COLLECTION_ID=paksitphotos-faces
AWS_SQS_QUEUE_URL=https://sqs.ap-southeast-1.amazonaws.com/242417635684/PaksitPhotos-IndexQueue

# AFTER (US West)
AWS_REGION=us-west-1
AWS_S3_BUCKET_NAME=paksitphotos-uploads
AWS_REKOGNITION_COLLECTION_ID=paksitphotos-faces
AWS_SQS_QUEUE_URL=https://sqs.us-west-1.amazonaws.com/242417635684/PaksitPhotos-IndexQueue
```

> If you used a different bucket name, update `AWS_S3_BUCKET_NAME` accordingly.
> The `AWS_SQS_QUEUE_URL` must match the `IndexQueueUrl` from SAM output.

### 5b. Vercel environment variables

1. Go to **Vercel Dashboard** → your project → **Settings** → **Environment Variables**
2. Update **AWS** variables:
   - `AWS_REGION` → `us-west-1`
   - `AWS_S3_BUCKET_NAME` → your new bucket name
   - `AWS_REKOGNITION_COLLECTION_ID` → `paksitphotos-faces`
   - `AWS_SQS_QUEUE_URL` → new queue URL from SAM output
3. Update **Supabase** variables (new project from Step 0b):
   - `NEXT_PUBLIC_SUPABASE_URL` → `https://NEW-PROJECT-ID.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` → new anon key
   - `SUPABASE_SERVICE_ROLE_KEY` → new service role key
4. Verify these are also set (they don't change during migration):
   - `AWS_ACCESS_KEY_ID`
   - `AWS_SECRET_ACCESS_KEY`
4. **Redeploy** after updating env vars (Vercel doesn't auto-redeploy on env changes)
5. **Change Vercel function region** → Settings → Functions → Region → select **US West (N. California) `us-west-1`** (Vercel defaults to `us-east-1`)

---

## Step 6: Update SAM Template After Quota Approval

Once both `us-west-1` quota requests are approved:

### 6a. Edit `aws/template.yaml`

Change `RekognitionTPS` default:

```yaml
RekognitionTPS:
  Type: Number
  Default: 100    # was 5
  MaxValue: 200   # was 100
```

Change Lambda `ReservedConcurrentExecutions`:

```yaml
ReservedConcurrentExecutions: 50  # was 15
```

### 6b. Redeploy

```bash
cd aws
sam build
sam deploy --region us-west-1
```

> No need for `--guided` again — SAM remembers parameters in `samconfig.toml`.

---

## Step 7: Test the Full Pipeline

### 7a. Upload test photos

1. Start dev server: `npm run dev`
2. Log in, create a test event
3. Upload 5–10 photos
4. Verify photos land in S3:
   ```bash
   aws s3 ls s3://paksitphotos-uploads/events/ --region us-west-1 --recursive | head -10
   ```

### 7b. Verify Lambda processing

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

### 7c. Verify face search

1. Wait for photos to show "done" processing status in the UI
2. Go to the event page → click "Find a Person"
3. Upload a reference face photo
4. Confirm matching results appear with confidence scores

### 7d. Verify downloads

1. Select photos from search results
2. Click download — confirm the filename modal appears
3. Enter a custom name and confirm files download correctly

### 7e. Verify thumbnails and display images

```bash
# Should see generated thumbnails
aws s3 ls s3://paksitphotos-uploads/thumbnails/ --region us-west-1 --recursive | head -5

# Should see generated display images
aws s3 ls s3://paksitphotos-uploads/display/ --region us-west-1 --recursive | head -5
```

---

## Step 8: Deploy to Vercel

```bash
# If connected to GitHub — just push
git push origin master

# Or deploy manually
npx vercel --prod
```

### Verify production

1. Visit your Vercel production URL
2. Log in with client credentials
3. Create an event, upload a few test photos
4. Run a face search
5. Download results
6. Confirm everything works end-to-end

---

## Step 9: Clean Up Old Asia Resources

**Only do this after confirming everything works in `us-west-1`.**

### Delete old Supabase project (Tokyo)

1. Go to **[Supabase Dashboard](https://supabase.com/dashboard)**
2. Select your **old** Tokyo project
3. Go to **Settings → General**
4. Scroll to the bottom → **"Delete project"**
5. Type the project name to confirm

> Only delete after you've verified the new US West project works end-to-end. There is no undo.

### Delete old S3 bucket

```bash
# First empty the bucket (required before deletion)
aws s3 rm s3://paksitphotos-uploads --recursive --region ap-southeast-1

# Then delete the bucket
aws s3api delete-bucket --bucket paksitphotos-uploads --region ap-southeast-1
```

> Skip this if you used a different bucket name for production.

### Delete old Rekognition collection

```bash
aws rekognition delete-collection \
  --collection-id paksitphotos-faces \
  --region ap-southeast-1
```

### Delete old CloudFormation/SAM stack

```bash
aws cloudformation delete-stack \
  --stack-name PaksitPhotos \
  --region ap-southeast-1
```

### Verify cleanup

```bash
# Should return error (bucket gone)
aws s3api head-bucket --bucket paksitphotos-uploads --region ap-southeast-1

# Should return error (collection gone)
aws rekognition describe-collection \
  --collection-id paksitphotos-faces \
  --region ap-southeast-1
```

---

## Quick Reference: What Changes Where

| What | Asia (dev) | US West (prod) |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://OLD-PROJECT-ID.supabase.co` (Tokyo) | `https://NEW-PROJECT-ID.supabase.co` (N. California) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | old anon key | new anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | old service role key | new service role key |
| `AWS_REGION` | `ap-southeast-1` | `us-west-1` |
| `AWS_S3_BUCKET_NAME` | `paksitphotos-uploads` | `paksitphotos-uploads` (or new name) |
| `AWS_REKOGNITION_COLLECTION_ID` | `paksitphotos-faces` | `paksitphotos-faces` |
| `AWS_SQS_QUEUE_URL` | `https://sqs.ap-southeast-1.amazonaws.com/...` | `https://sqs.us-west-1.amazonaws.com/...` |
| Rekognition IndexFaces TPS | 5 (default) | 100 (after quota approval) |
| Lambda concurrent executions | 15 | 50 (after quota approval) |

---

## Important Reminders

- **Supabase does not support region migration** — you must create a new project and re-run migrations
- Supabase only stores metadata (events, photo records, face mappings) — actual photos live in S3
- Rekognition collections and S3 buckets are **region-bound** — just changing `AWS_REGION` without creating new resources will break the app
- Face indexes do **not** transfer across regions — all photos must be re-uploaded and re-indexed
- Vercel serverless functions default to `us-east-1` — configure Vercel's function region to `us-west-1` in project settings for lowest latency to your N. California client
- Quota increases are **per-region** — your Singapore quotas do not apply in US West
- The S3 → SQS notification is a **manual CLI step** after every SAM deploy
- After updating Vercel env vars, you must **redeploy** for changes to take effect
