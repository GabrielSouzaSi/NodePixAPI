// Rotas de autenticação: registro e login por CPF.
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { prisma } from "../lib/prisma";
import { cpfSchema } from "../plugins/zodCpfSchema";

export const authRoutes: FastifyPluginAsync = async (app) => {
    // POST /auth/register – cria usuário
    app.post(
        "/auth/register",
        {
            schema: {
                body: z.object({
                    email: z.string().email({ message: "E-mail inválido" }),
                    password: z.string().min(8, { message: "Senha mínima de 8" }),
                    name: z.string().min(2).max(60).optional(),
                    cpf: z.string().regex(/^\d{11}$/, { message: "CPF com 11 dígitos" }),
                    phone: z.string().min(8).max(20),
                }),
            },
        },
        async (request, reply) => {
            const { email, password, name, cpf, phone } = request.body as any;

            const [emailExists, cpfExists] = await Promise.all([
                prisma.user.findUnique({ where: { email } }),
                prisma.user.findUnique({ where: { cpf } }),
            ]);
            if (emailExists) return reply.status(409).send({ message: "E-mail já cadastrado" });
            if (cpfExists) return reply.status(409).send({ message: "CPF já cadastrado" });

            const passwordHash = await bcrypt.hash(password, 10);
            const user = await prisma.user.create({
                data: { email, passwordHash, name, cpf, phone },
                select: { id: true, email: true, name: true, cpf: true, phone: true, createdAt: true },
            });

            // cria saldo inicial de R$ 1.000.000,00 (100.000.000 de centavos)
            await prisma.balance.create({
                data: { userId: user.id, amountCents: 100_000_000n }, // 1 millhão reais
            });

            return reply.status(201).send(user);
        }
    );

    // POST /auth/login – login com CPF + senha -> JWT
    app.post(
        "/auth/login",
        {
            schema: {
                body: z.object({
                    cpf: cpfSchema,
                    password: z.string().min(8),
                }),
            },
        },
        async (request, reply) => {
            const { cpf, password } = request.body as any;

            const user = await prisma.user.findUnique({ where: { cpf } });
            if (!user) return reply.status(401).send({ message: "Credenciais inválidas" });

            const ok = await bcrypt.compare(password, user.passwordHash);
            if (!ok) return reply.status(401).send({ message: "Credenciais inválidas" });

            const accessToken = await reply.jwtSign({ sub: user.id, cpf: user.cpf });
            return reply.send({
                accessToken,
                user: { id: user.id, cpf: user.cpf, email: user.email, name: user.name, phone: user.phone },
            });
        }
    );

    // GET /users/check/:cpf – verifica existência por CPF
    app.get(
        "/users/check/:cpf",
        {
            schema: {
                params: z.object({
                    cpf: cpfSchema,
                }),
            },
        },
        async (request, reply) => {
            const { cpf } = request.params as any;
            const user = await prisma.user.findUnique({
                where: { cpf },
                select: { id: true, name: true, email: true, phone: true },
            });
            return reply.send({ exists: !!user, user: user ?? null });
        }
    );
};
