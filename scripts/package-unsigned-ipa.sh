#!/usr/bin/env bash
set -euo pipefail

ROOT="${CM_BUILD_DIR:-$(pwd)}"
SCHEME="${XCODE_SCHEME:-MyMoneyTracker}"
ARCHIVE="$ROOT/build/MyMoneyTracker.xcarchive"
APP="$ARCHIVE/Products/Applications/${SCHEME}.app"
PAYLOAD_ROOT="$ROOT/build/ipa-payload"
OUT_DIR="$ROOT/build/ios/ipa"
IPA="$OUT_DIR/MyMoneyTracker-unsigned.ipa"

if [[ ! -d "$APP" ]]; then
  echo "Unsigned archive is missing $APP" >&2
  exit 1
fi

rm -rf "$PAYLOAD_ROOT"
mkdir -p "$PAYLOAD_ROOT/Payload" "$OUT_DIR"
cp -R "$APP" "$PAYLOAD_ROOT/Payload/"

if [[ -d "$PAYLOAD_ROOT/Payload/${SCHEME}.app/_CodeSignature" ]]; then
  echo "The archive contains a code signature. This pipeline must produce an unsigned IPA for AltStore." >&2
  exit 1
fi

rm -f "$IPA"
(
  cd "$PAYLOAD_ROOT"
  zip -r "$IPA" Payload
)

echo "Wrote unsigned IPA $IPA"
