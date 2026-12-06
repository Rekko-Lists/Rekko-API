import { prisma } from '../../infraestructure/database/prisma.client';

/**
 * Permisos que una tag puede dar dentro de su comunidad, al estilo de los
 * roles de Discord. Un miembro puede lo que sumen sus tags; el dueño, todo.
 */
export const COMMUNITY_PERMISSIONS = [
    // Asignar tags a otros miembros y expulsar.
    'MEMBERS',
    // Retirar posts y mensajes del chat.
    'CONTENT',
    // Imagenes, color, enlaces, nombre, descripcion y normas.
    'CUSTOMIZE',
    // Crear, editar y borrar tags.
    'TAGS'
] as const;

export type CommunityPermission = (typeof COMMUNITY_PERMISSIONS)[number];

// El dueño esta por encima de cualquier tag; sin tags con permisos, al fondo.
export const OWNER_RANK = -1;
export const NO_RANK = Number.MAX_SAFE_INTEGER;

export interface CommunityAccess {
    isMember: boolean;
    isOwner: boolean;
    // Admin de Rekko actuando desde fuera: puede todo.
    isStaff: boolean;
    permissions: Set<CommunityPermission>;
    /**
     * Posicion de su tag con permisos mas alta (menor = mas arriba). Nadie
     * toca una tag, ni a un miembro, que este a su altura o por encima.
     */
    rank: number;
}

export function rankOf(
    tags: { position: number; permissions: string[] }[]
): number {
    const powered = tags.filter((tag) => tag.permissions.length > 0);
    return powered.length > 0
        ? Math.min(...powered.map((tag) => tag.position))
        : NO_RANK;
}

export async function communityAccess(
    communityId: number,
    userId: number | undefined,
    siteRole?: string,
    db: any = prisma
): Promise<CommunityAccess> {
    const isStaff = siteRole === 'ADMIN';
    const all = new Set<CommunityPermission>(COMMUNITY_PERMISSIONS);
    const member = userId
        ? await db.communityMember.findUnique({
              where: { communityId_userId: { communityId, userId } },
              include: {
                  tags: {
                      select: {
                          tag: {
                              select: { position: true, permissions: true }
                          }
                      }
                  }
              }
          })
        : null;

    if (member?.role === 'OWNER' || isStaff) {
        return {
            isMember: Boolean(member),
            isOwner: member?.role === 'OWNER',
            isStaff,
            permissions: all,
            rank: OWNER_RANK
        };
    }

    const tags = (member?.tags ?? []).map((row: any) => row.tag);
    const permissions = new Set<CommunityPermission>();
    for (const tag of tags) {
        for (const permission of tag.permissions) {
            if (all.has(permission)) permissions.add(permission);
        }
    }
    return {
        isMember: Boolean(member),
        isOwner: false,
        isStaff: false,
        permissions,
        rank: rankOf(tags)
    };
}
