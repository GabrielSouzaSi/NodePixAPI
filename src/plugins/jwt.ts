// Registra JWT e cria o decorator "authenticate" para rotas protegidas.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import jwt from "@fastify/jwt";

// Tipagem do payload para o TS conhecer request.user
declare module "@fastify/jwt" {
    interface FastifyJWT {
        payload: { sub: string; cpf?: string; email?: string }; // o que assinamos
        user: { sub: string; cpf?: string; email?: string };    // o que decodamos
    }
}

declare module "fastify" {
    interface FastifyInstance {
        authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    }
}

export async function registerJwt(app: FastifyInstance) {
    await app.register(jwt, {
        secret: process.env.JWT_SECRET || "dev-secret",
        sign: { expiresIn: "7d" },
    });

    // Middleware para exigir token válido
    app.decorate("authenticate", async (request: FastifyRequest, reply: FastifyReply) => {
        try {
            await request.jwtVerify(); // preenche request.user se OK
        } catch {
            return reply.status(401).send({ message: "Unauthorized" });
        }
    });
}
