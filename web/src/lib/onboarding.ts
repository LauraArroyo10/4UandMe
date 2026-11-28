export const PROFILE_ROLES = ['cliente', 'freelancer'] as const;
export type ProfileRole = (typeof PROFILE_ROLES)[number];

export type OnboardingInput = {
  fullName: string;
  email: string;
  role: string;
  adultConfirmed: boolean;
  dataConsent: boolean;
};

export type ProfileInsert = {
  user_id: string;
  wallet_address: string;
  full_name: string;
  email: string;
  role: ProfileRole;
  adult_confirmed: true;
  data_consent_at: string;
};

export function validateOnboarding(input: OnboardingInput): string | null {
  if (input.fullName.trim().length < 2 || input.fullName.trim().length > 100) {
    return 'Escribe tu nombre (entre 2 y 100 caracteres).';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
    return 'Escribe un correo válido.';
  }
  if (!PROFILE_ROLES.includes(input.role as ProfileRole)) {
    return 'Elige si participarás como cliente o freelancer.';
  }
  if (!input.adultConfirmed) {
    return 'Confirma que tienes la mayoría de edad requerida.';
  }
  if (!input.dataConsent) {
    return 'Necesitamos tu consentimiento para guardar los datos del perfil.';
  }
  return null;
}

export function buildProfileInsert(
  userId: string,
  walletAddress: string,
  input: OnboardingInput,
  consentedAt: string,
): ProfileInsert {
  if (!userId || !walletAddress) throw new Error('Falta la identidad autenticada.');
  const validationError = validateOnboarding(input);
  if (validationError) throw new Error(validationError);

  return {
    user_id: userId,
    wallet_address: walletAddress,
    full_name: input.fullName.trim(),
    email: input.email.trim().toLowerCase(),
    role: input.role as ProfileRole,
    adult_confirmed: true,
    data_consent_at: consentedAt,
  };
}
