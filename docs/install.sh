#!/bin/sh
set -eu

fail() {
  printf 'Surety install failed. %s\n' "$1" >&2
  exit 1
}

download() {
  curl -qfsSL --proto '=https' --retry 3 --output "$tmp/$1" "$base/$1" ||
    fail "Could not download $base/$1"
}

main() {
  case "$(uname -s)" in
    Darwin) os=darwin ;;
    Linux)  os=linux ;;
    *) fail "Surety requires macOS or Linux." ;;
  esac
  case "$(uname -m)" in
    arm64|aarch64) arch=arm64 ;;
    x86_64|amd64)  arch=x64 ;;
    *) fail "Surety requires an ARM64 or x86-64 processor." ;;
  esac
  if [ "$os" = darwin ] && [ "$arch" = x64 ] && [ "$(/usr/sbin/sysctl -in hw.optional.arm64)" = 1 ]; then
    arch=arm64
  fi

  releases=https://github.com/SundaeSwap-finance/surety/releases
  version=${SURETY_VERSION:-latest}
  case "$version" in
    latest) base=$releases/latest/download ;;
    *[!a-zA-Z0-9._-]*|.*) fail "Invalid release tag." ;;
    *) base=$releases/download/$version ;;
  esac
  asset=surety-$os-$arch.gz
  bin=${SURETY_INSTALL_DIR:-"$HOME/.local/bin"}
  case "$bin" in
    /*) ;;
    *) fail "SURETY_INSTALL_DIR must be an absolute path." ;;
  esac
  [ ! -d "$bin/surety" ] || fail "$bin/surety is a directory."
  mkdir -p "$bin"
  tmp=$(mktemp -d "$bin/.surety.XXXXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 1' HUP INT TERM

  printf 'Downloading Surety for %s-%s (%s)\n' "$os" "$arch" "$version"
  download SHA256SUMS
  expected=$(awk -v file="$asset" '$2 == file {print $1}' "$tmp/SHA256SUMS")
  [ "${#expected}" -eq 64 ] || fail "Missing or invalid checksum for $asset."
  download "$asset"
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum < "$tmp/$asset")
  elif command -v shasum >/dev/null 2>&1; then
    actual=$(shasum -a 256 < "$tmp/$asset")
  else
    fail "Install sha256sum or shasum to verify the download."
  fi
  [ "${actual%% *}" = "$expected" ] || fail "SHA-256 mismatch for $asset."

  gzip -dc "$tmp/$asset" > "$tmp/surety" || fail "Could not unpack $asset."
  chmod 755 "$tmp/surety"
  "$tmp/surety" --help >/dev/null || fail "The downloaded binary cannot run on this system."
  mv -f "$tmp/surety" "$bin/surety"
  printf 'Installed Surety at %s/surety\n' "$bin"
  case ":${PATH:-}:" in
    *:"$bin":*) ;;
    *) printf 'Add %s to your PATH.\n' "$bin" ;;
  esac
  printf 'Run surety init in your project to get started.\n'
}

main
