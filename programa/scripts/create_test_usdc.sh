#!/usr/bin/env bash
set -Eeuo pipefail

# Create or resume the 4U&Me devnet test-USDC mint.
# Keypair paths can be overridden through CLIENT_KEYPAIR,
# FREELANCER_KEYPAIR, MEDIATOR_KEYPAIR, and FEE_PAYER_KEYPAIR.
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MINT_ADDRESS_FILE="$SCRIPT_DIR/test-usdc-mint.address"
ENV_FILE="$ROOT_DIR/.env.example"
README_FILE="$ROOT_DIR/README.md"
KEYPAIR_DIR="${KEYPAIR_DIR:-/home/laura/4ume-test-wallets}"
CLIENT_KEYPAIR="${CLIENT_KEYPAIR:-$KEYPAIR_DIR/cliente.json}"
FREELANCER_KEYPAIR="${FREELANCER_KEYPAIR:-$KEYPAIR_DIR/freelancer.json}"
MEDIATOR_KEYPAIR="${MEDIATOR_KEYPAIR:-$KEYPAIR_DIR/mediador.json}"
FEE_PAYER_KEYPAIR="${FEE_PAYER_KEYPAIR:-$CLIENT_KEYPAIR}"
TEMP_MINT_KEYPAIR=""

cleanup() {
  if [[ -n "$TEMP_MINT_KEYPAIR" && -f "$TEMP_MINT_KEYPAIR" ]]; then
    rm -f -- "$TEMP_MINT_KEYPAIR"
  fi
}
trap cleanup EXIT INT TERM

fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }

for command in solana solana-keygen spl-token awk grep sed; do
  command -v "$command" >/dev/null 2>&1 || fail "Falta el comando requerido: $command"
done
for keypair in "$CLIENT_KEYPAIR" "$FREELANCER_KEYPAIR" "$MEDIATOR_KEYPAIR" "$FEE_PAYER_KEYPAIR"; do
  [[ -r "$keypair" ]] || fail "No se puede leer el keypair externo: $keypair"
done
[[ -f "$ENV_FILE" ]] || fail "No existe $ENV_FILE"
[[ -f "$README_FILE" ]] || fail "No existe $README_FILE"

CLIENT_ADDRESS="$(NO_DNA=1 solana address -k "$CLIENT_KEYPAIR")"
FREELANCER_ADDRESS="$(NO_DNA=1 solana address -k "$FREELANCER_KEYPAIR")"
MEDIATOR_ADDRESS="$(NO_DNA=1 solana address -k "$MEDIATOR_KEYPAIR")"
FEE_PAYER_ADDRESS="$(NO_DNA=1 solana address -k "$FEE_PAYER_KEYPAIR")"

account_exists() {
  local response rc
  if response="$(NO_DNA=1 solana account "$1" --url devnet --output json 2>&1)"; then
    rc=0
  else
    rc=$?
  fi
  if [[ "$response" == *AccountNotFound* || "$response" == *"not found"* ]]; then
    return 1
  fi
  if [[ $rc -eq 0 ]]; then
    return 0
  fi
  printf '%s\n' "$response" >&2
  return 2
}
create_temp_mint_keypair() {
  local temp_dir
  temp_dir="$(mktemp -d "${TMPDIR:-/tmp}/4ume-test-mint.XXXXXX")"
  chmod 700 "$temp_dir"
  TEMP_MINT_KEYPAIR="$temp_dir/mint.json"
  NO_DNA=1 solana-keygen new --no-bip39-passphrase --silent \
    --outfile "$TEMP_MINT_KEYPAIR" >/dev/null 2>&1
  chmod 600 "$TEMP_MINT_KEYPAIR"
  MINT_ADDRESS="$(NO_DNA=1 solana address -k "$TEMP_MINT_KEYPAIR")"
  printf '%s\n' "$MINT_ADDRESS" > "$MINT_ADDRESS_FILE"
}

if [[ -s "$MINT_ADDRESS_FILE" ]]; then
  MINT_ADDRESS="$(tr -d '\r\n ' < "$MINT_ADDRESS_FILE")"
  [[ -n "$MINT_ADDRESS" ]] || fail "El archivo de mint está vacío: $MINT_ADDRESS_FILE"
  if account_exists "$MINT_ADDRESS"; then
    MINT_EXISTS=1
  else
    rc=$?
    [[ $rc -eq 1 ]] || fail "No se pudo consultar el mint existente. No se enviaron transacciones."
    MINT_EXISTS=0
    create_temp_mint_keypair
  fi
