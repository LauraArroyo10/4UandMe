use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount, Transfer},
};

declare_id!("A46C1XwWCWWFskrgU2SF9axafDGeS9nZfszAWfwJ2bRR");

const MAX_ADVANCES: usize = 128;
const USDC_DECIMALS: u8 = 6;

#[program]
pub mod four_u_me {
    use super::*;

    pub fn crear_acuerdo(
        ctx: Context<CrearAcuerdo>,
        client: Pubkey,
        mediator: Pubkey,
        agreement_id: u64,
        total_amount: u64,
        advance_count: u8,
        review_window_seconds: i64,
    ) -> Result<()> {
        let freelancer = ctx.accounts.freelancer.key();

        require!(
            client != freelancer && client != mediator && mediator != freelancer,
            AgreementError::InvalidParticipants
        );
        require!(
            advance_count >= 2
                && advance_count % 2 == 0
                && (advance_count as usize) <= MAX_ADVANCES,
            AgreementError::InvalidAdvanceCount
        );
        require!(total_amount > 0, AgreementError::InvalidAmount);
        require!(
            review_window_seconds > 0,
            AgreementError::InvalidReviewWindow
        );

        let first_half = total_amount
            .checked_div(2)
            .ok_or(AgreementError::ArithmeticOverflow)?;
        require!(first_half > 0, AgreementError::InvalidAmount);
        require!(
            total_amount % 2 == 0 && first_half % (advance_count as u64) == 0,
            AgreementError::InvalidAmount
        );
        let amount_per_advance = first_half
            .checked_div(advance_count as u64)
            .ok_or(AgreementError::ArithmeticOverflow)?;
        require!(amount_per_advance > 0, AgreementError::InvalidAmount);

        let mut advances = Vec::with_capacity(advance_count as usize);
        for _ in 0..advance_count {
            advances.push(Advance {
                state: AdvanceStatus::Pendiente,
                delivery_hash: [0; 32],
                delivered_at: 0,
            });
        }

        let agreement = &mut ctx.accounts.agreement;
        agreement.agreement_id = agreement_id;
        agreement.client = client;
        agreement.freelancer = freelancer;
        agreement.mediator = mediator;
        agreement.mint = ctx.accounts.mint.key();
        agreement.total_amount = total_amount;
        agreement.funded_amount = 0;
        agreement.amount_per_advance = amount_per_advance;
        agreement.advance_count = advance_count;
        agreement.review_window_seconds = review_window_seconds;
        agreement.state = AgreementStatus::Creado;
        agreement.created_at = Clock::get()?.unix_timestamp;
        agreement.bump = ctx.bumps.agreement;
        agreement.vault_authority_bump = ctx.bumps.vault_authority;
        agreement.advances = advances;

        emit!(AgreementCreated {
            agreement: agreement.key(),
            agreement_id,
            client,
            freelancer,
            mediator,
            mint: agreement.mint,
            total_amount,
            amount_per_advance,
            advance_count,
            review_window_seconds,
            created_at: agreement.created_at,
        });
        Ok(())
    }

    pub fn aceptar_acuerdo(ctx: Context<AceptarAcuerdo>) -> Result<()> {
        let agreement = &mut ctx.accounts.agreement;
        require!(
            agreement.state == AgreementStatus::Creado,
            AgreementError::InvalidState
        );
        agreement.state = AgreementStatus::Aceptado;
        Ok(())
    }

