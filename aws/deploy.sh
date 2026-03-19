#!/usr/bin/env bash
# ---------------------------------------------------------------
# PaksitPhotos SAM Deploy Script
# Usage:  ./aws/deploy.sh
#
# Requires two environment variables (set in your shell or .env):
#   SUPABASE_URL              - e.g. https://xxx.supabase.co
#   SUPABASE_SERVICE_ROLE_KEY - Supabase service_role key
#
# All other parameters are read from aws/samconfig.toml.
# ---------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# ---------- Validate secrets ----------
if [ -z "${SUPABASE_URL:-}" ]; then
  echo "ERROR: SUPABASE_URL is not set."
  echo "  export SUPABASE_URL=https://your-project.supabase.co"
  exit 1
fi

if [ -z "${SUPABASE_SERVICE_ROLE_KEY:-}" ]; then
  echo "ERROR: SUPABASE_SERVICE_ROLE_KEY is not set."
  echo "  export SUPABASE_SERVICE_ROLE_KEY=your-service-role-key"
  exit 1
fi

# ---------- Build ----------
echo "Building SAM application..."
sam build

# ---------- Deploy ----------
echo ""
echo "Deploying to us-west-1..."
sam deploy \
  --parameter-overrides \
    "SupabaseUrl=${SUPABASE_URL}" \
    "SupabaseServiceRoleKey=${SUPABASE_SERVICE_ROLE_KEY}"

echo ""
echo "Deploy complete! Check the Outputs tab in CloudFormation for the S3 notification command."
