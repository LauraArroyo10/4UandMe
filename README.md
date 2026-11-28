# 4U&Me

Proyecto de hackathon para Solana devnet, con un programa on-chain en Rust y Anchor y un frontend en Next.js.

## Estructura

- `programa/`: programa Anchor (pendiente de implementación).
- `web/`: aplicación Next.js (pendiente de implementación).
- `.env.example`: plantilla de variables de entorno sin credenciales.

## Entorno

La configuración local usa Solana devnet. Anchor está fijado en la versión `1.2.2` mediante AVM. Consulta `.env.example` para las variables requeridas cuando se implemente la aplicación; guarda las claves privadas fuera del repositorio.

## Estado

Preparación inicial y token de prueba completados. El programa Anchor y el frontend Next.js siguen pendientes de implementación.

## Token de prueba

Mint SPL simulado en devnet, con 6 decimales; la autoridad de emisión es la wallet del mediador.

Dirección mint del token de prueba: 58er3Hab2HdNsNrrAFYhARZuK9yEVYzYx5piUaxK4FZY

Para crear o verificar el token: `bash programa/scripts/create_test_usdc.sh`.



