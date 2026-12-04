#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(node -p 'require("./orca-plugin.json").version')
name="orca-opendesign-usage"
artifact="$PWD/dist/$name-$version.zip"
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT

mkdir -p dist "$stage/$name"
cp -R orca-plugin.json src licenses LICENSE README.md "$stage/$name/"
(
  cd "$stage"
  zip -qr "$name-$version.zip" "$name"
)
mv "$stage/$name-$version.zip" "$artifact"
printf '%s\n' "$artifact"
