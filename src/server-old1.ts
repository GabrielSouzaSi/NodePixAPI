import Fastify, { FastifyReply, FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { parseAmountToCents } from "./lib/money";
import { onlyDigits } from "./lib/cpf";

const app = Fastify({ logger: true });
const prisma = new PrismaClient();

// Plugins
app.register(cors, { origin: true });
app.register(jwt, {
    secret: process.env.JWT_SECRET || "dev-secret",
    sign: { expiresIn: "15m" },
});

// Decorator p/ rotas protegidas (se quiser usar depois)
// agora o TS sabe que authenticate existe por causa do fastify.d.ts
app.decorate("authenticate", async function (request: FastifyRequest, reply: FastifyReply) {
    try {
        await request.jwtVerify();
    } catch {
        return reply.status(401).send({ message: "Unauthorized" });
    }
});

// ====== Rotas de Autenticação ======

// Registro: POST /auth/register
app.post("/auth/register", async (request, reply) => {
    const bodySchema = z.object({
        email: z.string().email({ message: 'E-mail inválido' }),
        password: z.string().min(8),
        name: z.string().min(2).max(60).optional(),
        cpf: z.string().min(11).max(14),   // valide formato como preferir
        phone: z.string().min(8).max(20),  // idem
    });

    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
        return reply.status(400).send({ message: "Invalid body", issues: parsed.error.issues });
    }

    const { email, password, name, cpf, phone } = parsed.data;

    // Confere duplicidade de email/cpf
    const [existsEmail, existsCpf] = await Promise.all([
        prisma.user.findUnique({ where: { email } }),
        prisma.user.findUnique({ where: { cpf } }),
    ]);
    if (existsEmail) return reply.status(409).send({ message: "E-mail já cadastrado" });
    if (existsCpf) return reply.status(409).send({ message: "CPF já cadastrado" });

    const passwordHash = await bcrypt.hash(password, 10);

    const user = await prisma.user.create({
        data: { email, passwordHash, name, cpf, phone },
        select: { id: true, email: true, name: true, cpf: true, phone: true, createdAt: true },
    });

    return reply.status(201).send(user);
});

// // Login: POST /auth/login
// app.post("/auth/login", async (request, reply) => {
//     const bodySchema = z.object({
//         email: z.string().email({ message: 'E-mail inválido' }),
//         password: z.string().min(8),
//     });

//     const parsed = bodySchema.safeParse(request.body);
//     if (!parsed.success) {
//         return reply.status(400).send({ message: "Invalid body", issues: parsed.error.issues });
//     }

//     const { email, password } = parsed.data;

//     const user = await prisma.user.findUnique({ where: { email } });
//     if (!user) return reply.status(401).send({ message: "Credenciais inválidas" });

//     const ok = await bcrypt.compare(password, user.passwordHash);
//     if (!ok) return reply.status(401).send({ message: "Credenciais inválidas" });

//     const accessToken = await reply.jwtSign({
//         sub: user.id,
//         email: user.email,
//     });

//     // Retorne dados mínimos do usuário + token
//     return reply.send({
//         accessToken,
//         user: {
//             id: user.id,
//             email: user.email,
//             name: user.name,
//             cpf: user.cpf,
//             phone: user.phone,
//         },
//     });
// });
// Login: POST /auth/login (com CPF)
app.post("/auth/login", async (request, reply) => {
    const bodySchema = z.object({
        cpf: z.string().regex(/^\d{11}$/, { message: "CPF deve ter 11 dígitos numéricos" }),
        password: z.string().min(8),
    });

    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
        return reply
            .status(400)
            .send({ message: "Invalid body", issues: parsed.error.issues });
    }

    const { cpf, password } = parsed.data;

    // Busca o usuário pelo CPF
    const user = await prisma.user.findUnique({ where: { cpf } });
    if (!user) return reply.status(401).send({ message: "Credenciais inválidas" });

    // Confere a senha
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) return reply.status(401).send({ message: "Credenciais inválidas" });

    // Gera o token JWT
    const accessToken = await reply.jwtSign({
        sub: user.id,
        cpf: user.cpf, // você pode trocar email → cpf no payload
    });

    // Retorna token + dados mínimos do usuário
    return reply.send({
        accessToken,
        user: {
            id: user.id,
            cpf: user.cpf,
            email: user.email,
            name: user.name,
            phone: user.phone,
        },
    });
});

