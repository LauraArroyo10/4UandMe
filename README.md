# 4U&Me

Plataforma de acuerdos entre clientes y freelancers con pagos por avances en Solana devnet.

## Estructura

- `programa/`: programa Anchor en Rust, sus pruebas y scripts reproducibles.
- `web/`: frontend Next.js y cliente TypeScript generado desde el IDL Anchor con Codama.
- `.env.example` y `web/.env.example`: plantillas sin claves privadas.

## Entorno

- Anchor: `1.2.2` (fijado con AVM en `programa/Anchor.toml`).
- Next.js: `16.4.6`; React y React DOM: `19.3.1`.
- Solana Kit y `@solana/react`: `8.6.0`.
- La wallet plugin usa Wallet Standard con la cadena `solana:devnet`.

## Frontend

Requisitos: Node.js 20.18 o superior y npm.

```bash
cd web
cp .env.example .env.local
npm ci
npm test
npm run dev
```

La pantalla inicial conecta la wallet del freelancer y prepara `crear_acuerdo` desde el IDL. Para regenerar el cliente Codama, primero compila el programa para crear `programa/target/idl/four_u_me.json` y ejecuta:

```bash
cd web
npm run codegen
```

## Programa y token

Mint público del token de prueba (devnet, 6 decimales):

`58er3Hab2HdNsNrrAFYhARZuK9yEVYzYx5piUaxK4FZY`

El IDL declara el programa `A46C1XwWCWWFskrgU2SF9axafDGeS9nZfszAWfwJ2bRR`. La consulta a devnet del 28 de noviembre de 2026 no encontró una cuenta para esa dirección; por tanto la transacción del frontend no se ha podido probar de punta a punta. No despliegues sin confirmar primero la dirección correcta.

Consulta [programa/README.md](programa/README.md) para versiones de Anchor, Solana CLI y Rust y los comandos de pruebas locales. No guardes wallets ni claves privadas dentro del repositorio.
