import { S3Client } from '@aws-sdk/client-s3';

let client;

export function getS3Client() {
  if (client) return client;

  client = new S3Client({
    region: process.env.AWS_REGION,
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
  });

  return client;
}

export const S3_BUCKET = process.env.AWS_S3_BUCKET_NAME;
