use anchor_lang::prelude::*;
use anchor_lang::system_program as anchor_system_program;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount, Transfer},
};

declare_id!("A46C1XwWCWWFskrgU2SF9axafDGeS9nZfszAWfwJ2bRR");

const MAX_ADVANCES: usize = 100;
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
        contract_hash: [u8; 32],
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
                previous_delivery_hash: [0; 32],
                previous_delivered_at: 0,
                delivery_count: 0,
                not_applicable_marks: 0,
                withdrawn: false,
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
        agreement.claimable_amount = 0;
        agreement.amount_per_advance = amount_per_advance;
        agreement.advance_count = advance_count;
        agreement.review_window_seconds = review_window_seconds;
        agreement.contract_hash = contract_hash;
        agreement.state = AgreementStatus::Creado;
        agreement.created_at = Clock::get()?.unix_timestamp;
        agreement.bump = ctx.bumps.agreement;
        agreement.vault_authority_bump = ctx.bumps.vault_authority;
        agreement.advances = advances;
        agreement.withdrawn_amount = 0;
        agreement.disputed_amount = 0;
        agreement.dispute_client_amount = 0;
        agreement.dispute_freelancer_amount = 0;
        agreement.dispute_opened_at = 0;
        agreement.dispute_deadline = 0;
        agreement.dispute_resolved_at = 0;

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
            contract_hash,
            created_at: agreement.created_at,
        });
        Ok(())
    }

    pub fn migrar_acuerdo(
        ctx: Context<MigrarAcuerdo>,
        contract_hash: [u8; 32],
    ) -> Result<()> {
        let agreement_info = ctx.accounts.agreement.to_account_info();
        require_keys_eq!(
            *agreement_info.owner,
            crate::ID,
            AgreementError::InvalidAccountOwner
        );

        let legacy = {
            let data = agreement_info.try_borrow_data()?;
            if data.len() == AGREEMENT_ACCOUNT_SPACE {
                return err!(AgreementError::AlreadyMigrated);
            }
            require!(
                data.len() == AGREEMENT_V1_ACCOUNT_SPACE,
                AgreementError::InvalidLegacyAccount
            );
            require!(
                data[..8] == Agreement::DISCRIMINATOR[..],
                AgreementError::InvalidLegacyAccount
            );
            let mut serialized = &data[8..];
            AgreementV1::deserialize(&mut serialized)
                .map_err(|_| error!(AgreementError::InvalidLegacyAccount))?
        };

        require_keys_eq!(
            ctx.accounts.freelancer.key(),
            legacy.freelancer,
            AgreementError::InvalidAuthority
        );
        let agreement_id_bytes = legacy.agreement_id.to_le_bytes();
        let (expected_agreement, expected_bump) = Pubkey::find_program_address(
            &[
                b"agreement",
                legacy.freelancer.as_ref(),
                agreement_id_bytes.as_ref(),
            ],
            ctx.program_id,
        );
        require_keys_eq!(
            agreement_info.key(),
            expected_agreement,
            AgreementError::InvalidAgreementPda
        );
        require!(legacy.bump == expected_bump, AgreementError::InvalidAgreementPda);
        let (_, expected_vault_bump) = Pubkey::find_program_address(
            &[b"vault-authority", agreement_info.key().as_ref()],
            ctx.program_id,
        );
        require!(
            legacy.vault_authority_bump == expected_vault_bump,
            AgreementError::InvalidAgreementPda
        );

        let required_lamports = Rent::get()?.minimum_balance(AGREEMENT_ACCOUNT_SPACE);
        let top_up = required_lamports.saturating_sub(agreement_info.lamports());
        if top_up > 0 {
            anchor_system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.key(),
                    anchor_system_program::Transfer {
                        from: ctx.accounts.freelancer.to_account_info(),
                        to: agreement_info.clone(),
                    },
                ),
                top_up,
            )?;
        }

        agreement_info.resize(AGREEMENT_ACCOUNT_SPACE)?;
        let migrated = Agreement {
            agreement_id: legacy.agreement_id,
            client: legacy.client,
            freelancer: legacy.freelancer,
            mediator: legacy.mediator,
            mint: legacy.mint,
            total_amount: legacy.total_amount,
            funded_amount: legacy.funded_amount,
            claimable_amount: legacy.claimable_amount,
            amount_per_advance: legacy.amount_per_advance,
            advance_count: legacy.advance_count,
            review_window_seconds: legacy.review_window_seconds,
            state: legacy.state,
            created_at: legacy.created_at,
            bump: legacy.bump,
            vault_authority_bump: legacy.vault_authority_bump,
            advances: legacy.advances,
            contract_hash,
            withdrawn_amount: 0,
            disputed_amount: 0,
            dispute_client_amount: 0,
            dispute_freelancer_amount: 0,
            dispute_opened_at: 0,
            dispute_deadline: 0,
            dispute_resolved_at: 0,
        };
        let mut data = agreement_info.try_borrow_mut_data()?;
        migrated.try_serialize(&mut &mut data[..])?;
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
    pub fn entregar_avance(
        ctx: Context<EntregarAvance>,
        advance_index: u8,
        delivery_hash: [u8; 32],
    ) -> Result<()> {
        let agreement = &mut ctx.accounts.agreement;
        require!(
            agreement.state == AgreementStatus::Fondeado,
            AgreementError::InvalidState
        );
        let now = Clock::get()?.unix_timestamp;
        let advance = agreement
            .advances
            .get_mut(advance_index as usize)
            .ok_or(AgreementError::InvalidAdvanceIndex)?;
        require!(
            advance.state == AdvanceStatus::Pendiente,
            AgreementError::InvalidAdvanceState
        );
        require!(
            advance.delivery_count == 0
                || (advance.delivery_count == 1 && advance.not_applicable_marks == 1),
            AgreementError::InvalidAdvanceState
        );

        if advance.delivery_count == 1 {
            advance.previous_delivery_hash = advance.delivery_hash;
            advance.previous_delivered_at = advance.delivered_at;
        }
        advance.delivery_count = advance
            .delivery_count
            .checked_add(1)
            .ok_or(AgreementError::ArithmeticOverflow)?;
        advance.delivery_hash = delivery_hash;
        advance.delivered_at = now;
        advance.state = AdvanceStatus::Entregado;
        Ok(())
    }

    pub fn aprobar_avance(
        ctx: Context<AprobarAvance>,
        advance_index: u8,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let (new_claimable_amount, index) = {
            let agreement = &ctx.accounts.agreement;
            require!(
                agreement.state == AgreementStatus::Fondeado,
                AgreementError::InvalidState
            );
            let index = advance_index as usize;
            let advance = agreement
                .advances
                .get(index)
                .ok_or(AgreementError::InvalidAdvanceIndex)?;
            require!(
                advance.state == AdvanceStatus::Entregado,
                AgreementError::InvalidAdvanceState
            );
            require!(!advance.withdrawn, AgreementError::AlreadyWithdrawn);

            let deadline = advance
                .delivered_at
                .checked_add(agreement.review_window_seconds)
                .ok_or(AgreementError::ArithmeticOverflow)?;
            require!(now <= deadline, AgreementError::ReviewWindowExpired);

            let new_claimable_amount = agreement
                .claimable_amount
                .checked_add(agreement.amount_per_advance)
                .ok_or(AgreementError::ArithmeticOverflow)?;
            (new_claimable_amount, index)
        };

        let agreement = &mut ctx.accounts.agreement;
        agreement.advances[index].state = AdvanceStatus::Aprobado;
        agreement.claimable_amount = new_claimable_amount;
        Ok(())
    }

    pub fn marcar_no_corresponde(
        ctx: Context<MarcarNoCorresponde>,
        advance_index: u8,
    ) -> Result<()> {
        let agreement = &mut ctx.accounts.agreement;
        require!(
            agreement.state == AgreementStatus::Fondeado,
            AgreementError::InvalidState
        );
        let advance = agreement
            .advances
            .get_mut(advance_index as usize)
            .ok_or(AgreementError::InvalidAdvanceIndex)?;
        require!(
            advance.state == AdvanceStatus::Entregado,
            AgreementError::InvalidAdvanceState
        );
        require!(
            advance.not_applicable_marks < 1,
            AgreementError::NotApplicableAlreadyUsed
        );
        advance.not_applicable_marks = advance
            .not_applicable_marks
            .checked_add(1)
            .ok_or(AgreementError::ArithmeticOverflow)?;
        advance.state = AdvanceStatus::Pendiente;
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
pub struct MigrarAcuerdo<'info> {
    pub freelancer: Signer<'info>,

    /// CHECK: Owner, legacy data layout and PDA seeds are verified in the handler.
    #[account(mut)]
    pub agreement: UncheckedAccount<'info>,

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

#[derive(Accounts)]
pub struct EntregarAvance<'info> {
    pub freelancer: Signer<'info>,

    #[account(mut, has_one = freelancer)]
    pub agreement: Account<'info, Agreement>,
}

