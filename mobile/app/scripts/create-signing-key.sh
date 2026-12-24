#!/usr/bin/env bash
# Creates the Android signing key, once and for good, and hands it to the release workflow.
#   create-signing-key.sh DIR                 create DIR/modulo-release.jks and its password
#   create-signing-key.sh DIR --github REPO   also fill the environment android-release of REPO (needs gh)
# Never prints a password and never replaces a key. Back up DIR offline: without this key, installed
# apps can no longer be updated.
set -Eeuo pipefail
umask 077
[[ $# == 1 || ( $# == 3 && $2 == --github ) ]] || { sed -n '2,6p' "$0" | cut -c3-; exit 2; }
dir=$1 repo=${3:-} alias=modulo
store=$dir/modulo-release.jks pass=$dir/password

if [[ -n $repo ]]; then
  # Whoever may start the workflow could otherwise sign anything.
  reviewers=$(gh api "repos/$repo/environments/android-release" \
    --jq '[.protection_rules[] | select(.type == "required_reviewers") | .reviewers[]] | length' 2>/dev/null) || reviewers=0
  [[ $reviewers =~ ^[1-9] ]] || { echo "Create the environment android-release in $repo with a required reviewer first." >&2; exit 1; }
fi

if [[ -e $store || -e $pass ]]; then
  echo "Keeping the key in $dir"
else
  mkdir -p "$dir"
  openssl rand -hex 32 | tr -d '\n' > "$pass"
  # PKCS12 has one password for the store and the key.
  keytool -genkeypair -keystore "$store" -storetype PKCS12 -storepass:file "$pass" -alias "$alias" \
    -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Modulo"
  echo "Created $store"
fi
keytool -list -v -keystore "$store" -storepass:file "$pass" -alias "$alias" | sed -n 's/^[[:space:]]*SHA256: /Certificate SHA-256: /p' | tee "$dir/fingerprint.txt"
[[ -s $dir/fingerprint.txt ]]

if [[ -n $repo ]]; then
  put() { gh secret set "$1" --repo "$repo" --env android-release; }
  base64 -w0 "$store" | put MODULO_ANDROID_KEYSTORE_BASE64
  put MODULO_ANDROID_KEYSTORE_PASSWORD < "$pass"
  put MODULO_ANDROID_KEY_PASSWORD < "$pass"
  printf %s "$alias" | put MODULO_ANDROID_KEY_ALIAS
fi
