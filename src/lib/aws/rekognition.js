import { RekognitionClient } from '@aws-sdk/client-rekognition';

let client;

export function getRekognitionClient() {
  if (client) return client;

  client = new RekognitionClient({
    region: process.env.AWS_REGION,
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
  });

  return client;
}

export const FACE_COLLECTION_ID = process.env.AWS_REKOGNITION_COLLECTION_ID;
