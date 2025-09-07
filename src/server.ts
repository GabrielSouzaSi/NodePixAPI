// Ponto de entrada: registra plugins globais (CORS, Zod, JWT) e as rotas.
import Fastify from "fastify";
import cors from "@fastify/cors";
import { registerZod } from "./plugins/zod";
import { registerJwt } from "./plugins/jwt";
import { authRoutes } from "./routes/auth";
import { deviceRoutes } from "./routes/device";
import { walletRoutes } from "./routes/wallet";
import { isDeviceNotRegistered, sendPushToToken } from "./services/push";
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from "fastify-type-provider-zod";

const app = Fastify({ logger: true }).withTypeProvider<ZodTypeProvider>();
app.setValidatorCompiler(validatorCompiler);
app.setSerializerCompiler(serializerCompiler);

// CORS (libera origem — ajuste conforme sua necessidade)
app.register(cors, { origin: true });

// Zod provider (usa zod no schema das rotas)
registerZod(app);

// JWT + decorator "authenticate"
registerJwt(app);

// Rotas
app.register(authRoutes);
app.register(deviceRoutes);
app.register(walletRoutes);

// útil para testar notificações sem passar pelo PIX
app.post("/api/push-notification", async (req, res) => {
    const { token, title, body, metadata } = req.body as {
        token: string; title: string; body: string; metadata?: Record<string, any>;
    };

    const ticket = await sendPushToToken({ token, title, body, data: metadata });
    if (!ticket) return res.status(400).send({ error: "Invalid Expo push token" });

    // se o token estiver inválido, você pode limpar do banco aqui também
    if (isDeviceNotRegistered(ticket)) {
        // se você souber quem é o userId, pode remover: prisma.device.delete({ where: { userId } })
    }

    return res.send(ticket);
});

const port = Number(process.env.PORT || 3333);
app
    .listen({ port, host: "0.0.0.0" })
    .then(() => app.log.info(`🚀 Server running on http://0.0.0.0:${port}`))
    .catch((err) => {
        app.log.error(err);
        process.exit(1);
    });
