import { z } from "zod";
import { onlyDigits } from "../lib/cpf";
export const cpfSchema = z
    .string()
    .transform(onlyDigits)                // "000.000.000-00" -> "00000000000"
    .pipe(z.string().regex(/^\d{11}$/, { message: "CPF inválido" })); // valida 11 dígitos
