# PaksitPhotos -- Face Indexing Pipeline (AWS)

S3 ObjectCreated -> SQS -> Lambda -> Rekognition IndexFaces -> Supabase

---

## Prerequisites

| Tool | Version | Install |
|---|---|---|
| AWS CLI | v2+ | https://docs.aws.amazon.com/cli/latest/userguide/install-cliv2.html |
| AWS SAM CLI | v1.100+ | https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html |
| Node.js | v20+ | https://nodejs.org |

Ensure `aws configure` has been run with credentials that have permissions to create IAM roles, Lambda functions, SQS queues, and S3 notifications.

---

## Quick Start

### 1. Install Lambda dependencies

```bash
cd aws/lambda
npm install
cd ..
```

### 2. Set Supabase secrets as environment variables

```bash
export SUPABASE_URL=https://your-project.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
```

> **Tip**: Add these to your shell profile or a `.env` file (already gitignored) so you don't have to set them every time.

### 3. Build and deploy (one command)

```bash
./aws/deploy.sh
```

This script:
1. Validates that `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set
2. Runs `sam build`
3. Runs `sam deploy` using `samconfig.toml` defaults + your secrets

All non-secret parameters (stack name, region, S3 bucket, Rekognition collection, etc.) are stored in `aws/samconfig.toml` (gitignored). Edit that file to change defaults.

**First-time deploy?** The script will show a changeset for review. Type `y` to confirm.

<details>
<summary>Manual deploy (without the script)</summary>

```bash
cd aws
sam build
sam deploy \
  --parameter-overrides \
    "SupabaseUrl=$SUPABASE_URL" \
    "SupabaseServiceRoleKey=$SUPABASE_SERVICE_ROLE_KEY"
```

Or for a fully interactive first-time setup:
```bash
sam deploy --guided
```
</details>

### 4. Attach S3 event notification to your existing bucket

SAM cannot modify an S3 bucket it did not create. After the stack deploys, copy the rendered command from the `S3NotificationCommand` stack output (it embeds the IndexQueueArn for you) and run it.

```bash
aws cloudformation describe-stacks \
  --stack-name PaksitPhotos \
  --query 'Stacks[0].Outputs[?OutputKey==`S3NotificationCommand`].OutputValue' \
  --output text \
  | bash
```

> **Note:** Do NOT commit `aws/s3-notification.json` to the repository — it embeds your AWS account ID. The file is gitignored. Always render the command from SAM stack outputs at deploy time.

### 5. Run the Supabase migration

Before using the pipeline, run migration `003_realtime_and_status.sql` on your Supabase project to enable Realtime on the `photos` table.

### 6. Verify

Upload a test image to `s3://paksitphotos-uploads-prod/events/<any-event-id>/test.jpg` and check:

1. SQS queue receives a message (check in AWS Console > SQS)
2. Lambda executes (check CloudWatch Logs > `/aws/lambda/PaksitPhotos-FaceIndexer`)
3. Supabase `photos` row flips from `pending` to `done`

---

## Architecture

```
S3 (events/ prefix)
    |
    v  ObjectCreated event
SQS Queue (PaksitPhotos-IndexQueue)
    |  VisibilityTimeout: 720s
    |  MaxReceiveCount: 3 -> DLQ
    v
Lambda (PaksitPhotos-FaceIndexer)
    |  Batch size: 15 (with 5s batching window)
    |  Partial batch failure reporting
    |
    |- Rekognition.IndexFaces()
    |- Supabase: photos.processing_status = 'done'
    |- Supabase: face_mappings.insert()
    |
    v
Supabase Realtime -> Browser (live status updates)
```

---

## Operations

### Monitor processing

- **CloudWatch Logs**: `/aws/lambda/PaksitPhotos-FaceIndexer`
- **SQS Queue depth**: AWS Console > SQS > PaksitPhotos-IndexQueue > Messages Available
- **DLQ depth**: AWS Console > SQS > PaksitPhotos-IndexDLQ > Messages Available

### Check for failed messages

Messages that fail 3 times land in the DLQ. To inspect:

```bash
aws sqs receive-message \
  --queue-url <DLQ URL from stack outputs> \
  --max-number-of-messages 10
```

### Reprocess DLQ messages

Use the SQS Console "Start DLQ redrive" feature, or manually move messages back to the main queue.

### Adjust throughput

To change the Rekognition TPS limit (e.g., after AWS approves a quota increase):

```bash
sam deploy --parameter-overrides RekognitionTPS=50
```

This updates the Lambda reserved concurrency.

### Update Lambda code

```bash
./aws/deploy.sh
```

---

## Costs

| Resource | Cost |
|---|---|
| SQS | Free tier: 1M requests/month |
| Lambda | Free tier: 1M invocations + 400K GB-seconds/month |
| Rekognition IndexFaces | $0.001 per image |
| CloudWatch Logs | $0.50/GB ingested |

For 20K photos/event: ~$20 Rekognition + negligible Lambda/SQS costs.

---

## Troubleshooting

| Issue | Cause | Fix |
|---|---|---|
| Lambda not triggered | S3 notification not attached | Run the `put-bucket-notification-configuration` command |
| Messages going to DLQ | Rekognition throttling or DB errors | Check CloudWatch logs, increase TPS quota if needed |
| Photos stuck in `pending` | Lambda not finding photo rows | Ensure `/api/upload/complete` inserts rows before S3 upload completes |
| `No photo row found` warning in Lambda logs | S3 event fired before Next.js API inserted the row | Normal race condition -- message retries via SQS and succeeds on second attempt |
