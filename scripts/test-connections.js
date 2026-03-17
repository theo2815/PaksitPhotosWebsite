/**
 * PaksitPhotos — Connection Test Script
 * 
 * Tests connectivity to all 3 external services:
 *   1. Supabase (DB + Auth)
 *   2. AWS S3 (Photo storage)
 *   3. AWS Rekognition (Face AI)
 * 
 * Usage: node scripts/test-connections.js
 */

require('dotenv').config({ path: '.env.local' });

const { createClient } = require('@supabase/supabase-js');
const { S3Client, HeadBucketCommand } = require('@aws-sdk/client-s3');
const { RekognitionClient, ListCollectionsCommand } = require('@aws-sdk/client-rekognition');

const results = [];

function log(service, status, detail = '') {
  const icon = status === 'ok' ? '✅' : '❌';
  const msg = `${icon} ${service}${detail ? ': ' + detail : ''}`;
  console.log(msg);
  results.push({ service, status });
}

async function testSupabase() {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!url || !key) {
      log('Supabase', 'fail', 'Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
      return;
    }

    const supabase = createClient(url, key);
    const { error } = await supabase.from('events').select('id').limit(1);

    if (error && error.code !== 'PGRST116') {
      // PGRST116 = "no rows" — that's fine, table exists but empty
      log('Supabase', 'fail', error.message);
    } else {
      log('Supabase', 'ok', 'Connected, events table accessible');
    }
  } catch (err) {
    log('Supabase', 'fail', err.message);
  }
}

async function testS3() {
  try {
    const bucket = process.env.AWS_S3_BUCKET_NAME;
    if (!bucket) {
      log('AWS S3', 'fail', 'Missing AWS_S3_BUCKET_NAME');
      return;
    }

    const s3 = new S3Client({
      region: process.env.AWS_REGION,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      },
    });

    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
    log('AWS S3', 'ok', `Bucket "${bucket}" accessible`);
  } catch (err) {
    if (err.name === 'NotFound') {
      log('AWS S3', 'fail', `Bucket "${process.env.AWS_S3_BUCKET_NAME}" not found`);
    } else {
      log('AWS S3', 'fail', err.message);
    }
  }
}

async function testRekognition() {
  try {
    const collectionId = process.env.AWS_REKOGNITION_COLLECTION_ID;
    if (!collectionId) {
      log('Rekognition', 'fail', 'Missing AWS_REKOGNITION_COLLECTION_ID');
      return;
    }

    const rekog = new RekognitionClient({
      region: process.env.AWS_REGION,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      },
    });

    const { CollectionIds } = await rekog.send(new ListCollectionsCommand({}));
    const found = CollectionIds.includes(collectionId);

    if (found) {
      log('Rekognition', 'ok', `Collection "${collectionId}" found`);
    } else {
      log('Rekognition', 'fail', `Collection "${collectionId}" not found. Available: ${CollectionIds.join(', ') || 'none'}`);
    }
  } catch (err) {
    log('Rekognition', 'fail', err.message);
  }
}

async function main() {
  console.log('\n🔍 PaksitPhotos — Connection Tests\n');
  console.log('─'.repeat(40));

  await testSupabase();
  await testS3();
  await testRekognition();

  console.log('─'.repeat(40));

  const failed = results.filter((r) => r.status === 'fail').length;
  if (failed === 0) {
    console.log('\n🎉 All services connected!\n');
  } else {
    console.log(`\n⚠️  ${failed} service(s) failed. Check your .env.local values.\n`);
    process.exit(1);
  }
}

main();
