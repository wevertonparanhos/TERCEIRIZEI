import { describe, it, expect } from "vitest";
import { formatCnpj, isValidCnpj, parseIntake, summarizeIntake, summaryToNotes, summaryToHtml, expectedFileSlots } from "@/modules/intake/schema";

const socio = { nome: "Maria Souza", estadoCivil: "Solteiro(a)", quotas: "100%", endereco: "Rua A, 10, Belo Horizonte", telefone: "(31) 99999-1111", email: "maria@exemplo.com" };

const abertura = {
  kind: "ABERTURA",
  empresa: {
    indiceCadastral: "123.456.789",
    endereco: "Av. Brasil, 500, sala 2, Contagem/MG",
    metragem: "40 m²",
    razaoSocial1: "Padaria Pão Quente Ltda",
    razaoSocial2: "Pão Quente Comércio Ltda",
    nomeFantasia: "",
    cnaes: "4721-1/02 - Padaria",
    porte: "ME — Microempresa",
    atividadesNoLocal: "Sim",
    capitalSocial: "R$ 10.000,00",
    telefoneComercial: "(31) 3333-4444",
  },
  socios: [socio],
  observacoes: "",
};

describe("CNPJ", () => {
  it("aceita um CNPJ válido, com ou sem máscara", () => {
    expect(isValidCnpj("11.222.333/0001-81")).toBe(true);
    expect(isValidCnpj("11222333000181")).toBe(true);
  });
  it("recusa dígitos errados, tamanho errado e repetidos", () => {
    expect(isValidCnpj("11.222.333/0001-82")).toBe(false);
    expect(isValidCnpj("123")).toBe(false);
    expect(isValidCnpj("11111111111111")).toBe(false);
  });
  it("formata com máscara", () => {
    expect(formatCnpj("11222333000181")).toBe("11.222.333/0001-81");
  });
});

describe("formulário de abertura", () => {
  it("aceita o preenchimento completo (nome fantasia e observações são opcionais)", () => {
    expect(parseIntake(abertura).success).toBe(true);
  });
  it("exige as duas opções de razão social", () => {
    const r = parseIntake({ ...abertura, empresa: { ...abertura.empresa, razaoSocial2: "" } });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error).toContain("Razão social (opção 2)");
  });
  it("exige pelo menos um sócio e dados completos de cada um", () => {
    expect(parseIntake({ ...abertura, socios: [] }).success).toBe(false);
    const r = parseIntake({ ...abertura, socios: [{ ...socio, email: "sem-arroba" }] });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error).toContain("E-mail do sócio");
  });
  it("aceita vários sócios", () => {
    expect(parseIntake({ ...abertura, socios: [socio, { ...socio, nome: "João Lima" }] }).success).toBe(true);
  });
  it("pede um arquivo (RG ou CNH) por sócio", () => {
    const r = parseIntake({ ...abertura, socios: [socio, socio] });
    if (!r.success) throw new Error("deveria validar");
    expect(expectedFileSlots(r.data)).toEqual(["IPTU", "RG ou CNH — sócio 1", "RG ou CNH — sócio 2"]);
  });
});

describe("formulário de alteração", () => {
  const base = { kind: "ALTERACAO", cnpj: "11.222.333/0001-81", tipos: ["ENDERECO"], endereco: { iptu: "99", endereco: "Rua B, 20", area: "30 m²" } };

  it("exige o CNPJ válido e pelo menos um tipo de alteração", () => {
    expect(parseIntake({ ...base, cnpj: "11.222.333/0001-00" }).success).toBe(false);
    expect(parseIntake({ ...base, tipos: [] }).success).toBe(false);
  });
  it("só cobra os campos dos tipos marcados", () => {
    expect(parseIntake(base).success).toBe(true);
    expect(parseIntake({ ...base, endereco: { iptu: "", endereco: "", area: "" } }).success).toBe(false);
    expect(parseIntake({ ...base, tipos: ["QUOTAS"] }).success).toBe(false);
    expect(parseIntake({ ...base, tipos: ["QUOTAS"], novaDistribuicaoQuotas: "50% / 50%" }).success).toBe(true);
  });
  it("objeto social pede CNAEs e novo objeto; e-mail/telefone pede ao menos um dos dois", () => {
    expect(parseIntake({ ...base, tipos: ["OBJETO_SOCIAL"], cnaes: "4721-1/02" }).success).toBe(false);
    expect(parseIntake({ ...base, tipos: ["OBJETO_SOCIAL"], cnaes: "4721-1/02", novoObjetoSocial: "Comércio de pães" }).success).toBe(true);
    expect(parseIntake({ ...base, tipos: ["EMAIL_TELEFONE"] }).success).toBe(false);
    expect(parseIntake({ ...base, tipos: ["EMAIL_TELEFONE"], novoEmail: "novo@exemplo.com" }).success).toBe(true);
    expect(parseIntake({ ...base, tipos: ["EMAIL_TELEFONE"], novoEmail: "ruim" }).success).toBe(false);
  });
  it("quadro societário pede os sócios, e cada um com seu arquivo", () => {
    expect(parseIntake({ ...base, tipos: ["QUADRO_SOCIETARIO"] }).success).toBe(false);
    const r = parseIntake({ ...base, tipos: ["QUADRO_SOCIETARIO"], socios: [socio] });
    if (!r.success) throw new Error("deveria validar");
    expect(expectedFileSlots(r.data)).toEqual(["Contrato social", "RG ou CNH — sócio 1"]);
  });
  it("alteração de endereço pede também o arquivo do IPTU", () => {
    const r = parseIntake(base);
    if (!r.success) throw new Error("deveria validar");
    expect(expectedFileSlots(r.data)).toEqual(["Contrato social", "IPTU"]);
  });
  it("aceita vários tipos ao mesmo tempo", () => {
    const r = parseIntake({ ...base, tipos: ["ENDERECO", "QUOTAS", "DADOS_SOCIOS"], novaDistribuicaoQuotas: "60/40", quaisDadosSocios: "Estado civil do sócio 2" });
    expect(r.success).toBe(true);
  });
});

