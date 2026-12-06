/**
 * Limites de cada plan de comunidad. Hoy solo existe FREE; un plan de pago
 * sera otra entrada aqui y un valor distinto en `community.plan`.
 */
export interface CommunityPlan {
    maxMembers: number;
    maxTags: number;
    maxTagsPerMember: number;
    // Enlaces propios (web, redes) y cuantos puede fijar en la cabecera.
    maxLinks: number;
    maxPinnedLinks: number;
    // Animes de los que el bot de Discord avisa cuando hay episodio.
    maxFollowedAnime: number;
    // Peso maximo de cada imagen, antes de procesarla.
    iconMaxBytes: number;
    bannerMaxBytes: number;
    backgroundMaxBytes: number;
}

export const COMMUNITY_PLANS: Record<string, CommunityPlan> = {
    FREE: {
        maxMembers: 10,
        maxTags: 8,
        maxTagsPerMember: 3,
        maxLinks: 8,
        maxPinnedLinks: 3,
        maxFollowedAnime: 5,
        iconMaxBytes: 512 * 1024,
        bannerMaxBytes: 1024 * 1024,
        backgroundMaxBytes: 2 * 1024 * 1024
    }
};

// Comunidades que puede tener a su nombre una misma persona.
export const MAX_COMMUNITIES_OWNED = 2;

export const COMMUNITY_IMAGES = {
    icon: { width: 256, height: 256 },
    banner: { width: 1500, height: 400 },
    background: { width: 1920, height: 1080 }
} as const;

export function planOf(plan: string): CommunityPlan {
    return COMMUNITY_PLANS[plan] ?? COMMUNITY_PLANS.FREE;
}
