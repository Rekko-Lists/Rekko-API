-- Nuevo rol: colaborador (crea retos de Animedle; sus reportes van primero).
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'COLLABORATOR';