describe("baixa e tipo", () => {
  const socioBaixa = { nome: "Maria", endereco: "Rua A, 10, BH/MG" };
  it("baixa exige MEI, CNPJ e pelo menos um sócio, seja MEI ou não", () => {
    for (const mei of ["Sim", "Não"]) {
      expect(parseIntake({ kind: "BAIXA", mei, cnpj: "11222333000181", socios: [socioBaixa] }).success).toBe(true);
      expect(parseIntake({ kind: "BAIXA", mei, cnpj: "11222333000181" }).success).toBe(false);
      expect(parseIntake({ kind: "BAIXA", mei, cnpj: "", socios: [socioBaixa] }).success).toBe(false);
    }
    expect(parseIntake({ kind: "BAIXA", cnpj: "11222333000181", socios: [socioBaixa] }).success).toBe(false);
    expect(parseIntake({ kind: "BAIXA", mei: "Sim", cnpj: "11222333000181", socios: [{ nome: "Maria", endereco: "" }] }).success).toBe(false);
  });
  it("baixa pede contrato social e um documento por sócio e resume os sócios", () => {
    const r = parseIntake({ kind: "BAIXA", mei: "Sim", cnpj: "11222333000181", socios: [socioBaixa] });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(expectedFileSlots(r.data)).toEqual(["Contrato social", "Documento — sócio 1"]);
      expect(summarizeIntake(r.data).sections.map((s) => s.heading)).toEqual(["Empresa", "Sócio 1"]);
    }
  });
  it("sem tipo escolhido pede para escolher", () => {
    const r = parseIntake({});
    expect(r.success).toBe(false);
  });
});

describe("renovação de alvarás e solicitações diversas", () => {
  it("renovação exige CNPJ válido e pelo menos um alvará", () => {
    const base = { kind: "RENOVACAO_ALVARA", cnpj: "11222333000181" };
    expect(parseIntake({ ...base, alvaras: ["FUNCIONAMENTO", "SANITARIO"] }).success).toBe(true);
    expect(parseIntake({ ...base, alvaras: [] }).success).toBe(false);
    expect(parseIntake({ ...base, alvaras: ["OUTRO"] }).success).toBe(false);
    expect(parseIntake({ kind: "RENOVACAO_ALVARA", cnpj: "123", alvaras: ["SANITARIO"] }).success).toBe(false);
  });
  it("renovação pede um último alvará por tipo marcado, contrato social, documento dos sócios e CNPJ", () => {
    const r = parseIntake({ kind: "RENOVACAO_ALVARA", cnpj: "11222333000181", alvaras: ["FUNCIONAMENTO", "SANITARIO"] });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(expectedFileSlots(r.data)).toEqual(["Último alvará de funcionamento", "Último alvará sanitário", "Contrato social", "Documento dos sócios", "CNPJ"]);
      const s = summarizeIntake(r.data);
      expect(s.title).toBe("RENOVAÇÃO DE ALVARÁ - CNPJ 11.222.333/0001-81");
      expect(s.sections[0].rows).toContainEqual(["Alvarás a renovar", "Alvará de funcionamento; Alvará sanitário"]);
    }
  });
  it("solicitação diversa exige empresa e descrição", () => {
    expect(parseIntake({ kind: "SOLICITACAO", empresa: "Padaria X", descricao: "Preciso de uma certidão." }).success).toBe(true);
    expect(parseIntake({ kind: "SOLICITACAO", empresa: "", descricao: "Preciso de uma certidão." }).success).toBe(false);
    expect(parseIntake({ kind: "SOLICITACAO", empresa: "Padaria X", descricao: "  " }).success).toBe(false);
  });
  it("solicitação diversa vira tarefa com a descrição nas anotações", () => {
    const r = parseIntake({ kind: "SOLICITACAO", empresa: "Padaria X", descricao: "Preciso de uma certidão." });
    expect(r.success).toBe(true);
    if (r.success) {
      const s = summarizeIntake(r.data);
      expect(s.title).toBe("SOLICITAÇÃO - PADARIA X");
      expect(summaryToNotes(s)).toContain("Preciso de uma certidão.");
    }
  });
});

describe("resumo", () => {
  it("monta título, anotações e e-mail sem deixar passar HTML", () => {
    const r = parseIntake({ ...abertura, observacoes: "Urgente <b>hoje</b>" });
    if (!r.success) throw new Error("deveria validar");
    const summary = summarizeIntake(r.data);
    expect(summary.title).toBe("ABERTURA - PADARIA PÃO QUENTE LTDA");
    const notes = summaryToNotes(summary);
    expect(notes).toContain("• Razão social — opção 2: Pão Quente Comércio Ltda");
    expect(notes).toContain("SÓCIO 1");
    expect(notes).not.toContain("Nome fantasia");
    const html = summaryToHtml(summary);
    expect(html).toContain("&lt;b&gt;hoje&lt;/b&gt;");
    expect(html).not.toContain("<b>hoje</b>");
  });
  it("título da alteração leva o CNPJ formatado", () => {
    const r = parseIntake({ kind: "ALTERACAO", cnpj: "11222333000181", tipos: ["QUOTAS"], novaDistribuicaoQuotas: "50/50" });
    if (!r.success) throw new Error("deveria validar");
    expect(summarizeIntake(r.data).title).toBe("ALTERAÇÃO - CNPJ 11.222.333/0001-81");
  });
});
