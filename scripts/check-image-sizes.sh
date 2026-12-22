#!/usr/bin/env bash
# Fails when a built image is larger than its budget.
# Usage: scripts/check-image-sizes.sh <image:tag> [<image:tag> ...]
#
# Size = bytes of the image's final filesystem as a tar stream (docker export).
# Unlike `docker image inspect .Size`, this does not change with the Docker
# storage driver, so a developer machine and CI measure the same thing. It does
# not count files that a later layer deletes, so clean up in the same RUN (or in
# an earlier build stage) as the step that creates them.
#
# To change a budget on purpose: build the image, run this script to see the new
# size, edit the number below, and say why in the pull request.
set -euo pipefail

# image kind | budget in MB (1 MB = 1,000,000 bytes)
BUDGETS="
api    233
web    78
backup 280
"

if [ "$#" -eq 0 ]; then
  echo "usage: $0 <image:tag> [<image:tag> ...]" >&2
  exit 2
fi

container=""
cleanup() {
  if [ -n "$container" ]; then
    docker rm "$container" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

failed=0
for image in "$@"; do
  # dfwsc-api:ci -> dfwsc-api; the kind is the budget name found in it.
  repo="${image##*/}"
  repo="${repo%%:*}"
  budget=""
  while read -r kind mb; do
    case "-$repo-" in
      *"-$kind-"*) budget="$mb" ;;
    esac
  done <<<"$(printf '%s' "$BUDGETS" | sed '/^$/d')"
  if [ -z "$budget" ]; then
    echo "FAIL $image: no budget matches this image name" >&2
    failed=1
    continue
  fi

  if ! container="$(docker create --pull=never "$image")"; then
    echo "FAIL $image: cannot create a container; build the image first" >&2
    failed=1
    continue
  fi
  bytes="$(docker export "$container" | wc -c)"
  cleanup
  container=""

  size_mb=$(((bytes + 999999) / 1000000))
  if [ "$bytes" -gt $((budget * 1000000)) ]; then
    echo "FAIL $image: ${size_mb} MB, budget ${budget} MB" >&2
    failed=1
  else
    echo "ok   $image: ${size_mb} MB, budget ${budget} MB"
  fi
done

exit "$failed"
