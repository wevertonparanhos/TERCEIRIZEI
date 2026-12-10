import { z } from "zod";

/**
 * Formulário público do cliente (link próprio de cada cliente do portal): Abertura, Alteração ou Baixa.
 * Mesmo esquema no navegador (para mostrar os erros na hora) e no servidor (que é quem manda de verdade).
 */

export const INTAKE_KINDS = ["ABERTURA", "ALTERACAO", "BAIXA", "RENOVACAO_ALVARA", "SOLICITACAO"] as const;
export type IntakeKind = (typeof INTAKE_KINDS)[number];
export const INTAKE_KIND_LABELS: Record<IntakeKind, string> = {
  ABERTURA: "Abertura de empresa",
  ALTERACAO: "Alteração",
  BAIXA: "Baixa de empresa",
  RENOVACAO_ALVARA: "Renovação de alvarás",
  SOLICITACAO: "Solicitações diversas",
};

export const ALVARA_TIPOS = ["FUNCIONAMENTO", "SANITARIO"] as const;
export type AlvaraTipo = (typeof ALVARA_TIPOS)[number];
export const ALVARA_TIPO_LABELS: Record<AlvaraTipo, string> = { FUNCIONAMENTO: "Alvará de funcionamento", SANITARIO: "Alvará sanitário" };

export const ESTADOS_CIVIS = ["Solteiro(a)", "Casado(a)", "União estável", "Divorciado(a)", "Viúvo(a)", "Separado(a)"] as const;
export const PORTES = ["MEI — Microempreendedor Individual", "ME — Microempresa", "EPP — Empresa de Pequeno Porte", "Demais portes"] as const;
export const SIM_NAO = ["Sim", "Não"] as const;

export const ALTERACAO_TIPOS = ["ENDERECO", "QUADRO_SOCIETARIO", "QUOTAS", "OBJETO_SOCIAL", "DADOS_SOCIOS", "EMAIL_TELEFONE"] as const;
export type AlteracaoTipo = (typeof ALTERACAO_TIPOS)[number];
export const ALTERACAO_TIPO_LABELS: Record<AlteracaoTipo, string> = {
  ENDERECO: "Alteração de endereço",
  QUADRO_SOCIETARIO: "Alteração de quadro societário",
  QUOTAS: "Alteração de quotas",
  OBJETO_SOCIAL: "Alteração de objeto social e atividades",
  DADOS_SOCIOS: "Alteração de dados dos sócios",
  EMAIL_TELEFONE: "Alteração de e-mail e telefone",
};

export const MAX_SOCIOS = 10;
/** Cada arquivo viaja numa chamada própria; o limite da hospedagem para o corpo de uma chamada é ~4,5 MB. */
export const MAX_INTAKE_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_INTAKE_FILES = 60;
/** Arquivos que podem vir num mesmo campo de "vários documentos" (documentos dos sócios, documentos da empresa). */
export const MAX_MULTI_FILES = 8;

// ---------- CNPJ ----------

export const onlyDigits = (v: string) => v.replace(/\D/g, "");

