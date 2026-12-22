#!/usr/bin/env bash
# Smoke test for the web image's nginx behaviour (compression, caching, 404s, routes).
# Usage: front/scripts/smoke-nginx.sh <image-tag>
# Needs docker, curl, node and ss. Creates and removes its own container and network.
set -euo pipefail

image="${1:?usage: smoke-nginx.sh <image-tag>}"
name="dfwsc-web-smoke-$$"
tmp="$(mktemp -d)"
failures=0

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*"
  failures=$((failures + 1))
}

port=""
for _ in $(seq 1 50); do
  candidate=$((20000 + RANDOM % 20000))
  if ! ss -ltnH "sport = :$candidate" | grep -q .; then
    port=$candidate
    break
  fi
done
[ -n "$port" ] || { echo "no free port found" >&2; exit 1; }
base="http://127.0.0.1:$port"

# A user-defined network has Docker DNS, so the /api/ upstream fails fast with 502.
docker network create "$name" >/dev/null
docker run -d --name "$name" --network "$name" -p "127.0.0.1:$port:80" "$image" >/dev/null

for i in $(seq 1 50); do
  curl -s -o /dev/null -m 2 "$base/robots.txt" && break
  [ "$i" -lt 50 ] || { docker logs "$name"; echo "container never became ready" >&2; exit 1; }
  sleep 0.2
done

# request <path> [curl args...]: sets $status; headers in $tmp/h, raw body in $tmp/b.
request() {
  local path="$1"
  shift
  : >"$tmp/b"
  status="$(curl -s -m 20 --path-as-is -D "$tmp/h" -o "$tmp/b" -w '%{http_code}' "$@" "$base$path")" || status=000
}
header() { { grep -i "^$1:" "$tmp/h" || true; } | sed 's/^[^:]*: *//' | tr -d '\r'; }
sha() { sha256sum | cut -d' ' -f1; }
size() { wc -c <"$tmp/b" | tr -d ' '; }
# Hash of the body after undoing whatever Content-Encoding the response declared.
decoded_sha() {
  node -e '
    const fs = require("node:fs"), zlib = require("node:zlib");
    const [file, encoding] = process.argv.slice(1);
    const body = fs.readFileSync(file);
    const decode = { br: zlib.brotliDecompressSync, gzip: zlib.gunzipSync }[encoding];
    process.stdout.write(decode ? decode(body) : body);
  ' "$tmp/b" "$(header content-encoding)" | sha
}
file_sha() { docker exec "$name" cat "/usr/share/nginx/html$1" | sha; }

expect_status() { [ "$status" = "$2" ] || fail "$1: status $status, want $2"; }
expect_header() {
  local got
  got="$(header "$2")"
  [ "$got" = "$3" ] || fail "$1: $2 is '$got', want '$3'"
}
# Set SMOKE_ANALYTICS_ORIGIN for an image built with VITE_ANALYTICS_SRC.
analytics="${SMOKE_ANALYTICS_ORIGIN:-}"
csp="default-src 'self'; script-src 'self' $analytics; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' https://api.dfwsc.com $analytics; frame-ancestors 'none';"
expect_security() {
  expect_header "$1" content-security-policy "$csp"
  expect_header "$1" strict-transport-security "max-age=63072000; includeSubDomains"
  expect_header "$1" x-content-type-options "nosniff"
  expect_header "$1" x-frame-options "DENY"
  expect_header "$1" referrer-policy "strict-origin-when-cross-origin"
  expect_header "$1" permissions-policy "camera=(), microphone=(), geolocation=()"
}

docker exec "$name" nginx -t >/dev/null 2>&1 || fail "nginx -t"

# --- Precompressed siblings ---
missing="$(docker exec "$name" sh -c 'cd /usr/share/nginx/html/assets
  for f in $(find . -type f \( -name "*.js" -o -name "*.css" \)); do
    for ext in gz br; do
      # precompress.mjs skips a variant that is not smaller, which only tiny files hit.
      [ -f "$f.$ext" ] || [ "$(wc -c <"$f")" -lt 512 ] || echo "$f.$ext"
    done
  done')"
[ -z "$missing" ] || fail "assets without precompressed siblings: $(echo "$missing" | wc -l) (e.g. $(echo "$missing" | head -n1))"

# The other half of that rule: a few-byte file gets no variant, a compressible one gets both.
mkdir -p "$tmp/pre/assets"
printf 'a;\n' >"$tmp/pre/assets/tiny.js"
printf 'export const a = 1;\n%.0s' $(seq 1 50) >"$tmp/pre/assets/big.js"
node "$(dirname "$0")/precompress.mjs" "$tmp/pre" || fail "precompress.mjs failed"
got="$(cd "$tmp/pre/assets" && ls | tr '\n' ' ')"
[ "$got" = "big.js big.js.br big.js.gz tiny.js " ] || fail "precompress.mjs wrote: $got"

