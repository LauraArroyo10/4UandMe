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

Después de completar el perfil, **Opciones** abre la navegación por rol. Cliente puede entrar al historial en `/contratos`; freelancer puede entrar al historial y a `/contrato/nuevo`. Ambas rutas y el detalle `/contrato/[id]` consultan datos protegidos por RLS. La Fase 1 ofrece borradores, invitación privada de un solo uso, vínculo de wallet del cliente, confirmación del freelancer y vista previa con SHA-256.

### Supabase

1. Crea un proyecto Supabase y habilita **Authentication → Sign In / Providers → Web3 Wallet → Solana**.
2. En **Authentication → URL Configuration**, configura **Site URL** con el dominio de producción. En **Redirect URLs**, agrega el dominio exacto usado por la app, por ejemplo `https://TU-DOMINIO.vercel.app/**`. Para probar previews de Vercel, permite también el patrón correspondiente a tu cuenta, por ejemplo `https://*-TU-SLUG.vercel.app/**`; limita estos patrones al slug de tu cuenta.
3. Copia `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` a `web/.env.local` para desarrollo y a las variables de entorno de Vercel para Preview/Production. No uses `service_role` en el frontend.
4. Ejecuta en **SQL Editor**, en este orden, `supabase/migrations/202611280001_profiles.sql` y `supabase/migrations/202611280002_contracts.sql`. La segunda crea configuración privada, contratos, invitaciones y funciones RPC; habilita RLS para que solo las partes vean cada contrato y solo el freelancer pueda editar borradores sin reclamar.

La política de inserción valida que la wallet del perfil pertenezca a la sesión Web3 autenticada. Supabase identifica esa wallet mediante `auth.identities.provider_id` con el formato `web3:solana:<dirección>`; no depende de `identity_data.address` o `identity_data.chain`, que pueden venir nulos. Nombre y correo quedan en Supabase; no se escriben en Solana.

La migración de contratos asigna el mediador y el mint desde una fila de configuración privada; la aplicación no acepta que el freelancer elija el mediador. El SQL inicial usa las direcciones públicas de la demo. Para cambiarlas, edita `public.contract_config` desde SQL Editor como administradora del proyecto; esa tabla no es accesible desde la API pública. Las invitaciones se generan dentro de Supabase con 256 bits aleatorios, solo se conserva su SHA-256 y el enlace lleva el secreto en el fragmento `#` para que no se envíe al servidor web. Caducan en 24 horas, 3 días o 7 días; un enlace nuevo revoca el anterior.

El programa `A46C1XwWCWWFskrgU2SF9axafDGeS9nZfszAWfwJ2bRR` está desplegado y ejecutable en Devnet. La verificación RPC del 28 de noviembre de 2026 confirmó que el binario desplegado coincide con `programa/target/deploy/four_u_me.so` (SHA-256 `2e636312288a480d493d807635a13c8ed4b9417fd6abd2cf91d595880ebe76c8`). El cliente Codama incluye `contract_hash` y `depositar_tramo`. El endpoint `/api/devnet-program-status` compara el binario en cadena con `DEVNET_PROGRAM_SHA256`; configura esta variable con ese hash en el servidor de desarrollo y en Vercel para habilitar la verificación. Es server-only, no lleva prefijo `NEXT_PUBLIC_` y no es una clave de servicio.

Las variables públicas del frontend son:

```env
NEXT_PUBLIC_SOLANA_RPC_URL=https://api.devnet.solana.com
NEXT_PUBLIC_PROGRAM_ID=
NEXT_PUBLIC_MINT_ADDRESS=
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
DEVNET_PROGRAM_SHA256=2e636312288a480d493d807635a13c8ed4b9417fd6abd2cf91d595880ebe76c8
```

Para regenerar el cliente Codama, primero compila el programa para crear `programa/target/idl/four_u_me.json` y ejecuta:

```bash
cd web
npm run codegen
```

## Programa y token

Mint público del token de prueba (devnet, 6 decimales):

`58er3Hab2HdNsNrrAFYhARZuK9yEVYzYx5piUaxK4FZY`

El IDL declara el programa `A46C1XwWCWWFskrgU2SF9axafDGeS9nZfszAWfwJ2bRR`. Habilita operaciones de dinero solo después de verificar que el hash del binario desplegado corresponde al artefacto aprobado y que el cliente Codama contiene la misma versión del IDL.

La migración `202611280003_project_messages.sql` agrega mensajes de contrato en tiempo real y RLS para que solo cliente y freelancer puedan leer o escribir en su espacio. Ejecútala después de las migraciones de perfiles y contratos.

Consulta [programa/README.md](programa/README.md) para versiones de Anchor, Solana CLI y Rust y los comandos de pruebas locales. No guardes wallets ni claves privadas dentro del repositorio.
