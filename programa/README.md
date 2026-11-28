# Programa Anchor de 4U&Me

## Versiones usadas

- Anchor CLI y anchor-lang / anchor-spl: **1.2.2**.
- Solana CLI: **3.1.10**.
- Rust (rustc) y Cargo: **1.100.0**.
- Platform-tools para el build local: **v1.58**.

El caché predeterminado de platform-tools v1.57 no tenía librustc_driver; el artefacto del programa se compiló especificando v1.58. Por eso las pruebas usan --skip-build después del build. Si cambias el programa, vuelve a compilar antes de probar.

## Pruebas desde cero (Ubuntu/WSL)

Ejecuta desde la raíz del repositorio. npm install instala las dependencias declaradas en package-lock.json; el build descarga crates de Rust si no están en caché.

    cd /home/laura/solana-app/programa
    source ~/.nvm/nvm.sh
    npm install
    NO_DNA=1 anchor build --tools-version v1.58
    NO_DNA=1 ANCHOR_PROVIDER_URL=http://127.0.0.1:8899 anchor test --skip-build --provider.cluster localnet --validator surfpool

El último comando fuerza localnet explícitamente y ejecuta Surfpool; no despliega ni envía transacciones a devnet. --skip-build reutiliza el .so y el IDL generados por el comando anterior. No ejecutes anchor test sin --provider.cluster localnet: el cluster de proveedor del Anchor.toml está configurado como devnet para el despliegue futuro.