else
  MINT_EXISTS=0
  create_temp_mint_keypair
fi

PAYER_BALANCE="$(NO_DNA=1 solana balance "$FEE_PAYER_ADDRESS" --url devnet)"

if [[ "$MINT_EXISTS" -eq 0 ]]; then
  printf '\n4U&Me mint creation plan\n'
  printf 'Cluster: Solana devnet\nToken program: original SPL Token\nDecimals: 6\nMint address: %s\nMint authority: mediador (%s)\nFee payer: %s (%s) — balance %s\nInitial supply: 0\n' \
    "$MINT_ADDRESS" "$MEDIATOR_ADDRESS" "$FEE_PAYER_KEYPAIR" "$FEE_PAYER_ADDRESS" "$PAYER_BALANCE"
  read -r -p 'Escribe SI para crear este mint en devnet: ' CONFIRMATION
  [[ "$CONFIRMATION" == "SI" ]] || { echo 'Cancelado; no se enviaron transacciones.'; exit 0; }
  [[ -n "$TEMP_MINT_KEYPAIR" && -f "$TEMP_MINT_KEYPAIR" ]] || fail "No está disponible la clave temporal del mint."
  NO_DNA=1 spl-token create-token --verbose --url devnet --decimals 6 \
    --mint-authority "$MEDIATOR_ADDRESS" --fee-payer "$FEE_PAYER_KEYPAIR" \
    "$TEMP_MINT_KEYPAIR"
fi

MINT_DETAILS="$(NO_DNA=1 spl-token display "$MINT_ADDRESS" --verbose --url devnet)"
printf '\n%s\n' "$MINT_DETAILS"
printf '%s\n' "$MINT_DETAILS" | grep -Eiq 'Decimals:[[:space:]]*6([[:space:]]|$)' \
  || fail "El mint no confirma 6 decimales."
printf '%s\n' "$MINT_DETAILS" | grep -Fq "$MEDIATOR_ADDRESS" \
  || fail "La autoridad de emisión no coincide con la wallet del mediador."

derive_ata() {
  local output
  output="$(NO_DNA=1 spl-token address --verbose --url devnet --token "$MINT_ADDRESS" --owner "$1")"
  printf '%s\n' "$output" | awk -F': ' '$1 == "Associated token address" { print $2 }'
}

CLIENT_ATA="$(derive_ata "$CLIENT_ADDRESS")"
FREELANCER_ATA="$(derive_ata "$FREELANCER_ADDRESS")"
MEDIATOR_ATA="$(derive_ata "$MEDIATOR_ADDRESS")"
[[ -n "$CLIENT_ATA" && -n "$FREELANCER_ATA" && -n "$MEDIATOR_ATA" ]] || fail "No se pudieron derivar las tres ATA."
printf '\n4U&Me ATA and mint plan\n'
printf 'Cluster: Solana devnet\nMint: %s (6 decimals)\nMint authority: mediador (%s)\nFee payer: %s (%s) — balance %s\n' \
  "$MINT_ADDRESS" "$MEDIATOR_ADDRESS" "$FEE_PAYER_KEYPAIR" "$FEE_PAYER_ADDRESS" "$PAYER_BALANCE"
printf 'Cliente: wallet %s; ATA %s; target 1000 tokens\n' "$CLIENT_ADDRESS" "$CLIENT_ATA"
printf 'Freelancer: wallet %s; ATA %s; target 0 tokens\n' "$FREELANCER_ADDRESS" "$FREELANCER_ATA"
printf 'Mediador: wallet %s; ATA %s; target 0 tokens\n' "$MEDIATOR_ADDRESS" "$MEDIATOR_ATA"
read -r -p 'Escribe SI para crear las ATA que falten y emitir los tokens: ' CONFIRMATION
[[ "$CONFIRMATION" == "SI" ]] || { echo 'Cancelado; no se crearon ATA ni se emitieron tokens.'; exit 0; }
ensure_ata() {
  local role="$1" owner="$2" ata="$3"
  if account_exists "$ata"; then
    echo "ATA $role ya existe: $ata"
    NO_DNA=1 spl-token display "$ata" --verbose --url devnet >/dev/null
  else
    rc=$?
    [[ $rc -eq 1 ]] || fail "No se pudo consultar el ATA de $role."
    NO_DNA=1 spl-token create-account "$MINT_ADDRESS" --verbose --url devnet \
      --owner "$owner" --fee-payer "$FEE_PAYER_KEYPAIR"
  fi
}