    pub fn depositar_tramo(ctx: Context<DepositarTramo>) -> Result<()> {
        let agreement = &ctx.accounts.agreement;
        require!(
            agreement.state == AgreementStatus::Aceptado,
            AgreementError::InvalidState
        );
        require!(agreement.funded_amount == 0, AgreementError::AlreadyFunded);
        require!(agreement.total_amount % 2 == 0, AgreementError::InvalidAmount);

        let deposit_amount = agreement
            .total_amount
            .checked_div(2)
            .ok_or(AgreementError::ArithmeticOverflow)?;
        require!(deposit_amount > 0, AgreementError::InvalidAmount);

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.client_token_account.to_account_info(),
                    to: ctx.accounts.custody.to_account_info(),
                    authority: ctx.accounts.client.to_account_info(),
                },
            ),
            deposit_amount,
        )?;

        let agreement = &mut ctx.accounts.agreement;
        agreement.funded_amount = agreement
            .funded_amount
            .checked_add(deposit_amount)
            .ok_or(AgreementError::ArithmeticOverflow)?;
        agreement.state = AgreementStatus::Fondeado;
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(
    client: Pubkey,
    mediator: Pubkey,
    agreement_id: u64,
    total_amount: u64,
    advance_count: u8,
    review_window_seconds: i64
)]
pub struct CrearAcuerdo<'info> {
    #[account(mut)]
    pub freelancer: Signer<'info>,

    #[account(mint::decimals = USDC_DECIMALS)]
    pub mint: Account<'info, Mint>,

    #[account(
        init,
        payer = freelancer,
        space = 8 + Agreement::INIT_SPACE,
        seeds = [
            b"agreement",
            freelancer.key().as_ref(),
            agreement_id.to_le_bytes().as_ref()
        ],
        bump
    )]
    pub agreement: Account<'info, Agreement>,

    /// CHECK: This PDA is constrained by seeds and is used only as the custody token authority.
    #[account(
        seeds = [b"vault-authority", agreement.key().as_ref()],
        bump
    )]
    pub vault_authority: UncheckedAccount<'info>,

    #[account(
        init,
        payer = freelancer,
        associated_token::mint = mint,
        associated_token::authority = vault_authority,
        associated_token::token_program = token_program
    )]
    pub custody: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AceptarAcuerdo<'info> {
    pub client: Signer<'info>,

    #[account(mut, has_one = client)]
    pub agreement: Account<'info, Agreement>,
}

#[derive(Accounts)]
pub struct DepositarTramo<'info> {
    pub client: Signer<'info>,

    #[account(mut, has_one = client, has_one = mint)]
    pub agreement: Account<'info, Agreement>,

    #[account(mint::decimals = USDC_DECIMALS)]
    pub mint: Account<'info, Mint>,

    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = client,
        associated_token::token_program = token_program
    )]
    pub client_token_account: Account<'info, TokenAccount>,

    /// CHECK: This PDA is constrained by seeds and is only the authority of the program custody ATA.
    #[account(
        seeds = [b"vault-authority", agreement.key().as_ref()],
        bump = agreement.vault_authority_bump
    )]
    pub vault_authority: UncheckedAccount<'info>,

    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = vault_authority,
        associated_token::token_program = token_program
    )]
    pub custody: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[account]
#[derive(InitSpace)]
pub struct Agreement {
    pub agreement_id: u64,
    pub client: Pubkey,
    pub freelancer: Pubkey,
    pub mediator: Pubkey,
    pub mint: Pubkey,
    pub total_amount: u64,
    pub funded_amount: u64,
    pub amount_per_advance: u64,
    pub advance_count: u8,
    pub review_window_seconds: i64,
    pub state: AgreementStatus,
    pub created_at: i64,
    pub bump: u8,
    pub vault_authority_bump: u8,
    #[max_len(128)]
    pub advances: Vec<Advance>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct Advance {
    pub state: AdvanceStatus,
    pub delivery_hash: [u8; 32],
    pub delivered_at: i64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum AgreementStatus {
    Creado,
    Aceptado,
    Fondeado,
    Pausado,
    EnDisputa,
    Cerrado,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum AdvanceStatus {
    Pendiente,
    Entregado,
    Aprobado,
}

#[event]
pub struct AgreementCreated {
    pub agreement: Pubkey,
    pub agreement_id: u64,
    pub client: Pubkey,
    pub freelancer: Pubkey,
    pub mediator: Pubkey,
    pub mint: Pubkey,
    pub total_amount: u64,
    pub amount_per_advance: u64,
    pub advance_count: u8,
    pub review_window_seconds: i64,
    pub created_at: i64,
}

#[error_code]
pub enum AgreementError {
    #[msg("Client, freelancer, and mediator must be different wallets")]
    InvalidParticipants,
    #[msg("Advance count must be even, at least 2, and no greater than 128")]
    InvalidAdvanceCount,
    #[msg("Amount must divide exactly into a funded half and equal advances")]
    InvalidAmount,
    #[msg("Review window must be greater than zero")]
    InvalidReviewWindow,
    #[msg("Checked arithmetic operation overflowed")]
    ArithmeticOverflow,
    #[msg("The agreement is not in the state required for this instruction")]
    InvalidState,
    #[msg("The agreement tranche was already funded")]
    AlreadyFunded,
}
