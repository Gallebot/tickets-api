#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 || ! $1 =~ ^[[:alnum:]][[:alnum:]_.-]*/[[:alnum:]][[:alnum:]_.-]*$ ]]; then
  echo "Uso: bash deploy/huggingface/publish.sh <usuario>/<space>" >&2
  exit 2
fi

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT

cp "$repo"/{package.json,package-lock.json,tsconfig.json,tsconfig.build.json,LICENSE} "$stage/"
tar -C "$repo" --exclude='.env*' --exclude='.venv' --exclude='data' --exclude='tests' \
  -cf - src drizzle | tar -C "$stage" -xf -
mkdir -p "$stage/deploy/huggingface"
cp "$repo/deploy/huggingface/entrypoint.sh" "$stage/deploy/huggingface/"
cp "$repo/deploy/huggingface/"{Dockerfile,README.md} "$stage/"

hf upload "$1" "$stage" --repo-type space
