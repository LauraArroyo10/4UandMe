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
      100_000_000,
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
    const [agreement] = PublicKey.findProgramAddressSync(
      [
        Buffer.from("agreement"),
        freelancer.publicKey.toBuffer(),
        agreementId.toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    );
    const [vaultAuthority] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault-authority"), agreement.toBuffer()],
      program.programId,
    );
    return {
      agreement,
      vaultAuthority,
      custody: getAssociatedTokenAddressSync(tokenMint, vaultAuthority, true),
    };
  }

  async function createAgreement(
    agreementId: number,
    totalAmount = 100_000_000,
    advancesCount = 2,
    reviewWindowSeconds = 60,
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

  async function expectRejected(action: () => Promise<unknown>) {
    let rejected = false;
    try {
      await action();
    } catch {
      rejected = true;
    }
    expect(rejected).to.equal(true);
  }

  it("crea el acuerdo demo con 2 avances de 25 USDC y custodia vacía", async () => {
    const id = newAgreementId();
    await createAgreement(id);
    const derived = await deriveAccounts(new anchor.BN(id));
    const agreement = await program.account.agreement.fetch(derived.agreement);
    const custody = await getAccount(provider.connection, derived.custody);

    expect(agreement.client.equals(client.publicKey)).to.equal(true);
    expect(agreement.freelancer.equals(freelancer.publicKey)).to.equal(true);
    expect(agreement.mediator.equals(mediator)).to.equal(true);
    expect(agreement.mint.equals(mint)).to.equal(true);
    expect(agreement.totalAmount.toString()).to.equal("100000000");
    expect(agreement.amountPerAdvance.toString()).to.equal("25000000");
    expect(agreement.advanceCount).to.equal(2);
    expect(agreement.reviewWindowSeconds.toString()).to.equal("60");
    expect(agreement.state).to.deep.equal({ creado: {} });
    expect(agreement.advances).to.have.length(2);
    expect(agreement.advances.every((advance) => "pendiente" in advance.state)).to.equal(true);
    expect(custody.amount.toString()).to.equal("0");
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
});
