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

La app detecta wallets instaladas con Wallet Standard, inicia sesión con la misma cuenta Solana mediante Supabase Web3 y permite completar un perfil cliente/freelancer. La firma de inicio de sesión no crea una transacción ni mueve fondos.

Después de completar el perfil, **Opciones** abre la navegación por rol. Cliente puede entrar al historial en `/contratos`; freelancer puede entrar al historial y a `/contrato/nuevo`. Estas rutas requieren sesión y perfil propio, consultados con las políticas RLS de Supabase. En este bloque muestran estados vacíos de forma intencional: la persistencia/lista real del historial y el formulario de creación se implementan en el siguiente bloque.

### Supabase

1. Crea un proyecto Supabase y habilita **Authentication → Sign In / Providers → Web3 Wallet → Solana**.
2. En **Authentication → URL Configuration**, configura **Site URL** con el dominio de producción. En **Redirect URLs**, agrega el dominio exacto usado por la app, por ejemplo `https://TU-DOMINIO.vercel.app/**`. Para probar previews de Vercel, permite también el patrón correspondiente a tu cuenta, por ejemplo `https://*-TU-SLUG.vercel.app/**`; limita estos patrones al slug de tu cuenta.
3. Copia `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` a `web/.env.local` para desarrollo y a las variables de entorno de Vercel para Preview/Production. No uses `service_role` en el frontend.
4. Ejecuta `supabase/migrations/202611280001_profiles.sql` en **SQL Editor**. Es idempotente para una tabla `profiles` existente con este esquema: crea o reutiliza la tabla, habilita RLS, establece grants y crea políticas para leer/insertar el propio perfil.

La política de inserción valida que la wallet del perfil pertenezca a la sesión Web3 autenticada. Supabase identifica esa wallet mediante `auth.identities.provider_id` con el formato `web3:solana:<dirección>`; no depende de `identity_data.address` o `identity_data.chain`, que pueden venir nulos. Nombre y correo quedan en Supabase; no se escriben en Solana.

Las variables públicas del frontend son:

```env
NEXT_PUBLIC_SOLANA_RPC_URL=https://api.devnet.solana.com
NEXT_PUBLIC_PROGRAM_ID=
NEXT_PUBLIC_MINT_ADDRESS=
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
```

Para regenerar el cliente Codama, primero compila el programa para crear `programa/target/idl/four_u_me.json` y ejecuta:

```bash
cd web
npm run codegen
```

## Programa y token

Mint público del token de prueba (devnet, 6 decimales):

`58er3Hab2HdNsNrrAFYhARZuK9yEVYzYx5piUaxK4FZY`

El IDL declara el programa `A46C1XwWCWWFskrgU2SF9axafDGeS9nZfszAWfwJ2bRR`. La creación en el frontend solo debe habilitarse cuando `NEXT_PUBLIC_PROGRAM_ID` y el IDL correspondan al programa desplegado en Devnet.

Consulta [programa/README.md](programa/README.md) para versiones de Anchor, Solana CLI y Rust y los comandos de pruebas locales. No guardes wallets ni claves privadas dentro del repositorio.