#[derive(Accounts)]
pub struct AprobarAvance<'info> {
    pub client: Signer<'info>,

    #[account(mut, has_one = client)]
    pub agreement: Account<'info, Agreement>,
}

#[derive(Accounts)]
pub struct MarcarNoCorresponde<'info> {
    pub client: Signer<'info>,

    #[account(mut, has_one = client)]
    pub agreement: Account<'info, Agreement>,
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
    pub claimable_amount: u64,
    pub amount_per_advance: u64,
    pub advance_count: u8,
    pub review_window_seconds: i64,
    pub state: AgreementStatus,
    pub created_at: i64,
    pub bump: u8,
    pub vault_authority_bump: u8,
    #[max_len(100)]
    pub advances: Vec<Advance>,
    pub contract_hash: [u8; 32],
    pub withdrawn_amount: u64,
    pub disputed_amount: u64,
    pub dispute_client_amount: u64,
    pub dispute_freelancer_amount: u64,
    pub dispute_opened_at: i64,
    pub dispute_deadline: i64,
    pub dispute_resolved_at: i64,
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace)]
pub struct AgreementV1 {
    pub agreement_id: u64,
    pub client: Pubkey,
    pub freelancer: Pubkey,
    pub mediator: Pubkey,
    pub mint: Pubkey,
    pub total_amount: u64,
    pub funded_amount: u64,
    pub claimable_amount: u64,
    pub amount_per_advance: u64,
    pub advance_count: u8,
    pub review_window_seconds: i64,
    pub state: AgreementStatus,
    pub created_at: i64,
    pub bump: u8,
    pub vault_authority_bump: u8,
    #[max_len(100)]
    pub advances: Vec<Advance>,
}

