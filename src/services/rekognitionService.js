// Rekognition service — AWS Rekognition API calls (IndexFaces, SearchFacesByImage, DetectText)
// NOTE: This file is for server-side use only (API routes).

import { SearchFacesByImageCommand } from '@aws-sdk/client-rekognition';
import { getRekognitionClient, FACE_COLLECTION_ID } from '@/lib/aws/rekognition';

export async function searchFacesByImage(imageBytes, { threshold = 80, maxFaces = 100 } = {}) {
  const rekognition = getRekognitionClient();

  const command = new SearchFacesByImageCommand({
    CollectionId: FACE_COLLECTION_ID,
    Image: { Bytes: imageBytes },
    FaceMatchThreshold: threshold,
    MaxFaces: maxFaces,
  });

  const result = await rekognition.send(command);
  return {
    faceMatches: result.FaceMatches || [],
    searchedFaceBoundingBox: result.SearchedFaceBoundingBox || null,
  };
}
