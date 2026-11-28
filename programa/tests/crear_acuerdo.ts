import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { ASSOCIATED_TOKEN_PROGRAM_ID, createMint, getAccount, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { expect } from "chai";
import { FourUMe } from "../target/types/four_u_me";

describe("crear_acuerdo", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.FourUMe as Program<FourUMe>;

  const freelancer = (provider.wallet as anchor.Wallet).payer;
  const client = Keypair.generate().publicKey;
  const mediator = Keypair.generate().publicKey;
  let mint: PublicKey;

  before(async () => {
    mint = await createMint(
      provider.connection,
      freelancer,
      provider.wallet.publicKey,
      null,
      6,
    );
  });

  async function deriveAccounts(agreementId: anchor.BN) {
    const [agreement] = PublicKey.findProgramAddressSync(
      [Buffer.from("agreement"), freelancer.publicKey.toBuffer(), agreementId.toArrayLike(Buffer, "le", 8)],
      program.programId,
    );
    const [vaultAuthority] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault-authority"), agreement.toBuffer()],
      program.programId,
    );
    return {
      agreement,
      vaultAuthority,
      custody: getAssociatedTokenAddressSync(mint, vaultAuthority, true),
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
        client,
        mediator,
        id,
        new anchor.BN(totalAmount),
        advancesCount,
        new anchor.BN(reviewWindowSeconds),
      )
      .accounts({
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

  it("crea el acuerdo demo con 2 avances de 25 USDC y custodia vacía", async () => {
    const id = Math.floor(Math.random() * 2 ** 30);
    await createAgreement(id);
    const derived = await deriveAccounts(new anchor.BN(id));
    const agreement = await program.account.agreement.fetch(derived.agreement);
    const custody = await getAccount(provider.connection, derived.custody);

    expect(agreement.client.equals(client)).to.equal(true);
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
    for (const [id, amount, count] of [[101, 100_000_000, 1], [102, 100_000_000, 3]] as const) {
      try {
        await createAgreement(id, amount, count);
        expect.fail("crear_acuerdo debió rechazar los parámetros");
      } catch (error) {
        expect(String(error)).to.contain("InvalidAdvanceCount");
      }
    }
  });

  it("rechaza un monto que no se puede repartir exactamente entre los avances", async () => {
    try {
      await createAgreement(103, 100_000_002, 2);
      expect.fail("crear_acuerdo debió rechazar el monto no divisible");
    } catch (error) {
      expect(String(error)).to.contain("InvalidAmount");
    }
  });
});