ensure_ata cliente "$CLIENT_ADDRESS" "$CLIENT_ATA"
ensure_ata freelancer "$FREELANCER_ADDRESS" "$FREELANCER_ATA"
ensure_ata mediador "$MEDIATOR_ADDRESS" "$MEDIATOR_ATA"

balance_for() {
  NO_DNA=1 spl-token balance "$MINT_ADDRESS" --verbose --owner "$1" --url devnet \
    | awk -F': ' '$1 == "ui amount" { print $2; exit }'
}

CLIENT_BALANCE="$(balance_for "$CLIENT_ADDRESS")"
FREELANCER_BALANCE="$(balance_for "$FREELANCER_ADDRESS")"
MEDIATOR_BALANCE="$(balance_for "$MEDIATOR_ADDRESS")"

if awk -v value="$CLIENT_BALANCE" 'BEGIN { exit !((value + 0) == 0) }'; then
  NO_DNA=1 spl-token mint "$MINT_ADDRESS" 1000 "$CLIENT_ATA" --verbose --url devnet \
    --mint-authority "$MEDIATOR_KEYPAIR" --fee-payer "$FEE_PAYER_KEYPAIR"
  CLIENT_BALANCE="$(balance_for "$CLIENT_ADDRESS")"
elif ! awk -v value="$CLIENT_BALANCE" 'BEGIN { exit !((value + 0) == 1000) }'; then
  fail "El saldo del cliente es $CLIENT_BALANCE; se esperaba 0 o 1000. No se emitirán tokens adicionales."
fi

awk -v value="$FREELANCER_BALANCE" 'BEGIN { exit !((value + 0) == 0) }' \
  || fail "El freelancer ya tiene $FREELANCER_BALANCE; se esperaba 0."
awk -v value="$MEDIATOR_BALANCE" 'BEGIN { exit !((value + 0) == 0) }' \
  || fail "El mediador ya tiene $MEDIATOR_BALANCE; se esperaba 0."

# Persist only the public mint address in project files.
if grep -q '^NEXT_PUBLIC_MINT_ADDRESS=' "$ENV_FILE"; then
  sed -i "s|^NEXT_PUBLIC_MINT_ADDRESS=.*|NEXT_PUBLIC_MINT_ADDRESS=$MINT_ADDRESS|" "$ENV_FILE"
else
  printf '\nNEXT_PUBLIC_MINT_ADDRESS=%s\n' "$MINT_ADDRESS" >> "$ENV_FILE"
fi
if grep -q '^Dirección mint del token de prueba:' "$README_FILE"; then
  sed -i "s|^Dirección mint del token de prueba:.*|Dirección mint del token de prueba: $MINT_ADDRESS|" "$README_FILE"
else
  printf '\n## Token de prueba\n\nRed: Solana devnet.\n\nToken: SPL clásico, 6 decimales.\n\nAutoridad de emisión: wallet del mediador.\n\nDirección mint del token de prueba: %s\n' \
    "$MINT_ADDRESS" >> "$README_FILE"
fi

MINT_DETAILS="$(NO_DNA=1 spl-token display "$MINT_ADDRESS" --verbose --url devnet)"
MINT_DETAILS="$(NO_DNA=1 spl-token display "$MINT_ADDRESS" --verbose --url devnet)"
printf '\nVerificación final\n'
printf '%s\n' "$MINT_DETAILS" | grep -Ei 'Decimals:|Mint authority:|Supply:' || true
printf 'Cliente: %s tokens\nFreelancer: %s tokens\nMediador: %s tokens\n' \
  "$CLIENT_BALANCE" "$FREELANCER_BALANCE" "$MEDIATOR_BALANCE"
printf 'Mint público: %s\n' "$MINT_ADDRESS"