const AGREEMENT_V1_ACCOUNT_SPACE: usize = 8 + AgreementV1::INIT_SPACE;
const AGREEMENT_ACCOUNT_SPACE: usize = 8 + Agreement::INIT_SPACE;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct Advance {
    pub state: AdvanceStatus,
    pub delivery_hash: [u8; 32],
    pub delivered_at: i64,
    pub previous_delivery_hash: [u8; 32],
    pub previous_delivered_at: i64,
    pub delivery_count: u8,
    pub not_applicable_marks: u8,
    pub withdrawn: bool,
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
    pub contract_hash: [u8; 32],
    pub created_at: i64,
}

#[error_code]
pub enum AgreementError {
    #[msg("The agreement account is not owned by this program")]
    InvalidAccountOwner,
    #[msg("The account does not contain the supported legacy agreement layout")]
    InvalidLegacyAccount,
    #[msg("Only the freelancer stored in the agreement may migrate it")]
    InvalidAuthority,
    #[msg("The agreement address or its PDA bumps do not match the stored data")]
    InvalidAgreementPda,
    #[msg("The agreement has already been migrated")]
    AlreadyMigrated,
    #[msg("Client, freelancer, and mediator must be different wallets")]
    InvalidParticipants,
    #[msg("Advance count must be even, at least 2, and no greater than 100")]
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
    #[msg("The advance index is out of range")]
    InvalidAdvanceIndex,
    #[msg("The advance is not in the state required for this instruction")]
    InvalidAdvanceState,
    #[msg("The review period has expired")]
    ReviewWindowExpired,
    #[msg("The advance was already withdrawn")]
    AlreadyWithdrawn,
    #[msg("The non-applicable mark was already used for this advance")]
    NotApplicableAlreadyUsed,
}
