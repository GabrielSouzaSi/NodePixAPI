// helper para limpar CPF (deixa só números)
export const onlyDigits = (v: string) => v.replace(/\D/g, "");
// helper para validar se é um CPF com 11 dígitos
export const isCpf11 = (v: string) => /^\d{11}$/.test(v);
