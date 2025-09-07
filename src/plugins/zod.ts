// Integra o Zod ao Fastify (validação e serialização)
// Permite usar z.object() diretamente em "schema" das rotas.
import {
    ZodTypeProvider,
    validatorCompiler,
    serializerCompiler,
} from "fastify-type-provider-zod";
import type { FastifyInstance } from "fastify";

export function registerZod(app: FastifyInstance) {
    app.withTypeProvider<ZodTypeProvider>();
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
}