export function isValidCnpj(value: string): boolean {
  const d = onlyDigits(value);
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const calc = (len: number) => {
    let sum = 0;
    let pos = len - 7;
    for (let i = len; i >= 1; i--) {
      sum += Number(d[len - i]) * pos--;
      if (pos < 2) pos = 9;
    }
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}

export function formatCnpj(value: string): string {
  const d = onlyDigits(value);
  if (d.length !== 14) return value;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

// ---------- campos ----------

const text = (label: string, max = 300) => z.string({ required_error: `${label}: preencha.` }).trim().min(1, `${label}: preencha.`).max(max, `${label}: texto muito longo.`);
const longText = (label: string) => text(label, 3000);
const optionalText = (max = 3000) => z.string().trim().max(max, "Texto muito longo.").optional().default("");

const phone = (label: string) =>
  z
    .string({ required_error: `${label}: preencha.` })
    .trim()
    .refine((v) => {
      const n = onlyDigits(v).length;
      return n >= 10 && n <= 13;
    }, `${label}: informe com DDD.`);

const email = (label: string) => z.string({ required_error: `${label}: preencha.` }).trim().min(1, `${label}: preencha.`).max(200).email(`${label}: e-mail inválido.`);

const cnpj = z
  .string({ required_error: "CNPJ da empresa: preencha." })
  .trim()
  .refine(isValidCnpj, "CNPJ da empresa: número inválido, confira os dígitos.");

export const socioSchema = z.object({
  nome: text("Nome do sócio", 150),
  estadoCivil: z.enum(ESTADOS_CIVIS, { errorMap: () => ({ message: "Estado civil: escolha uma opção." }) }),
  quotas: text("Quotas", 100),
  endereco: text("Endereço do sócio", 400),
  telefone: phone("Telefone do sócio"),
  email: email("E-mail do sócio"),
});
export type Socio = z.infer<typeof socioSchema>;

const sociosList = z.array(socioSchema).min(1, "Informe pelo menos um sócio.").max(MAX_SOCIOS, `No máximo ${MAX_SOCIOS} sócios por envio.`);

const aberturaSchema = z.object({
  kind: z.literal("ABERTURA"),
  empresa: z.object({
    indiceCadastral: text("Índice cadastral (IPTU)", 100),
    endereco: text("Endereço completo", 400),
    metragem: text("Metragem utilizada", 60),
    razaoSocial1: text("Razão social (opção 1)", 200),
    razaoSocial2: text("Razão social (opção 2)", 200),
    nomeFantasia: optionalText(200),
    cnaes: longText("CNAEs / objeto social"),
    porte: z.enum(PORTES, { errorMap: () => ({ message: "Porte desejado: escolha uma opção." }) }),
    atividadesNoLocal: z.enum(SIM_NAO, { errorMap: () => ({ message: "Informe se as atividades serão exercidas no local." }) }),
    capitalSocial: text("Capital social", 60),
    telefoneComercial: phone("Telefone comercial"),
  }),
  socios: sociosList,
  observacoes: optionalText(),
});

const alteracaoSchema = z
  .object({
    kind: z.literal("ALTERACAO"),
    cnpj,
    tipos: z.array(z.enum(ALTERACAO_TIPOS)).min(1, "Marque pelo menos um tipo de alteração."),
    endereco: z.object({ iptu: optionalText(100), endereco: optionalText(400), area: optionalText(60) }).optional(),
    socios: z.array(socioSchema).max(MAX_SOCIOS, `No máximo ${MAX_SOCIOS} sócios por envio.`).optional(),
    novaDistribuicaoQuotas: optionalText(),
    cnaes: optionalText(),
    novoObjetoSocial: optionalText(),
    quaisDadosSocios: optionalText(),
    novoEmail: optionalText(200),
    novoTelefone: optionalText(40),
    observacoes: optionalText(),
  })
  .superRefine((d, ctx) => {
    const need = (ok: boolean, path: string[], message: string) => {
      if (!ok) ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
    };
    const filled = (v: string | undefined) => !!v && v.trim().length > 0;

    if (d.tipos.includes("ENDERECO")) {
      need(filled(d.endereco?.iptu), ["endereco", "iptu"], "Endereço: informe o IPTU.");
      need(filled(d.endereco?.endereco), ["endereco", "endereco"], "Endereço: informe o endereço completo.");
      need(filled(d.endereco?.area), ["endereco", "area"], "Endereço: informe a área utilizada.");
    }
    if (d.tipos.includes("QUADRO_SOCIETARIO")) need((d.socios?.length ?? 0) > 0, ["socios"], "Quadro societário: informe pelo menos um sócio.");
    if (d.tipos.includes("QUOTAS")) need(filled(d.novaDistribuicaoQuotas), ["novaDistribuicaoQuotas"], "Quotas: informe a nova distribuição.");
    if (d.tipos.includes("OBJETO_SOCIAL")) {
      need(filled(d.cnaes), ["cnaes"], "Objeto social: informe os CNAEs desejados.");
      need(filled(d.novoObjetoSocial), ["novoObjetoSocial"], "Objeto social: informe o novo objeto social.");
    }
    if (d.tipos.includes("DADOS_SOCIOS")) need(filled(d.quaisDadosSocios), ["quaisDadosSocios"], "Dados dos sócios: diga quais dados serão alterados.");
    if (d.tipos.includes("EMAIL_TELEFONE")) {
      need(filled(d.novoEmail) || filled(d.novoTelefone), ["novoEmail"], "E-mail e telefone: informe o novo e-mail e/ou o novo telefone.");
      if (filled(d.novoEmail)) need(z.string().email().safeParse(d.novoEmail).success, ["novoEmail"], "Novo e-mail: e-mail inválido.");
      if (filled(d.novoTelefone)) need(onlyDigits(d.novoTelefone!).length >= 10, ["novoTelefone"], "Novo telefone: informe com DDD.");
    }
  });

/** Sócio da baixa: só o que a baixa pede (nome para identificar o documento, e o endereço completo). */
export const socioBaixaSchema = z.object({
  nome: text("Nome do sócio", 150),
  endereco: text("Endereço completo do sócio", 400),
});
export type SocioBaixa = z.infer<typeof socioBaixaSchema>;

const sociosBaixaList = z.array(socioBaixaSchema).min(1, "Informe pelo menos um sócio.").max(MAX_SOCIOS, `No máximo ${MAX_SOCIOS} sócios por envio.`);

const baixaSchema = z
  .object({
    kind: z.literal("BAIXA"),
    mei: z.enum(SIM_NAO, { errorMap: () => ({ message: "Informe se a empresa é MEI: sim ou não." }) }),
    cnpj,
    socios: sociosBaixaList,
    observacoes: optionalText(),
  });

const renovacaoSchema = z.object({
  kind: z.literal("RENOVACAO_ALVARA"),
  cnpj,
  alvaras: z.array(z.enum(ALVARA_TIPOS)).min(1, "Marque pelo menos um alvará para renovar."),
  observacoes: optionalText(),
});

const solicitacaoSchema = z.object({
  kind: z.literal("SOLICITACAO"),
  empresa: text("CNPJ ou nome da empresa", 200),
  descricao: longText("Descrição da solicitação"),
  observacoes: optionalText(),
});

export type IntakeInput =
  | z.infer<typeof aberturaSchema>
  | z.infer<typeof alteracaoSchema>
  | z.infer<typeof baixaSchema>
  | z.infer<typeof renovacaoSchema>
  | z.infer<typeof solicitacaoSchema>;

/** Confere os dados conforme o tipo escolhido; a mensagem devolvida é a primeira que a pessoa precisa corrigir. */
export function parseIntake(raw: unknown): { success: true; data: IntakeInput } | { success: false; error: string } {
  const kind = raw && typeof raw === "object" ? (raw as { kind?: unknown }).kind : undefined;
  const schemas = { ABERTURA: aberturaSchema, ALTERACAO: alteracaoSchema, BAIXA: baixaSchema, RENOVACAO_ALVARA: renovacaoSchema, SOLICITACAO: solicitacaoSchema } as const;
  const schema = typeof kind === "string" && kind in schemas ? schemas[kind as IntakeKind] : null;
  if (!schema) return { success: false, error: "Escolha o tipo de serviço que você precisa." };
  const result = schema.safeParse(raw);
  if (!result.success) return { success: false, error: result.error.issues[0]?.message ?? "Confira os campos do formulário." };
  return { success: true, data: result.data as IntakeInput };
}

/** Quantos arquivos o formulário pede (para o aviso de "arquivos enviados"). */
export function expectedFileSlots(data: IntakeInput): string[] {
  if (data.kind === "ABERTURA") return ["IPTU", ...data.socios.map((_, i) => `RG ou CNH — sócio ${i + 1}`)];
  if (data.kind === "ALTERACAO") {
    const slots = ["Contrato social"];
    if (data.tipos.includes("ENDERECO")) slots.push("IPTU");
    if (data.tipos.includes("QUADRO_SOCIETARIO")) (data.socios ?? []).forEach((_, i) => slots.push(`RG ou CNH — sócio ${i + 1}`));
    return slots;
  }
  if (data.kind === "RENOVACAO_ALVARA") return [...data.alvaras.map((a) => `Último ${ALVARA_TIPO_LABELS[a].toLowerCase()}`), "Contrato social", "Documento dos sócios", "CNPJ"];
  if (data.kind === "SOLICITACAO") return [];
  return ["Contrato social", ...data.socios.map((_, i) => `Documento — sócio ${i + 1}`)];
}

// ---------- resumo legível (anotações da tarefa e e-mails) ----------

export type IntakeSection = { heading: string; rows: [label: string, value: string][] };
export type IntakeSummary = { title: string; subtitle: string; sections: IntakeSection[] };

const present = (rows: [string, string | undefined][]): [string, string][] => rows.filter((r): r is [string, string] => !!r[1] && r[1].trim().length > 0);

function sociosSections(socios: Socio[]): IntakeSection[] {
  return socios.map((s, i) => ({
    heading: `Sócio ${i + 1}`,
    rows: present([
      ["Nome", s.nome],
      ["Estado civil", s.estadoCivil],
      ["Quotas", s.quotas],
      ["Endereço", s.endereco],
      ["Telefone", s.telefone],
      ["E-mail", s.email],
    ]),
  }));
}

export function summarizeIntake(data: IntakeInput): IntakeSummary {
  if (data.kind === "ABERTURA") {
    const e = data.empresa;
    return {
      title: `ABERTURA - ${e.razaoSocial1.toUpperCase()}`,
      subtitle: INTAKE_KIND_LABELS.ABERTURA,
      sections: [
        {
          heading: "Dados da empresa",
          rows: present([
            ["Índice cadastral (IPTU)", e.indiceCadastral],
            ["Endereço completo", e.endereco],
            ["Metragem utilizada", e.metragem],
            ["Razão social — opção 1", e.razaoSocial1],
            ["Razão social — opção 2", e.razaoSocial2],
            ["Nome fantasia", e.nomeFantasia],
            ["CNAEs / objeto social", e.cnaes],
            ["Porte desejado", e.porte],
            ["Atividades exercidas no local", e.atividadesNoLocal],
            ["Capital social", e.capitalSocial],
            ["Telefone comercial", e.telefoneComercial],
          ]),
        },
        ...sociosSections(data.socios),
        ...(data.observacoes ? [{ heading: "Observações", rows: [["", data.observacoes]] as [string, string][] }] : []),
      ],
    };
  }

  if (data.kind === "ALTERACAO") {
    const sections: IntakeSection[] = [
      {
        heading: "Empresa",
        rows: present([
          ["CNPJ", formatCnpj(data.cnpj)],
          ["Alterações desejadas", data.tipos.map((t) => ALTERACAO_TIPO_LABELS[t]).join("; ")],
        ]),
      },
    ];
    if (data.tipos.includes("ENDERECO")) {
      sections.push({ heading: "Alteração de endereço", rows: present([["IPTU", data.endereco?.iptu], ["Endereço completo", data.endereco?.endereco], ["Área utilizada", data.endereco?.area]]) });
    }
    if (data.tipos.includes("QUADRO_SOCIETARIO")) sections.push(...sociosSections(data.socios ?? []).map((s) => ({ ...s, heading: `Quadro societário — ${s.heading}` })));
    if (data.tipos.includes("QUOTAS")) sections.push({ heading: "Alteração de quotas", rows: present([["Nova distribuição de quotas", data.novaDistribuicaoQuotas]]) });
    if (data.tipos.includes("OBJETO_SOCIAL")) sections.push({ heading: "Objeto social e atividades", rows: present([["CNAEs desejados", data.cnaes], ["Novo objeto social", data.novoObjetoSocial]]) });
    if (data.tipos.includes("DADOS_SOCIOS")) sections.push({ heading: "Dados dos sócios", rows: present([["Dados que serão alterados", data.quaisDadosSocios]]) });
    if (data.tipos.includes("EMAIL_TELEFONE")) sections.push({ heading: "E-mail e telefone", rows: present([["Novo e-mail", data.novoEmail], ["Novo telefone", data.novoTelefone]]) });
    if (data.observacoes) sections.push({ heading: "Observações", rows: [["", data.observacoes]] });
    return { title: `ALTERAÇÃO - CNPJ ${formatCnpj(data.cnpj)}`, subtitle: INTAKE_KIND_LABELS.ALTERACAO, sections };
  }

  if (data.kind === "RENOVACAO_ALVARA") {
    return {
      title: `RENOVAÇÃO DE ALVARÁ - CNPJ ${formatCnpj(data.cnpj)}`,
      subtitle: INTAKE_KIND_LABELS.RENOVACAO_ALVARA,
      sections: [
        { heading: "Empresa", rows: present([["CNPJ", formatCnpj(data.cnpj)], ["Alvarás a renovar", data.alvaras.map((a) => ALVARA_TIPO_LABELS[a]).join("; ")]]) },
        ...(data.observacoes ? [{ heading: "Observações", rows: [["", data.observacoes]] as [string, string][] }] : []),
      ],
    };
  }

  if (data.kind === "SOLICITACAO") {
    return {
      title: `SOLICITAÇÃO - ${data.empresa.toUpperCase()}`,
      subtitle: INTAKE_KIND_LABELS.SOLICITACAO,
      sections: [
        { heading: "Empresa", rows: present([["CNPJ ou nome da empresa", data.empresa]]) },
        { heading: "Solicitação", rows: [["", data.descricao]] },
        ...(data.observacoes ? [{ heading: "Observações", rows: [["", data.observacoes]] as [string, string][] }] : []),
      ],
    };
  }

  return {
    title: `BAIXA - CNPJ ${formatCnpj(data.cnpj)}`,
    subtitle: INTAKE_KIND_LABELS.BAIXA,
    sections: [
      { heading: "Empresa", rows: present([["MEI", data.mei], ["CNPJ", formatCnpj(data.cnpj)]]) },
      ...data.socios.map((s, i) => ({ heading: `Sócio ${i + 1}`, rows: present([["Nome", s.nome], ["Endereço completo", s.endereco]]) })),
      ...(data.observacoes ? [{ heading: "Observações", rows: [["", data.observacoes]] as [string, string][] }] : []),
    ],
  };
}

/** Texto simples para as observações da tarefa. */
export function summaryToNotes(summary: IntakeSummary, origin = "pelo formulário público"): string {
  const blocks = summary.sections.map((s) => {
    const lines = s.rows.map(([label, value]) => (label ? `• ${label}: ${value}` : value));
    return `${s.heading.toUpperCase()}\n${lines.join("\n")}`;
  });
  return [`Preenchido ${origin} (${summary.subtitle}).`, ...blocks].join("\n\n");
}

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\n/g, "<br>");

/** Tabela em HTML (já com escape) para o corpo dos e-mails. */
export function summaryToHtml(summary: IntakeSummary): string {
  return summary.sections
    .map((s) => {
      const rows = s.rows
        .map(([label, value]) =>
          label
            ? `<tr><td style="padding:4px 12px 4px 0;color:#64748B;vertical-align:top;white-space:nowrap;">${esc(label)}</td><td style="padding:4px 0;color:#0F172A;">${esc(value)}</td></tr>`
            : `<tr><td colspan="2" style="padding:4px 0;color:#0F172A;">${esc(value)}</td></tr>`
        )
        .join("");
      return `<p style="margin:16px 0 4px;color:#1B2558;font-weight:700;">${esc(s.heading)}</p><table role="presentation" cellpadding="0" cellspacing="0" style="font-size:13px;line-height:1.5;">${rows}</table>`;
    })
    .join("");
}
