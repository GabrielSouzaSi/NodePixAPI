// Rotas da “carteira”: saldo, depósito e PIX.
// PIX usa transação com débito condicional e log de transferência.
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { formatBRL, parseAmountToCents } from "../lib/money";
import { cpfSchema } from "../plugins/zodCpfSchema";
import { isDeviceNotRegistered, sendPushToToken } from "../services/push";

export const walletRoutes: FastifyPluginAsync = async (app) => {
    // GET /wallet/balance/:cpf – consulta saldo por CPF
    app.get(
        "/wallet/balance/:cpf",
        {
            schema: {
                params: z.object({
                    cpf: cpfSchema,
                }),
            },
        },
        async (request, reply) => {
            const { cpf } = request.params as any;

            const user = await prisma.user.findUnique({ where: { cpf } });
            if (!user) return reply.status(404).send({ message: "Usuário não encontrado" });

            const bal = await prisma.balance.findUnique({ where: { userId: user.id } });
            const amountCents = bal?.amountCents ?? 0n;

            // BigInt -> string no JSON
            return reply.send({ userId: user.id, cpf, amountCents: amountCents.toString(), amountBRL: formatBRL(amountCents) });
        }
    );

    // POST /wallet/deposit – deposita em CPF (útil para testes)
    app.post(
        "/wallet/deposit",
        {
            schema: {
                body: z.object({
                    cpf: cpfSchema,
                    amount: z.union([z.string(), z.number()]),
                    description: z.string().max(140).optional(),
                }),
            },
        },
        async (request, reply) => {
            const { cpf, amount, description } = request.body as any;
            const amountCents = parseAmountToCents(amount);
            if (amountCents <= 0n) return reply.status(400).send({ message: "Valor deve ser positivo" });

            try {
                const result = await prisma.$transaction(async (tx) => {
                    const user = await tx.user.findUnique({ where: { cpf } });
                    if (!user) throw new Error("USER_NOT_FOUND");

                    await tx.balance.upsert({
                        where: { userId: user.id },
                        update: {},
                        create: { userId: user.id, amountCents: 0n },
                    });

                    const updated = await tx.balance.update({
                        where: { userId: user.id },
                        data: { amountCents: { increment: amountCents } },
                    });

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

                // 2) Após COMMIT, buscamos o device do destinatário e enviamos push
                //    (fora da transação, para não travar a transferência por erro de push)
                const toDevice = await prisma.device.findUnique({ where: { userId: result.userId } });
                if (toDevice?.token) {
                    const cents = BigInt(result.depositCents);
                    const brl = formatBRL(cents);

                    const ticket = await sendPushToToken({
                        token: toDevice.token,
                        title: "Você recebeu um depósito",
                        body: `${brl} do ADM`,
                        data: {},
                    });

                    // Se o Expo indicar que o token não é mais válido, removemos o device
                    if (isDeviceNotRegistered(ticket)) {
                        await prisma.device.delete({ where: { userId: result.userId } }).catch(() => { });
                    }
                }

                return reply.code(201).send(result);
            } catch (e: any) {
                if (e.message === "USER_NOT_FOUND") {
                    return reply.status(404).send({ message: "Usuário não encontrado" });
                }
                request.log.error(e);
                return reply.status(500).send({ message: "Erro ao processar depósito" });
            }
        }
    );

    // POST /pix – transfere entre CPFs
    app.post(
        "/pix",
        {
            schema: {
                body: z.object({
                    fromCpf: cpfSchema,
                    toCpf: cpfSchema,
                    amount: z.union([z.string(), z.number()]),
                    description: z.string().max(140).optional(),
                }).refine((d) => d.fromCpf !== d.toCpf, {
                    message: "Não é permitido transferir para si mesmo",
                    path: ["toCpf"],
                }),
            },
        },
        async (request, reply) => {
            const { fromCpf, toCpf, amount, description } = request.body as any;
            const amountCents = parseAmountToCents(amount);
            if (amountCents <= 0n) return reply.status(400).send({ message: "Valor deve ser positivo" });

            try {
                const result = await prisma.$transaction(async (tx) => {
                    const [fromUser, toUser] = await Promise.all([
                        tx.user.findUnique({ where: { cpf: fromCpf } }),
                        tx.user.findUnique({ where: { cpf: toCpf } }),
                    ]);
                    if (!fromUser || !toUser) throw new Error("USER_NOT_FOUND");

                    // Garante que ambos têm registro em Balance
                    await tx.balance.upsert({ where: { userId: fromUser.id }, update: {}, create: { userId: fromUser.id, amountCents: 0n } });
                    await tx.balance.upsert({ where: { userId: toUser.id }, update: {}, create: { userId: toUser.id, amountCents: 0n } });

                    // Débito condicional: só debita se saldo >= amountCents
                    const debited = await tx.$executeRawUnsafe<number>(
                        `
  UPDATE balances
     SET amount_cents = amount_cents - CAST($1 AS BIGINT)
   WHERE user_id = $2
     AND amount_cents >= CAST($1 AS BIGINT)
  `,
                        amountCents.toString(),
                        fromUser.id
                    );
                    if (debited !== 1) throw new Error("INSUFFICIENT_FUNDS");

                    // Crédito
                    await tx.balance.update({
                        where: { userId: toUser.id },
                        data: { amountCents: { increment: amountCents } },
                    });

                    // Registro do PIX
                    const transfer = await tx.transfer.create({
                        data: {
                            fromUserId: fromUser.id,
                            toUserId: toUser.id,
                            amountCents,
                            description: description ?? "PIX",
                        },
                        select: { id: true, createdAt: true },
                    });

                    const [fromBal, toBal] = await Promise.all([
                        tx.balance.findUnique({ where: { userId: fromUser.id } }),
                        tx.balance.findUnique({ where: { userId: toUser.id } }),
                    ]);

                    return {
                        transferId: transfer.id,
                        from: {
                            userId: fromUser.id,
                            cpf: fromCpf,
                            name: fromUser.name, // 👈 inclui nome do remetente
                            balanceCents: fromBal!.amountCents.toString(),
                        },
                        to: {
                            userId: toUser.id,
                            cpf: toCpf,
                            name: toUser.name, // 👈 inclui nome do destinatário (se quiser)
                            balanceCents: toBal!.amountCents.toString(),
                        },
                        amountCents: amountCents.toString(),
                        createdAt: transfer.createdAt,
                    };
                }, { isolationLevel: "Serializable" });

                // 2) Após COMMIT, buscamos o device do destinatário e enviamos push
                //    (fora da transação, para não travar a transferência por erro de push)
                const toDevice = await prisma.device.findUnique({ where: { userId: result.to.userId } });
                if (toDevice?.token) {
                    const cents = BigInt(result.amountCents);
                    const brl = formatBRL(cents);

                    const ticket = await sendPushToToken({
                        token: toDevice.token,
                        title: "Você recebeu um PIX",
                        body: `${brl} de ${result.from.name}`,
                        data: {
                            type: "PIX_RECEIVED",
                            transferId: result.transferId,
                            amountCents: result.amountCents,
                            fromCpf: result.from.cpf,
                            toCpf: result.to.cpf,
                            createdAt: result.createdAt,
                        },
                    });

                    // Se o Expo indicar que o token não é mais válido, removemos o device
                    if (isDeviceNotRegistered(ticket)) {
                        await prisma.device.delete({ where: { userId: result.to.userId } }).catch(() => { });
                    }
                }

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
        }
    );

    const ensureAuth = async (request: any, reply: any) => {
        try { await request.jwtVerify(); } catch { return reply.status(401).send({ message: "Unauthorized" }); }
    };

    app.get(
        "/me/transfers",
        {
            preHandler: ensureAuth,
            schema: {
                querystring: z.object({
                    direction: z.enum(["sent", "received", "all"]).default("all"),
                    limit: z.coerce.number().int().min(1).max(100).default(20),
                    cursor: z.string().uuid().optional(),
                    since: z.coerce.date().optional(),
                    until: z.coerce.date().optional(),
                    order: z.enum(["asc", "desc"]).default("desc"),
                }),
            },
        },
        async (request, reply) => {
            // 👇 agora esses já são TIPADOS e COERCIDOS pelo Zod
            const { direction, limit, cursor, since, until, order } = request.query as {
                direction: "sent" | "received" | "all";
                limit: number;
                cursor?: string;
                since?: Date;
                until?: Date;
                order: "asc" | "desc";
            };
            const userId = request.user.sub as string;

            // filtro de direção
            const dirFilter =
                direction === "sent"
                    ? { fromUserId: userId }
                    : direction === "received"
                        ? { toUserId: userId }
                        : { OR: [{ fromUserId: userId }, { toUserId: userId }] };

            // período
            const dateFilter =
                since || until
                    ? { createdAt: { ...(since && { gte: since }), ...(until && { lte: until }) } }
                    : {};

            const where = { AND: [dirFilter, dateFilter] };

            const items = await prisma.transfer.findMany({
                where,
                orderBy: { createdAt: order },
                take: limit + 1, // pegar 1 a mais p/ saber se tem próxima página
                ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
                select: {
                    id: true,
                    amountCents: true,
                    createdAt: true,
                    description: true,
                    fromUser: { select: { id: true, cpf: true, name: true } },
                    toUser: { select: { id: true, cpf: true, name: true } },
                },
            });

            const hasNextPage = items.length > limit;
            const page = items.slice(0, limit); // 👈 devolve só 'limit' itens
            const data = page.map((t) => ({
                id: t.id,
                createdAt: t.createdAt,
                description: t.description ?? null,
                amountCents: t.amountCents.toString(),
                amountBRL: (Number(t.amountCents) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
                from: { id: t.fromUser.id, cpf: t.fromUser.cpf, name: t.fromUser.name },
                to: { id: t.toUser.id, cpf: t.toUser.cpf, name: t.toUser.name },
                direction: t.fromUser.id === userId ? "sent" : "received",
            }));

            return reply.send({
                items: data,
                nextCursor: hasNextPage ? items[limit].id : null,
            });
        }
    );
};