# --- Encoding negotiation on the largest JS and CSS asset ---
largest() { docker exec "$name" sh -c "cd /usr/share/nginx/html && ls -S assets/*.$1 | head -n1"; }
immutable="public, max-age=31536000, immutable"
for kind in js css; do
  asset="/$(largest $kind)"
  type="text/css"
  [ "$kind" = js ] && type="application/javascript; charset=utf-8"
  want_sha="$(file_sha "$asset")"
  for case in "gzip, deflate, br, zstd|br" "br|br" "gzip|gzip" "br;q=0, gzip|gzip" "|"; do
    accept="${case%|*}"
    encoding="${case#*|}"
    label="$asset [Accept-Encoding: $accept]"
    request "$asset" -H "Accept-Encoding: $accept"
    expect_status "$label" 200
    expect_header "$label" content-encoding "$encoding"
    expect_header "$label" content-type "$type"
    expect_header "$label" vary "Accept-Encoding"
    expect_header "$label" cache-control "$immutable"
    expect_security "$label"
    [ "$(decoded_sha)" = "$want_sha" ] || fail "$label: decoded body differs"
  done

  for case in "gzip, deflate, br, zstd|br" "gzip|gzip"; do
    accept="${case%|*}"
    encoding="${case#*|}"
    label="$asset [$encoding]"
    request "$asset" -H "Accept-Encoding: $accept" --head
    expect_status "HEAD $label" 200
    expect_header "HEAD $label" content-encoding "$encoding"
    expect_header "HEAD $label" vary "Accept-Encoding"
    expect_header "HEAD $label" content-type "$type"
    etag="$(header etag)"
    request "$asset" -H "Accept-Encoding: $accept" -H "If-None-Match: $etag"
    expect_status "conditional $label" 304
    # nginx strips Content-Encoding from its own gzip_static 304s; the br one comes from the map.
    not_modified_encoding=""
    [ "$encoding" = br ] && not_modified_encoding=br
    expect_header "conditional $label" content-encoding "$not_modified_encoding"
    expect_header "conditional $label" vary "Accept-Encoding"
    expect_header "conditional $label" cache-control "$immutable"
    request "$asset" -H "Accept-Encoding: $accept" -r 0-9
    expect_status "range $label" 206
    expect_header "range $label" content-encoding "$encoding"
    expect_header "range $label" vary "Accept-Encoding"
    expect_header "range $label" cache-control "$immutable"
  done

  accept="gzip, deflate, br, zstd"
  for ext in br gz; do
    request "$asset.$ext" -H "Accept-Encoding: $accept"
    expect_status "$asset.$ext" 404
    expect_header "$asset.$ext" content-encoding ""
    expect_header "$asset.$ext" cache-control "no-store"
  done
done
for path in /index.html.gz /spa.html.gz /robots.txt.gz; do
  request "$path"
  expect_status "$path" 404
done

