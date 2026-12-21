#!/usr/bin/env bash
# Deploy the Zaps split manager and escrow contracts.
# Usage: SOURCE_IDENTITY=<stellar-cli-identity> ./scripts/deploy_split_payments.sh [testnet]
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
      echo "Refusing mainnet deployment: release approval is required." >&2
      exit 1
    fi
    ;;
  *) echo "Unknown network '${NETWORK}'. Use testnet or mainnet." >&2; exit 1 ;;
esac

if [[ -z "${SOURCE_IDENTITY:-}" ]]; then
  echo "Set SOURCE_IDENTITY to a Stellar CLI identity (see: stellar keys ls)." >&2
  exit 1
fi
command -v stellar >/dev/null || { echo "The stellar CLI is required." >&2; exit 1; }
ADMIN_ADDRESS="${ADMIN_ADDRESS:-$(stellar keys address "$SOURCE_IDENTITY")}" # Public admin address

(
  cd "$CONTRACTS_DIR"
  cargo "+${TOOLCHAIN}" build --target wasm32v1-none --release -p zaps-split-manager -p zaps-split-escrow
)

MANAGER_ID="$(stellar contract deploy --wasm "${WASM_DIR}/zaps_split_manager.wasm" --source-account "$SOURCE_IDENTITY" --network "$NETWORK")"
stellar contract invoke --id "$MANAGER_ID" --source-account "$SOURCE_IDENTITY" --network "$NETWORK" -- initialize --admin "$ADMIN_ADDRESS"

ESCROW_ID="$(stellar contract deploy --wasm "${WASM_DIR}/zaps_split_escrow.wasm" --source-account "$SOURCE_IDENTITY" --network "$NETWORK")"
stellar contract invoke --id "$ESCROW_ID" --source-account "$SOURCE_IDENTITY" --network "$NETWORK" -- initialize --manager "$MANAGER_ID"

echo "NETWORK=${NETWORK}"
echo "ADMIN_ADDRESS=${ADMIN_ADDRESS}"
echo "ZAPS_SPLIT_MANAGER_CONTRACT_ID=${MANAGER_ID}"
echo "ZAPS_SPLIT_ESCROW_CONTRACT_ID=${ESCROW_ID}"
