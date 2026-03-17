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

### 2. Build and deploy the SAM stack

```bash
sam build
sam deploy --guided
```

During guided deployment you will be prompted for:

| Parameter | Description | Example |
|---|---|---|
| `S3BucketName` | Your existing S3 bucket | `paksitphotos-uploads` |
| `SupabaseUrl` | Supabase project URL | `https://xxx.supabase.co` |
| `SupabaseServiceRoleKey` | Service role key (not anon key) | `eyJhbG...` |
| `RekognitionCollectionId` | Rekognition face collection ID | `paksitphotos-faces` |
| `RekognitionTPS` | Reserved concurrency (10 if account has low Lambda quota) | `10` |
| `LambdaTimeout` | Lambda timeout in seconds | `60` |
| `SQSBatchSize` | Messages per Lambda invocation | `5` |

SAM will save your answers to `samconfig.toml` for future deploys.

### 3. Attach S3 event notification to your existing bucket

SAM cannot modify an S3 bucket it did not create. After the stack deploys, run the CLI command from the `S3NotificationCommand` output:

```bash
aws s3api put-bucket-notification-configuration \
  --bucket paksitphotos-uploads \
  --notification-configuration '{
    "QueueConfigurations": [{
      "QueueArn": "<IndexQueueArn from stack outputs>",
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

### 4. Run the Supabase migration

Before using the pipeline, run migration `003_realtime_and_status.sql` on your Supabase project to enable Realtime on the `photos` table.

### 5. Verify

Upload a test image to `s3://paksitphotos-uploads/events/<any-event-id>/test.jpg` and check:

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
    |  VisibilityTimeout: 360s
    |  MaxReceiveCount: 3 -> DLQ
    v
Lambda (PaksitPhotos-FaceIndexer)
    |  Reserved concurrency: 25
    |  Batch size: 5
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
cd aws
sam build && sam deploy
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