// Verificar usuário pelo CPF
app.get("/users/check/:cpf", async (request, reply) => {
    const paramsSchema = z.object({
        cpf: z.string().regex(/^\d{11}$/, { message: "CPF deve ter 11 dígitos numéricos" }),
    });

    const parsed = paramsSchema.safeParse(request.params);
    if (!parsed.success) {
        return reply
            .status(400)
            .send({ message: "Parâmetro inválido", issues: parsed.error.issues });
    }

    const { cpf } = parsed.data;

    const user = await prisma.user.findUnique({
        where: { cpf },
        select: { id: true, name: true, email: true, phone: true }, // evita retornar hash da senha
    });

    if (!user) {
        return reply.send({ exists: false });
    }

    return reply.send({ exists: true, user });
});

// POST /device/register  (autenticado)
app.post("/device/register", { preHandler: [app.authenticate] }, async (request, reply) => {
    const bodySchema = z.object({
        token: z.string().min(10, { message: "Token inválido" }),
        platform: z.enum(["android", "ios", "web"]).default("android"),
    });

    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
        return reply.status(400).send({ message: "Invalid body", issues: parsed.error.issues });
    }

    const { token, platform } = parsed.data;
    const userId = (request.user as any).sub as string;

    const device = await prisma.device.upsert({
        where: { userId },
        update: { token, platform, updatedAt: new Date() },
        create: { userId, token, platform },
        select: { id: true, token: true, platform: true, userId: true, createdAt: true, updatedAt: true },
    });

    return reply.code(201).send({ device });
});

// POST /pix
app.post("/pix", async (request, reply) => {
    const bodySchema = z.object({
        fromCpf: z.string().regex(/^\d{11}$/, { message: "CPF remetente inválido" }),
        toCpf: z.string().regex(/^\d{11}$/, { message: "CPF destinatário inválido" }),
        amount: z.union([z.string(), z.number()]),
        description: z.string().max(140).optional(),
    }).refine((data) => onlyDigits(data.fromCpf) !== onlyDigits(data.toCpf), {
        message: "Não é permitido transferir para si mesmo",
        path: ["toCpf"],
    });

    const raw = request.body as any;
    const parsed = bodySchema.safeParse({
        ...raw,
        fromCpf: onlyDigits(raw?.fromCpf ?? ""),
        toCpf: onlyDigits(raw?.toCpf ?? ""),
    });

    if (!parsed.success) {
        return reply.status(400).send({ issues: parsed.error.issues });
    }

    const { fromCpf, toCpf, amount, description } = parsed.data;
    const amountCents = parseAmountToCents(amount);
    if (amountCents <= 0n) {
        return reply.status(400).send({ message: "Valor deve ser positivo" });
    }

    try {
        const result = await prisma.$transaction(async (tx) => {
            const [fromUser, toUser] = await Promise.all([
                tx.user.findUnique({ where: { cpf: fromCpf } }),
                tx.user.findUnique({ where: { cpf: toCpf } }),
            ]);
            if (!fromUser || !toUser) throw new Error("USER_NOT_FOUND");

            // garantir que os dois tenham registro em Balance
            await tx.balance.upsert({
                where: { userId: fromUser.id },
                update: {},
                create: { userId: fromUser.id, amountCents: 0n },
            });
            await tx.balance.upsert({
                where: { userId: toUser.id },
                update: {},
                create: { userId: toUser.id, amountCents: 0n },
            });

            // débito condicional: só atualiza se houver saldo suficiente
            const debited = await tx.$executeRawUnsafe<number>(
                `
          UPDATE balances
             SET amount_cents = amount_cents - $1
           WHERE user_id = $2
             AND amount_cents >= $1
          `,
                amountCents.toString(),
                fromUser.id
            );

            if (debited !== 1) throw new Error("INSUFFICIENT_FUNDS");

            // crédito
            await tx.balance.update({
                where: { userId: toUser.id },
                data: { amountCents: { increment: amountCents } },
            });

            // log transferência
            const transfer = await tx.transfer.create({
                data: {
                    fromUserId: fromUser.id,
                    toUserId: toUser.id,
                    amountCents,
                    description: description ?? "PIX",
                },
            });

            const [fromBal, toBal] = await Promise.all([
                tx.balance.findUnique({ where: { userId: fromUser.id } }),
                tx.balance.findUnique({ where: { userId: toUser.id } }),
            ]);

            return {
                transferId: transfer.id,
                from: { cpf: fromCpf, balance: fromBal?.amountCents.toString() },
                to: { cpf: toCpf, balance: toBal?.amountCents.toString() },
                amount: amountCents.toString(),
            };
        }, { isolationLevel: "Serializable" });

        return reply.code(201).send(result);
    } catch (e: any) {
        if (e.message === "INSUFFICIENT_FUNDS") {
            return reply.status(400).send({ message: "Saldo insuficiente" });
        }
        if (e.message === "USER_NOT_FOUND") {
            return reply.status(404).send({ message: "Usuário não encontrado" });
        }
        request.log.error(e);
        return reply.status(500).send({ message: "Erro ao processar PIX" });
    }
});

