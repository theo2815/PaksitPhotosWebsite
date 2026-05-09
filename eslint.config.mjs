import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';

const config = [
  {
    ignores: [
      '.next/**',
      'node_modules/**',
      'aws/lambda/**',
      'aws/lambda-cleanup/**',
      'scripts/**',
      'coverage/**',
      'public/**',
    ],
  },
  ...nextCoreWebVitals,
];

export default config;
