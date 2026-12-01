import { z } from "zod";
import { isValidCpfCnpj } from "./document";

// Cadastro simplificado na tela: Nome, Responsável, CNPJ, Telefone, E-mail e Observações. Os demais campos
// continuam no banco (clientes antigos) e são opcionais aqui; o tipo PF/PJ sai do tamanho do documento.
export const clientSchema = z.object({
  name: z.string().min(2, "Informe o nome do cliente."),
  contactName: z.string().max(200).optional(),
  fantasyName: z.string().optional(),
  type: z.enum(["PF", "PJ"]).optional(),
  // Opcionais: vazio vira NULL no banco (nunca texto vazio, que colidiria na
  // constraint única). Se preenchido, precisa ser válido.
  doc: z
    .string()
    .optional()
    .refine((v) => !v || isValidCpfCnpj(v), "CPF ou CNPJ inválido."),
  email: z.string().email("E-mail inválido.").optional().or(z.literal("")),
  phone: z.string().optional(),
  whatsapp: z.string().optional(),
  address: z.string().optional(),
  zipCode: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  notes: z.string().optional(),
  status: z.enum(["ativo", "inativo", "lead"]).optional(),
  ownerUserId: z.string().uuid().optional().or(z.literal("")),
});
export type ClientInput = z.infer<typeof clientSchema>;

/** PF quando o documento tem 11 dígitos (CPF); senão PJ. */
export function clientTypeFromDoc(doc: string | null | undefined): "PF" | "PJ" {
  return (doc ?? "").replace(/\D/g, "").length === 11 ? "PF" : "PJ";
}

export const clientContactSchema = z.object({
  name: z.string().min(2, "Informe o nome do contato."),
  role: z.string().min(1, "Informe o papel do contato."),
  email: z.string().email("E-mail inválido.").optional().or(z.literal("")),
  phone: z.string().optional(),
});
export type ClientContactInput = z.infer<typeof clientContactSchema>;

export const companySchema = z.object({
  cnpj: z
    .string()
    .min(1, "Informe o CNPJ.")
    .refine((v) => isValidCpfCnpj(v) && v.replace(/\D/g, "").length === 14, "CNPJ inválido."),
  razaoSocial: z.string().min(2, "Informe a razão social."),
  nomeFantasia: z.string().optional(),
  inscricaoEstadual: z.string().optional(),
  inscricaoMunicipal: z.string().optional(),
  cnae: z.string().optional(),
  naturezaJuridica: z.string().optional(),
  regimeTributario: z.string().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  openedAt: z.string().optional(),
  status: z.enum(["ativa", "inativa"]),
  notes: z.string().optional(),
});
export type CompanyInput = z.infer<typeof companySchema>;
