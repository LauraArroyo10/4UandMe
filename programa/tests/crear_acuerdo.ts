import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createMint,
  getAccount,
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountInstruction,
  mintTo,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { expect } from "chai";
import { createHash } from "node:crypto";
import { FourUMe } from "../target/types/four_u_me";

describe("4U&Me", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.FourUMe as Program<FourUMe>;

  const freelancer = (provider.wallet as anchor.Wallet).payer;
  const client = Keypair.generate();
  const mediator = Keypair.generate().publicKey;
  const otherWallet = Keypair.generate();
  let mint: PublicKey;
  let clientTokenAccount: PublicKey;
  let otherTokenAccount: PublicKey;
  let alternateMint: PublicKey;
  let alternateClientTokenAccount: PublicKey;

  before(async () => {

    mint = await createMint(
      provider.connection,
      freelancer,
      provider.wallet.publicKey,
      null,
      6,
    );
    clientTokenAccount = await createTestTokenAccount(mint, client.publicKey);

    await mintTo(
      provider.connection,
      freelancer,
      mint,
      clientTokenAccount,
      freelancer,
      1_000_000_000,
    );

    otherTokenAccount = await createTestTokenAccount(mint, otherWallet.publicKey);


    alternateMint = await createMint(
      provider.connection,
      freelancer,
      provider.wallet.publicKey,
      null,
      6,
    );
    alternateClientTokenAccount = await createTestTokenAccount(alternateMint, client.publicKey);

  });


  async function createTestTokenAccount(tokenMint: PublicKey, owner: PublicKey, allowOwnerOffCurve = false) {
    const address = getAssociatedTokenAddressSync(tokenMint, owner, allowOwnerOffCurve);
    const instruction = createAssociatedTokenAccountInstruction(
      freelancer.publicKey,
      address,
      owner,
      tokenMint,
    );
    await provider.sendAndConfirm(new Transaction().add(instruction), []);
    return address;
  }
  function newAgreementId() {
    return Math.floor(Math.random() * 2 ** 30) + 1;
  }

  async function deriveAccounts(agreementId: anchor.BN, tokenMint = mint) {
    const [agreement, bump] = PublicKey.findProgramAddressSync(
      [
        Buffer.from("agreement"),
        freelancer.publicKey.toBuffer(),
        agreementId.toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    );
    const [vaultAuthority, vaultAuthorityBump] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault-authority"), agreement.toBuffer()],
      program.programId,
    );
    return {
      agreement,
      bump,
      vaultAuthority,
      vaultAuthorityBump,
      custody: getAssociatedTokenAddressSync(tokenMint, vaultAuthority, true),
    };
  }

  function encodeLegacyAgreement(
    agreementId: number,
    contractHashIndependentCreatedAt: number,
    bump: number,
    vaultAuthorityBump: number,
  ) {
    const u64 = (value: number) => {
      const buffer = Buffer.alloc(8);
      buffer.writeBigUInt64LE(BigInt(value));
      return buffer;
    };
    const i64 = (value: number) => {
      const buffer = Buffer.alloc(8);
      buffer.writeBigInt64LE(BigInt(value));
      return buffer;
    };
    const u8 = (value: number) => Buffer.from([value]);
    const advance = Buffer.concat([
      u8(0), Buffer.alloc(32), i64(0), Buffer.alloc(32), i64(0), u8(0), u8(0), u8(0),
    ]);
    const serialized = Buffer.concat([
      createHash("sha256").update("account:Agreement").digest().subarray(0, 8),
      u64(agreementId), client.publicKey.toBuffer(), freelancer.publicKey.toBuffer(),
      mediator.toBuffer(), mint.toBuffer(), u64(100_000_000), u64(0), u64(0),
      u64(25_000_000), u8(2), i64(60), u8(0), i64(contractHashIndependentCreatedAt),
      u8(bump), u8(vaultAuthorityBump), u32(2), advance, advance,
    ]);
    const allocated = Buffer.alloc(8_600);
    serialized.copy(allocated);
    return allocated;
  }

  function u32(value: number) {
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32LE(value);
    return buffer;
  }

  async function installLegacyAgreement(agreementId: number) {
    const id = new anchor.BN(agreementId);
    const derived = await deriveAccounts(id);
    const lamports = await provider.connection.getMinimumBalanceForRentExemption(8_600);
    const response = await fetch(provider.connection.rpcEndpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "install-legacy-agreement",
        method: "surfnet_setAccount",
        params: [derived.agreement.toBase58(), {
          lamports,
          data: encodeLegacyAgreement(
            agreementId,
            1_700_000_000,
            derived.bump,
            derived.vaultAuthorityBump,
          ).toString("hex"),
          owner: program.programId.toBase58(),
          executable: false,
        }],
      }),
    });
    const result = await response.json() as { error?: { message: string } };
    if (result.error) throw new Error(result.error.message);
    return derived;
  }

  async function migrateAgreement(agreementId: number, contractHash: Buffer, signer = freelancer) {
    const derived = await deriveAccounts(new anchor.BN(agreementId));
    const signers = signer.publicKey.equals(freelancer.publicKey) ? [] : [signer];
    return program.methods
      .migrarAcuerdo(Array.from(contractHash))
      .accountsStrict({
        freelancer: signer.publicKey,
        agreement: derived.agreement,
        systemProgram: SystemProgram.programId,
      })
      .signers(signers)
      .rpc();
  }

  async function createAgreement(
    agreementId: number,
    totalAmount = 100_000_000,
    advancesCount = 2,
    reviewWindowSeconds = 60,
    contractHash = Buffer.alloc(32, 0),
  ) {
    const id = new anchor.BN(agreementId);
    const derived = await deriveAccounts(id);
    return program.methods
      .crearAcuerdo(
        client.publicKey,
        mediator,
        id,
        new anchor.BN(totalAmount),
        advancesCount,
        new anchor.BN(reviewWindowSeconds),
        Array.from(contractHash),
      )
      .accountsStrict({
        freelancer: freelancer.publicKey,
        mint,
        agreement: derived.agreement,
        vaultAuthority: derived.vaultAuthority,
        custody: derived.custody,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
  }

  async function acceptAgreement(agreementId: number, signer = client) {
    const derived = await deriveAccounts(new anchor.BN(agreementId));
    return program.methods
      .aceptarAcuerdo()
      .accountsStrict({
        client: signer.publicKey,
        agreement: derived.agreement,
      })
      .signers([signer])
      .rpc();
  }

  async function depositTranche(
    agreementId: number,
    signer = client,
    tokenMint = mint,
    sourceTokenAccount = getAssociatedTokenAddressSync(tokenMint, signer.publicKey),
  ) {
    const derived = await deriveAccounts(new anchor.BN(agreementId), tokenMint);
    return program.methods
      .depositarTramo()
      .accountsStrict({
        client: signer.publicKey,
        agreement: derived.agreement,
        mint: tokenMint,
        clientTokenAccount: sourceTokenAccount,
        vaultAuthority: derived.vaultAuthority,
        custody: derived.custody,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([signer])
      .rpc();
  }

  async function deliverAdvance(
    agreementId: number,
    index: number,
    hash: Buffer,
    signer = freelancer,
  ) {
    const derived = await deriveAccounts(new anchor.BN(agreementId));
    const signers = signer.publicKey.equals(freelancer.publicKey) ? [] : [signer];
    return program.methods
      .entregarAvance(index, Array.from(hash))
      .accountsStrict({
        freelancer: signer.publicKey,
        agreement: derived.agreement,
      })
      .signers(signers)
      .rpc();
  }

  async function approveAdvance(agreementId: number, index: number, signer = client) {
    const derived = await deriveAccounts(new anchor.BN(agreementId));
    return program.methods
      .aprobarAvance(index)
      .accountsStrict({
        client: signer.publicKey,
        agreement: derived.agreement,
      })
      .signers([signer])
      .rpc();
  }

  async function markNotApplicable(agreementId: number, index: number, signer = client) {
    const derived = await deriveAccounts(new anchor.BN(agreementId));
    return program.methods
      .marcarNoCorresponde(index)
      .accountsStrict({
        client: signer.publicKey,
        agreement: derived.agreement,
      })
      .signers([signer])
      .rpc();
  }

  async function surfpoolTimeTravel(absoluteTimestamp: number) {
    const response = await fetch(provider.connection.rpcEndpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "time-travel-test",
        method: "surfnet_timeTravel",
        params: [{ absoluteTimestamp }],
      }),
    });
    const result = (await response.json()) as { error?: { message: string } };
    if (result.error) throw new Error(result.error.message);
  }
  async function expectRejected(action: () => Promise<unknown>) {
    let rejected = false;
    try {
      await action();
    } catch {
      rejected = true;
    }
    expect(rejected).to.equal(true);
  }

  it("crea el acuerdo demo con contract_hash y los campos contables futuros inicializados", async () => {
    const id = newAgreementId();
    const contractHash = Buffer.alloc(32, 42);
    await createAgreement(id, 100_000_000, 2, 60, contractHash);
    const derived = await deriveAccounts(new anchor.BN(id));
    const agreement = await program.account.agreement.fetch(derived.agreement);
    const custody = await getAccount(provider.connection, derived.custody);

    expect(agreement.client.equals(client.publicKey)).to.equal(true);
    expect(agreement.freelancer.equals(freelancer.publicKey)).to.equal(true);
    expect(agreement.mediator.equals(mediator)).to.equal(true);
    expect(agreement.mint.equals(mint)).to.equal(true);
    expect(Array.from(agreement.contractHash)).to.deep.equal(Array.from(contractHash));
    expect(agreement.totalAmount.toString()).to.equal("100000000");
    expect(agreement.amountPerAdvance.toString()).to.equal("25000000");
    expect(agreement.advanceCount).to.equal(2);
    expect(agreement.reviewWindowSeconds.toString()).to.equal("60");
    expect(agreement.withdrawnAmount.toString()).to.equal("0");
    expect(agreement.disputedAmount.toString()).to.equal("0");
    expect(agreement.disputeClientAmount.toString()).to.equal("0");
    expect(agreement.disputeFreelancerAmount.toString()).to.equal("0");
    expect(agreement.disputeOpenedAt.toString()).to.equal("0");
    expect(agreement.disputeDeadline.toString()).to.equal("0");
    expect(agreement.disputeResolvedAt.toString()).to.equal("0");
    expect(agreement.state).to.deep.equal({ creado: {} });
    expect(agreement.advances).to.have.length(2);
    expect(agreement.advances.every((advance) => "pendiente" in advance.state)).to.equal(true);
    expect(custody.amount.toString()).to.equal("0");
  });

  it("migra una cuenta V1 preservando sus datos y topando la renta del nuevo layout", async () => {
    const id = newAgreementId();
    const hash = Buffer.alloc(32, 77);
    const derived = await installLegacyAgreement(id);
    const legacy = await provider.connection.getAccountInfo(derived.agreement);
    expect(legacy?.data.length).to.equal(8_600);

    await migrateAgreement(id, hash);

    const migrated = await program.account.agreement.fetch(derived.agreement);
    const accountInfo = await provider.connection.getAccountInfo(derived.agreement);
    expect(accountInfo?.data.length).to.equal(8_688);
    expect(accountInfo?.lamports).to.be.at.least(await provider.connection.getMinimumBalanceForRentExemption(8_688));
    expect(migrated.agreementId.toString()).to.equal(String(id));
    expect(migrated.client.equals(client.publicKey)).to.equal(true);
    expect(migrated.freelancer.equals(freelancer.publicKey)).to.equal(true);
    expect(migrated.mediator.equals(mediator)).to.equal(true);
    expect(migrated.totalAmount.toString()).to.equal("100000000");
    expect(migrated.state).to.deep.equal({ creado: {} });
    expect(migrated.advances).to.have.length(2);
    expect(migrated.contractHash).to.deep.equal(Array.from(hash));
    expect(migrated.withdrawnAmount.toString()).to.equal("0");
    expect(migrated.disputedAmount.toString()).to.equal("0");
    expect(migrated.disputeOpenedAt.toString()).to.equal("0");
  });

  it("rechaza migración con una wallet distinta al freelancer guardado", async () => {
    const id = newAgreementId();
    await installLegacyAgreement(id);
    await expectRejected(() => migrateAgreement(id, Buffer.alloc(32, 1), otherWallet));
  });

  it("rechaza migrar dos veces una cuenta V1", async () => {
    const id = newAgreementId();
    await installLegacyAgreement(id);
    await migrateAgreement(id, Buffer.alloc(32, 2));
    await expectRejected(() => migrateAgreement(id, Buffer.alloc(32, 3)));
  });

  it("rechaza menos de dos avances y una cantidad impar", async () => {
    for (const [amount, count] of [
      [100_000_000, 1],
      [100_000_000, 3],
    ] as const) {
      await expectRejected(() => createAgreement(newAgreementId(), amount, count));
    }
  });

  it("rechaza un monto que no se puede repartir exactamente entre los avances", async () => {
    await expectRejected(() => createAgreement(newAgreementId(), 100_000_002, 2));
  });

  it("aceptar_acuerdo requiere al cliente y solo cambia Creado a Aceptado", async () => {
    const id = newAgreementId();
    await createAgreement(id);
    const derived = await deriveAccounts(new anchor.BN(id));

    await expectRejected(() => acceptAgreement(id, otherWallet));
    let agreement = await program.account.agreement.fetch(derived.agreement);
    expect(agreement.state).to.deep.equal({ creado: {} });

    await acceptAgreement(id);
    agreement = await program.account.agreement.fetch(derived.agreement);
    expect(agreement.state).to.deep.equal({ aceptado: {} });

    await expectRejected(() => acceptAgreement(id));
    agreement = await program.account.agreement.fetch(derived.agreement);
    expect(agreement.state).to.deep.equal({ aceptado: {} });
  });

  it("depositar_tramo requiere aceptación, transfiere el 50% y no permite un segundo depósito", async () => {
    const id = newAgreementId();
    await createAgreement(id);
    const derived = await deriveAccounts(new anchor.BN(id));

    await expectRejected(() => depositTranche(id));
    expect((await getAccount(provider.connection, derived.custody)).amount.toString()).to.equal("0");

    await acceptAgreement(id);
    await depositTranche(id);

    let agreement = await program.account.agreement.fetch(derived.agreement);
    let custody = await getAccount(provider.connection, derived.custody);
    expect(agreement.state).to.deep.equal({ fondeado: {} });
    expect(agreement.fundedAmount.toString()).to.equal("50000000");
    expect(custody.amount.toString()).to.equal("50000000");

    await expectRejected(() => depositTranche(id));
    agreement = await program.account.agreement.fetch(derived.agreement);
    custody = await getAccount(provider.connection, derived.custody);
    expect(agreement.fundedAmount.toString()).to.equal("50000000");
    expect(custody.amount.toString()).to.equal("50000000");
  });

  it("depositar_tramo rechaza la firma de otra wallet", async () => {
    const id = newAgreementId();
    await createAgreement(id);
    await acceptAgreement(id);
    const derived = await deriveAccounts(new anchor.BN(id));

    await expectRejected(() =>
      depositTranche(id, otherWallet, mint, otherTokenAccount),
    );
    const agreement = await program.account.agreement.fetch(derived.agreement);
    const custody = await getAccount(provider.connection, derived.custody);
    expect(agreement.state).to.deep.equal({ aceptado: {} });
    expect(custody.amount.toString()).to.equal("0");
  });

  it("depositar_tramo solo acepta el mint guardado en el acuerdo", async () => {
    const id = newAgreementId();
    await createAgreement(id);
    await acceptAgreement(id);
    const derived = await deriveAccounts(new anchor.BN(id), alternateMint);

    await createTestTokenAccount(alternateMint, derived.vaultAuthority, true);

    await expectRejected(() =>
      depositTranche(id, client, alternateMint, alternateClientTokenAccount),
    );

    const agreement = await program.account.agreement.fetch(derived.agreement);
    expect(agreement.state).to.deep.equal({ aceptado: {} });
    const correctCustody = await getAccount(
      provider.connection,
      (await deriveAccounts(new anchor.BN(id))).custody,
    );
    expect(correctCustody.amount.toString()).to.equal("0");
  });

  it("entregar_avance requiere al freelancer, un avance Pendiente y un tramo Fondeado", async () => {
    const id = newAgreementId();
    const hash = Buffer.alloc(32, 7);
    await createAgreement(id);
    const derived = await deriveAccounts(new anchor.BN(id));

    await expectRejected(() => deliverAdvance(id, 0, hash));
    let agreement = await program.account.agreement.fetch(derived.agreement);
    expect(agreement.advances[0].state).to.deep.equal({ pendiente: {} });

    await acceptAgreement(id);
    await depositTranche(id);
    await expectRejected(() => deliverAdvance(id, 0, hash, otherWallet));
    agreement = await program.account.agreement.fetch(derived.agreement);
    expect(agreement.advances[0].state).to.deep.equal({ pendiente: {} });

    await deliverAdvance(id, 0, hash);
    agreement = await program.account.agreement.fetch(derived.agreement);
    expect(agreement.advances[0].state).to.deep.equal({ entregado: {} });
    expect(Array.from(agreement.advances[0].deliveryHash)).to.deep.equal(Array.from(hash));
    expect(Number(agreement.advances[0].deliveredAt.toString())).to.be.greaterThan(0);
    expect(agreement.state).to.deep.equal({ fondeado: {} });

    await expectRejected(() => deliverAdvance(id, 0, hash));
  });

  it("aprobar_avance requiere al cliente, respeta el plazo y asigna el importe una sola vez", async () => {
    const id = newAgreementId();
    const hash = Buffer.alloc(32, 8);
    await createAgreement(id);
    await acceptAgreement(id);
    await depositTranche(id);

    await expectRejected(() => approveAdvance(id, 0));
    await deliverAdvance(id, 0, hash);
    await expectRejected(() => approveAdvance(id, 0, otherWallet));

    let derived = await deriveAccounts(new anchor.BN(id));
    let agreement = await program.account.agreement.fetch(derived.agreement);
    expect(agreement.claimableAmount.toString()).to.equal("0");

    await approveAdvance(id, 0);
    agreement = await program.account.agreement.fetch(derived.agreement);
    expect(agreement.advances[0].state).to.deep.equal({ aprobado: {} });
    expect(agreement.advances[0].withdrawn).to.equal(false);
    expect(agreement.claimableAmount.toString()).to.equal("25000000");

    await expectRejected(() => approveAdvance(id, 0));
    derived = await deriveAccounts(new anchor.BN(id));
    agreement = await program.account.agreement.fetch(derived.agreement);
    expect(agreement.claimableAmount.toString()).to.equal("25000000");
  });

  it("aprobar_avance rechaza una entrega fuera del plazo de revisión", async () => {
    const id = newAgreementId();
    await createAgreement(id, 100_000_000, 2, 60);
    await acceptAgreement(id);
    await depositTranche(id);
    await deliverAdvance(id, 0, Buffer.alloc(32, 9));

    const derived = await deriveAccounts(new anchor.BN(id));
    const agreement = await program.account.agreement.fetch(derived.agreement);
    const deliveredAt = Number(agreement.advances[0].deliveredAt.toString());
    await surfpoolTimeTravel(deliveredAt * 1_000 + 61_000);

    await expectRejected(() => approveAdvance(id, 0));
    const after = await program.account.agreement.fetch(derived.agreement);
    expect(after.advances[0].state).to.deep.equal({ entregado: {} });
    expect(after.claimableAmount.toString()).to.equal("0");
  });

  it("marcar_no_corresponde detiene el plazo, permite una sola marca y conserva ambas entregas", async () => {
    const id = newAgreementId();
    const firstHash = Buffer.alloc(32, 10);
    const secondHash = Buffer.alloc(32, 11);
    await createAgreement(id);
    await acceptAgreement(id);
    await depositTranche(id);

    await expectRejected(() => markNotApplicable(id, 0));
    await deliverAdvance(id, 0, firstHash);
    await expectRejected(() => markNotApplicable(id, 0, otherWallet));
    await markNotApplicable(id, 0);

    const derived = await deriveAccounts(new anchor.BN(id));
    let agreement = await program.account.agreement.fetch(derived.agreement);
    expect(agreement.advances[0].state).to.deep.equal({ pendiente: {} });
    expect(agreement.advances[0].notApplicableMarks).to.equal(1);
    expect(Array.from(agreement.advances[0].deliveryHash)).to.deep.equal(Array.from(firstHash));

    await surfpoolTimeTravel(
      Number(agreement.advances[0].deliveredAt.toString()) * 1_000 + 61_000,
    );
    agreement = await program.account.agreement.fetch(derived.agreement);
    expect(agreement.advances[0].state).to.deep.equal({ pendiente: {} });

    await deliverAdvance(id, 0, secondHash);
    agreement = await program.account.agreement.fetch(derived.agreement);
    expect(agreement.advances[0].state).to.deep.equal({ entregado: {} });
    expect(Array.from(agreement.advances[0].previousDeliveryHash)).to.deep.equal(Array.from(firstHash));
    expect(Array.from(agreement.advances[0].deliveryHash)).to.deep.equal(Array.from(secondHash));

    await expectRejected(() => markNotApplicable(id, 0));
    agreement = await program.account.agreement.fetch(derived.agreement);
    expect(agreement.advances[0].state).to.deep.equal({ entregado: {} });
    expect(agreement.advances[0].notApplicableMarks).to.equal(1);
  });});
