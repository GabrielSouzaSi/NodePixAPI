// Instância única do Prisma para reuso em toda a app.
// Evita criar várias conexões ao banco em hot-reload.
import { PrismaClient } from "@prisma/client";

export const prisma = new PrismaClient();