#!/usr/bin/env bash
set -euo pipefail

unsigned_bundle=$1
signed_bundle=$2
: "${ANDROID_PLAY_UPLOAD_KEYSTORE_BASE64:?Set the Play upload keystore secret}"
: "${ANDROID_PLAY_UPLOAD_KEYSTORE_PASSWORD:?Set the Play upload keystore password secret}"
: "${ANDROID_PLAY_UPLOAD_KEY_ALIAS:?Set the Play upload key alias secret}"
: "${ANDROID_PLAY_UPLOAD_KEY_PASSWORD:?Set the Play upload key password secret}"
: "${ANDROID_PLAY_UPLOAD_CERT_SHA256:?Set the Play upload certificate fingerprint variable}"

umask 077
signing_dir=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/vault-play-signing.XXXXXX")
trap 'rm -rf -- "$signing_dir"' EXIT
keystore="$signing_dir/upload.keystore"
printf '%s' "$ANDROID_PLAY_UPLOAD_KEYSTORE_BASE64" | base64 --decode > "$keystore"
unset ANDROID_PLAY_UPLOAD_KEYSTORE_BASE64

expected=$(printf '%s' "$ANDROID_PLAY_UPLOAD_CERT_SHA256" | tr -d ':' | tr '[:upper:]' '[:lower:]')
actual=$(keytool -exportcert -keystore "$keystore" -alias "$ANDROID_PLAY_UPLOAD_KEY_ALIAS" \
  -storepass:env ANDROID_PLAY_UPLOAD_KEYSTORE_PASSWORD | shasum -a 256 | cut -d ' ' -f 1)
if [[ "$actual" != "$expected" ]]; then
  echo "The keystore alias does not match the configured Play upload certificate." >&2
  exit 1
fi

jarsigner -keystore "$keystore" -storepass:env ANDROID_PLAY_UPLOAD_KEYSTORE_PASSWORD \
  -keypass:env ANDROID_PLAY_UPLOAD_KEY_PASSWORD -signedjar "$signed_bundle" \
  "$unsigned_bundle" "$ANDROID_PLAY_UPLOAD_KEY_ALIAS"
jarsigner -verify -strict -keystore "$keystore" -storepass:env ANDROID_PLAY_UPLOAD_KEYSTORE_PASSWORD \
  "$signed_bundle" "$ANDROID_PLAY_UPLOAD_KEY_ALIAS"
