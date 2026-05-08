/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['sharp'],
  images: {
    // We pass `unoptimized` on every S3 image because the presigned URL
    // rotates every 30 min — Vercel's optimizer would re-encode each thumb
    // on every rotation, blowing the cache. The `formats`/`deviceSizes`
    // settings stay configured for a future stable image proxy route.
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 1800,
    deviceSizes: [640, 750, 828, 1080, 1200, 1920],
    imageSizes: [180, 200, 256, 400],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'paksitphotos-uploads-prod.s3.us-west-1.amazonaws.com',
      },
      {
        protocol: 'https',
        hostname: 'paksitphotos-uploads-prod.s3.amazonaws.com',
      },
    ],
  },
  async headers() {
    return [
      // Public share routes: no Referer at all so the token-bearing URL
      // never leaks to external destinations (even via the origin).
      {
        source: '/share/:path*',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      {
        source: '/api/public/:path*',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