//POST /wallet/deposit
app.post("/wallet/deposit", async (request, reply) => {
    const bodySchema = z.object({
        cpf: z.string().regex(/^\d{11}$/, { message: "CPF inválido (11 dígitos)" }),
        amount: z.union([z.string(), z.number()]),
        description: z.string().max(140).optional(),
    });

    // normaliza CPF antes de validar
    const raw = request.body as any;
    const parsed = bodySchema.safeParse({
        ...raw,
        cpf: onlyDigits(raw?.cpf ?? ""),
    });
    if (!parsed.success) {
        return reply.status(400).send({ message: "Invalid body", issues: parsed.error.issues });
    }

    const { cpf, amount, description } = parsed.data;
    const amountCents = parseAmountToCents(amount);
    if (amountCents <= 0n) {
        return reply.status(400).send({ message: "Valor deve ser positivo" });
    }

    try {
        const result = await prisma.$transaction(async (tx) => {
            const user = await tx.user.findUnique({ where: { cpf } });
            if (!user) throw new Error("USER_NOT_FOUND");

            // garante que o Balance existe
            await tx.balance.upsert({
                where: { userId: user.id },
                update: {},
                create: { userId: user.id, amountCents: 0n },
            });

            // credita
            const updated = await tx.balance.update({
                where: { userId: user.id },
                data: { amountCents: { increment: amountCents } },
            });

            // (opcional) log no histórico
            const transfer = await tx.transfer.create({
                data: {
                    fromUserId: user.id,
                    toUserId: user.id,
                    amountCents: amountCents,
                    description: description ?? "Depósito",
                },
                select: { id: true, createdAt: true },
            });

            return {
                userId: user.id,
                cpf,
                newBalanceCents: updated.amountCents.toString(),
                depositCents: amountCents.toString(),
                transferId: transfer.id,
                createdAt: transfer.createdAt,
            };
        }, { isolationLevel: "Serializable" });

        return reply.code(201).send(result);
    } catch (e: any) {
        if (e.message === "USER_NOT_FOUND") {
            return reply.status(404).send({ message: "Usuário não encontrado" });
        }
        request.log.error(e);
        return reply.status(500).send({ message: "Erro ao processar depósito" });
    }
});



// Inicia o servidor
const port = Number(process.env.PORT || 3333);
app
    .listen({ port, host: "0.0.0.0" })
    .then(() => app.log.info(`🚀 Server running on http://0.0.0.0:${port}`))
    .catch((err) => {
        app.log.error(err);
        process.exit(1);
    });
