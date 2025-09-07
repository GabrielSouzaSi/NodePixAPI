import fastify from "fastify";
import { Expo } from "expo-server-sdk"

const expo = new Expo();

const app = fastify({
    logger: true,
});

app.post("/api/push-notification", async (req, res) => {
    const { token, title, body, metadata } = req.body as {
        token: string;
        title: string;
        body: string;
        metadata?: Record<string, any>;
    };

    if (!Expo.isExpoPushToken(token)) {
        return res.status(400).send({ error: "Invalid Expo push token" });
    }

    const message = {
        to: token,
        sound: "default",
        title,
        body,
        data: metadata || {},
    };

    try {
        const tickets = await expo.sendPushNotificationsAsync([message]);
        return res.send(tickets);
    } catch (error) {
        console.error("Error sending push notification:", error);
        return res.status(500).send({ error: "Failed to send push notification" });
    }
});

// Inicia o servidor
app.listen({ port: 3333, host: "0.0.0.0" }).then(() => {
    app.log.info("🚀 Server running on http://0.0.0.0:3333");
});
