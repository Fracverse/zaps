#!/usr/bin/env bash
# Deploy and initialise the Zaps Circle contracts (zaps-circle and zaps-circle-factory).
#
# Usage:
#   SOURCE_IDENTITY=<stellar-cli-identity-name> ./scripts/deploy_circles.sh [testnet]
#
# - SOURCE_IDENTITY is the *name* of an identity in the Stellar CLI keystore.
#   This script never reads, prints or stores secret keys.
# - The admin of both contracts is the public address of SOURCE_IDENTITY unless
#   ADMIN_ADDRESS is set (a G... or C... address).
# - Only testnet is allowed by default. Mainnet requires explicit release approval:
#   ZAPS_MAINNET_RELEASE_APPROVED=yes ./scripts/deploy_circles.sh mainnet
#   Do not set that variable until the security review and release sign-off are done.
# - RUST_TOOLCHAIN defaults to 1.91.0, the toolchain pinned by CI.
#
# Output: the deployed contract ids, printed as KEY=VALUE lines.

set -euo pipefail

NETWORK="${1:-testnet}"
TOOLCHAIN="${RUST_TOOLCHAIN:-1.91.0}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONTRACTS_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
WASM_DIR="${CONTRACTS_DIR}/target/wasm32v1-none/release"

case "$NETWORK" in
  testnet) ;;
  mainnet)
    if [[ "${ZAPS_MAINNET_RELEASE_APPROVED:-}" != "yes" ]]; then
      echo "Refusing mainnet deployment: set ZAPS_MAINNET_RELEASE_APPROVED=yes after release approval." >&2
      exit 1
    fi
    ;;
  *)
    echo "Unknown network '${NETWORK}'. Use testnet." >&2
    exit 1
    ;;
esac

if [[ -z "${SOURCE_IDENTITY:-}" ]]; then
  echo "Set SOURCE_IDENTITY to the name of a Stellar CLI identity (see: stellar keys ls)." >&2
  exit 1
fi

command -v stellar >/dev/null || { echo "The stellar CLI is required." >&2; exit 1; }

ADMIN_ADDRESS="${ADMIN_ADDRESS:-$(stellar keys address "$SOURCE_IDENTITY")}"

echo "Building Zaps Circle contracts with Rust ${TOOLCHAIN}..." >&2
(
  cd "$CONTRACTS_DIR"
  cargo "+${TOOLCHAIN}" build --target wasm32v1-none --release \
    -p zaps-circle -p zaps-circle-factory
)

echo "Deploying zaps-circle to ${NETWORK}..." >&2
CIRCLE_ID="$(stellar contract deploy \
  --wasm "${WASM_DIR}/zaps_circle.wasm" \
  --source-account "$SOURCE_IDENTITY" \
  --network "$NETWORK")"

echo "Initialising zaps-circle (admin ${ADMIN_ADDRESS})..." >&2
stellar contract invoke --id "$CIRCLE_ID" \
  --source-account "$SOURCE_IDENTITY" --network "$NETWORK" \
  -- initialize --admin "$ADMIN_ADDRESS"

echo "Deploying zaps-circle-factory to ${NETWORK}..." >&2
FACTORY_ID="$(stellar contract deploy \
  --wasm "${WASM_DIR}/zaps_circle_factory.wasm" \
  --source-account "$SOURCE_IDENTITY" \
  --network "$NETWORK")"

echo "Initialising zaps-circle-factory (circle contract ${CIRCLE_ID})..." >&2
stellar contract invoke --id "$FACTORY_ID" \
  --source-account "$SOURCE_IDENTITY" --network "$NETWORK" \
  -- initialize --admin "$ADMIN_ADDRESS" --circle_contract "$CIRCLE_ID"

echo "NETWORK=${NETWORK}"
echo "ADMIN_ADDRESS=${ADMIN_ADDRESS}"
echo "ZAPS_CIRCLE_CONTRACT_ID=${CIRCLE_ID}"
echo "ZAPS_CIRCLE_FACTORY_CONTRACT_ID=${FACTORY_ID}"
