#!/bin/bash
# Creates a self-signed code signing identity named "VoiceInput Dev" in the login keychain. Run once.
# A stable identity gives every build the same code requirement, so macOS does not forget the
# Accessibility and Microphone grants or the Keychain access each time the app is rebuilt.
# macOS asks for your login password once, to trust the certificate for code signing.
set -euo pipefail
NAME="VoiceInput Dev"
KEYCHAIN="$HOME/Library/Keychains/login.keychain-db"

if security find-identity -v -p codesigning | grep -q "\"$NAME\""; then
  echo "\"$NAME\" already exists."
  exit 0
fi

DIR=$(mktemp -d)
trap 'rm -rf "$DIR"' EXIT
cat > "$DIR/cert.cnf" <<EOF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $NAME
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
EOF

# /usr/bin/openssl is LibreSSL, whose PKCS#12 output the macOS keychain can import.
/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -config "$DIR/cert.cnf" \
  -keyout "$DIR/key.pem" -out "$DIR/cert.pem" 2>/dev/null
/usr/bin/openssl pkcs12 -export -inkey "$DIR/key.pem" -in "$DIR/cert.pem" -name "$NAME" \
  -out "$DIR/id.p12" -passout pass:voiceinput
security import "$DIR/id.p12" -k "$KEYCHAIN" -P voiceinput -T /usr/bin/codesign
security add-trusted-cert -r trustRoot -p codeSign -k "$KEYCHAIN" "$DIR/cert.pem"

security find-identity -v -p codesigning | grep "\"$NAME\"" && echo "Created \"$NAME\"."
