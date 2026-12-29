#!/bin/sh
# Builds a commit without local changes and packs it. The same commit gives the same archive.
set -eu
if [ -n "$(git status --porcelain)" ]; then
  echo "Commit or remove local changes first" >&2
  exit 1
fi
npm run build >&2
root=$(mktemp -d "$PWD/.work/archive-XXXXXX")
trap 'rm -rf "$root"' EXIT
id=$(node scripts/release.mjs "$root")
mv "$root/$id.html" "$root/public/index.html"
export GIT_DIR="$root/git" GIT_WORK_TREE="$root/public"
git init --quiet
git -c core.autocrlf=false add --all --force
out=".work/freeink-web-$id.tar.gz"
git -c tar.umask=0022 archive --format=tar.gz --mtime=2026-01-01T00:00:00Z --output="$out" "$(git write-tree)"
shasum -a 256 "$out"
