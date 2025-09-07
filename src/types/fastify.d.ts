// src/types/fastify.d.ts
import "fastify";
import type { FastifyReply, FastifyRequest } from "fastify";

declare module "fastify" {
    interface FastifyInstance {
        authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    }
    interface FastifyRequest {
        user: { sub: string; cpf?: string; email?: string };
    }
}
