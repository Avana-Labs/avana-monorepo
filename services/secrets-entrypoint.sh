#!/bin/sh
# SPDX-License-Identifier: BUSL-1.1
# Copyright (c) 2026 Avana Labs
#
# Container entrypoint for services that read secrets from files (*_FILE variables, keystores). A platform that
# injects secrets as environment variables (ECS) names them in SECRETS_TO_FILES, space separated; each one is written
# to $SECRETS_DIR/<NAME> (mode 0400), removed from the environment, and the service command runs in its place.
# With SECRETS_TO_FILES unset this only runs the command, so the same image works with mounted secret files.
set -eu

dir="${SECRETS_DIR:-/run/secrets}"
if [ -n "${SECRETS_TO_FILES:-}" ]; then
  umask 077
  mkdir -p "$dir"
  for name in $SECRETS_TO_FILES; do
    case "$name" in
      *[!A-Za-z0-9_]* | "") echo "secrets-entrypoint: bad secret name" >&2; exit 2 ;;
    esac
    eval "set_=\${$name+x}"
    if [ -z "$set_" ]; then
      echo "secrets-entrypoint: $name is not set" >&2
      exit 2
    fi
    eval "printf '%s' \"\$$name\"" > "$dir/$name"
    chmod 0400 "$dir/$name"
    unset "$name"
  done
  unset SECRETS_TO_FILES
fi

exec "$@"
