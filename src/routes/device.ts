// routes/device.ts
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/prisma";

export const deviceRoutes: FastifyPluginAsync = async (app) => {
    // Hook local que usa request.jwtVerify() diretamente
    const ensureAuth = async (request: any, reply: any) => {
        try {
            await request.jwtVerify(); // fornecido por @fastify/jwt
        } catch {
            return reply.status(401).send({ message: "Unauthorized" });
        }
    };

    app.post(
        "/device/register",
        {
            preHandler: ensureAuth, // 🔁 sem depender de app.authenticate
            schema: {
                body: z.object({
                    token: z.string().min(10, { message: "Token inválido" }),
                    platform: z.enum(["android", "ios", "web"]).default("android"),
                }),
            },
        },
        async (request, reply) => {
            const { token, platform } = request.body as any;
            const userId = request.user.sub as string;

            try {
                const device = await prisma.device.upsert({
                    where: { userId },
                    update: { token, platform, updatedAt: new Date() },
                    create: { userId, token, platform },
                    select: {
                        id: true,
                        token: true,
                        platform: true,
                        userId: true,
                        createdAt: true,
                        updatedAt: true,
                    },
                });

                return reply.code(201).send({ device });
            } catch (e: any) {
                if (e.code === "P2002" && e.meta?.target?.includes("token")) {
                    return reply
                        .status(409)
                        .send({ message: "Token já vinculado a outro usuário." });
                }
                request.log.error(e);
                return reply.status(500).send({ message: "Erro ao registrar dispositivo" });
            }
        }
    );
};
