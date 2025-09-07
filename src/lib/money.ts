// Converte "12.34" ou 12.34 -> centavos bigint (ex.: 1234n)
export function parseAmountToCents(amount: string | number): bigint {
    if (typeof amount === "number") return BigInt(Math.round(amount * 100));
    const norm = amount.replace(",", ".").trim();
    const [intPart, fracRaw = ""] = norm.split(".");
    const frac = (fracRaw + "00").slice(0, 2);
    return BigInt(intPart) * 100n + BigInt(frac);
}

// Converte centavos bigint -> string "12.34" (útil p/ exibir)
export function centsToBRL(cents: bigint): string {
    const sign = cents < 0n ? "-" : "";
    const abs = cents < 0n ? -cents : cents;
    const intPart = abs / 100n;
    const frac = Number(abs % 100n).toString().padStart(2, "0");
    return `${sign}${intPart}.${frac}`;
}

export function formatBRL(cents: bigint) {
    return (Number(cents) / 100).toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL",
        minimumFractionDigits: 2,
    });
}