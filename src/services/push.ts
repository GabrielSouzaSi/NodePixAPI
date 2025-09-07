import { Expo, ExpoPushMessage, ExpoPushTicket, ExpoPushSuccessTicket } from "expo-server-sdk";

const expo = new Expo();

/**
 * Envia uma notificação para um token único (valida e trata erros comuns).
 * Retorna o ticket do Expo (ou null, caso token inválido).
 */
export async function sendPushToToken(opts: {
    token: string;
    title: string;
    body: string;
    data?: Record<string, any>;
}) {
    const { token, title, body, data } = opts;

    if (!Expo.isExpoPushToken(token)) {
        // token inválido ou no formato errado
        return null;
    }

    const message: ExpoPushMessage = {
        to: token,
        sound: "default",
        title,
        body,
        data: data ?? {},
    };

    const tickets: ExpoPushTicket[] = await expo.sendPushNotificationsAsync([message]);
    const ticket = tickets[0];

    // Você pode opcionalmente consultar recibos depois (getPushNotificationReceiptsAsync)
    return ticket;
}

/**
 * Examina o ticket para saber se o token ficou inválido.
 * Se retornar true, recomenda-se remover o device do usuário.
 */
export function isDeviceNotRegistered(ticket: ExpoPushTicket | null | undefined) {
    if (!ticket || ticket.status !== "error") return false;
    const err = (ticket as any).details?.error as string | undefined;
    return err === "DeviceNotRegistered";
}