# --- HTML routes ---
page() { docker exec "$name" sh -c "cd /usr/share/nginx/html && ls resources/$1/*.html | head -n1"; }
tool="$(page tool)"
tool="/${tool%.html}"
category="$(page category)"
category="/${category%.html}"
for route in "/|/index.html" "/pricing|/pricing.html" "/team|/team.html" "/privacy|/privacy.html" \
  "/resources|/resources.html" "$tool|$tool.html" "$category|$category.html" \
  "/admin|/spa.html" "/demos|/spa.html" "/payment-success|/spa.html"; do
  path="${route%|*}"
  want_sha="$(file_sha "${route#*|}")"
  robots=""
  [ "${route#*|}" = /spa.html ] && robots="noindex, nofollow"
  for encoding in "" gzip; do
    label="$path [${encoding:-identity}]"
    request "$path" -H "Accept-Encoding: $encoding"
    expect_status "$label" 200
    expect_header "$label" content-type "text/html; charset=utf-8"
    expect_header "$label" cache-control "no-cache"
    expect_header "$label" content-encoding "$encoding"
    expect_header "$label" x-robots-tag "$robots"
    expect_security "$label"
    [ "$(decoded_sha)" = "$want_sha" ] || fail "$label: decoded body differs"
  done
done
request "/resources?category=testing"
expect_header "/resources?category" x-robots-tag "noindex, follow"

for route in "/pricing/|/pricing" "/pricing/?a=1|/pricing?a=1" "/team/|/team" "/resources/|/resources" \
  "$tool/|$tool" "$category/|$category" \
  "/docs|https://cloud.dfwsc.com/apps/collectives/Developer-Integration-Guide-4" \
  "/docs/|https://cloud.dfwsc.com/apps/collectives/Developer-Integration-Guide-4"; do
  request "${route%|*}"
  expect_status "${route%|*}" 301
  expect_header "${route%|*}" location "${route#*|}"
  expect_security "${route%|*}"
done

# --- HTML not-found page (extension-less, or a direct .html request) ---
want_sha="$(file_sha /404.html)"
for path in /definitely-not-a-page /pricing. /resources/tool/nope /.well-known/nope /index.html /spa.html /404.html; do
  for encoding in "" gzip; do
    label="$path [${encoding:-identity}]"
    request "$path" -H "Accept-Encoding: $encoding"
    expect_status "$label" 404
    expect_header "$label" content-type "text/html; charset=utf-8"
    expect_header "$label" cache-control "no-store"
    expect_header "$label" x-robots-tag "noindex, nofollow"
    expect_security "$label"
    [ "$(decoded_sha)" = "$want_sha" ] || fail "$label: not the not-found page"
  done
done

# --- Tiny 404 for probes ---
for path in /wp-login.php /.env /.git/config /config.yml /foo.json /x.js.map /backup.sql \
  /assets/nope.js /assets/nope.js.map /assets/nope.css /assets/.env /a/b/c.php /resources/x.json \
  /.well-known/nope.json /.well-known/.env; do
  request "$path" -H "Accept-Encoding: gzip, deflate, br, zstd"
  expect_status "$path" 404
  [ "$(size)" -le 32 ] || fail "$path: body is $(size) bytes, want at most 32"
  expect_header "$path" content-type "text/plain; charset=utf-8"
  expect_header "$path" content-encoding ""
  expect_header "$path" cache-control "no-store"
  expect_security "$path"
done

# The API proxy still owns every /api/ URL, extensions and dot-segments included (502: no backend).
for path in /api/v1/health /api/v1/export.csv /api/v1/file.gz /api/.env; do
  request "$path"
  expect_status "$path (proxied)" 502
done

# --- Every real file is still served, byte for byte ---
files="$(docker exec "$name" sh -c 'cd /usr/share/nginx/html && find . -type f ! -name "*.html" ! -name "*.gz" ! -name "*.br" | sed "s|^\.||"')"
for file in $files; do
  request "$file"
  expect_status "$file" 200
  [ "$(sha <"$tmp/b")" = "$(file_sha "$file")" ] || fail "$file: body differs"
  case "$file" in
    /assets/*) want="$immutable" ;;
    /theme-init.js) want="no-cache" ;;
    *.ico | *.png | *.jpg | *.jpeg | *.svg | *.webp | *.gif | *.webmanifest) want="public, max-age=86400" ;;
    *) want="" ;;
  esac
  expect_header "$file" cache-control "$want"
done
for path in /robots.txt /sitemap.xml /llms.txt /favicon.ico; do
  request "$path"
  expect_status "$path" 200
done

# --- Files under /.well-known/ ---
# The build ships none, so put one of each kind into the running container: a normal file
# is served, a dot-file gets the tiny 404 even though it exists.
docker exec -u 0 "$name" sh -c 'mkdir -p /usr/share/nginx/html/.well-known
  echo "Contact: mailto:security@example.com" >/usr/share/nginx/html/.well-known/security.txt
  echo "SMOKE=1" >/usr/share/nginx/html/.well-known/.env'
request /.well-known/security.txt
expect_status /.well-known/security.txt 200
[ "$(sha <"$tmp/b")" = "$(file_sha /.well-known/security.txt)" ] || fail "/.well-known/security.txt: body differs"
request /.well-known/.env
expect_status "existing /.well-known/.env" 404
[ "$(size)" -le 32 ] || fail "existing /.well-known/.env: body is $(size) bytes, want at most 32"
expect_header "existing /.well-known/.env" content-type "text/plain; charset=utf-8"

# --- Health check endpoint ---
# The access log is written per request; a logged sentinel request marks when it has caught up.
sleep 1
before="$(docker logs "$name" 2>&1 | wc -l)"
request /healthz
expect_status /healthz 204
[ "$(size)" -eq 0 ] || fail "/healthz: body is not empty"
expect_header /healthz cache-control "no-store"
expect_security /healthz
request /healthz --head
expect_status "HEAD /healthz" 204
request /smoke-log-sentinel
for _ in $(seq 1 25); do
  docker logs "$name" 2>&1 | grep -q smoke-log-sentinel && break
  sleep 0.2
done
after="$(docker logs "$name" 2>&1 | wc -l)"
[ $((after - before)) -eq 1 ] || fail "/healthz: added $((after - before - 1)) access-log lines"

if [ "$failures" -gt 0 ]; then
  echo "$failures assertion(s) failed for $image"
  exit 1
fi
echo "nginx smoke test passed for $image"
