"use client";

import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { submitIntakeForm, uploadIntakeFile, finalizeIntake } from "@/modules/intake/actions";
import {
  ALVARA_TIPOS,
  ALVARA_TIPO_LABELS,
  MAX_MULTI_FILES,
  ALTERACAO_TIPOS,
  ALTERACAO_TIPO_LABELS,
  ESTADOS_CIVIS,
  INTAKE_KINDS,
  INTAKE_KIND_LABELS,
  MAX_INTAKE_FILE_BYTES,
  MAX_SOCIOS,
  PORTES,
  SIM_NAO,
  parseIntake,
  type AlteracaoTipo,
  type AlvaraTipo,
  type IntakeKind,
} from "@/modules/intake/schema";

const KIND_HINTS: Record<IntakeKind, string> = {
  ABERTURA: "Para abrir uma empresa nova.",
  ALTERACAO: "Endereço, sócios, quotas, atividades, e-mail e telefone.",
  BAIXA: "Para encerrar uma empresa.",
  RENOVACAO_ALVARA: "Alvará de funcionamento e alvará sanitário.",
  SOLICITACAO: "Qualquer outro pedido: descreva e anexe os documentos.",
};

const ACCEPT = "application/pdf,image/png,image/jpeg,image/webp,.doc,.docx,.xls,.xlsx";
const OK_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];

type SocioState = { nome: string; estadoCivil: string; quotas: string; endereco: string; telefone: string; email: string; file: File | null };
const emptySocio = (): SocioState => ({ nome: "", estadoCivil: "", quotas: "", endereco: "", telefone: "", email: "", file: null });
const emptyEmpresa = {
  indiceCadastral: "",
  endereco: "",
  metragem: "",
  razaoSocial1: "",
  razaoSocial2: "",
  nomeFantasia: "",
  cnaes: "",
  porte: "",
  atividadesNoLocal: "",
  capitalSocial: "",
  telefoneComercial: "",
};

type FileJob = { key: string; slot: "socio" | "contrato" | "alvara" | "cnpj" | "iptu" | "outros"; label: string; file: File };

function checkFile(file: File): string | null {
  if (file.size > MAX_INTAKE_FILE_BYTES) return `"${file.name}" passa de 4 MB. Envie uma versão menor (uma foto menos pesada ou um PDF compactado).`;
  if (!OK_TYPES.includes(file.type)) return `"${file.name}": envie PDF, imagem, Word ou Excel.`;
  return null;
}

function Field({ label, hint, required = true, children, className }: { label: string; hint?: string; required?: boolean; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block space-y-1", className)}>
      <span className="text-sm font-medium text-ink">
        {label}
        {!required && <span className="ml-1 font-normal text-muted-soft">(opcional)</span>}
      </span>
      {children}
      {hint && <span className="block text-xs text-muted-soft">{hint}</span>}
    </label>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-border/70 bg-surface p-5 shadow-sm sm:p-6">
      <h2 className="mb-4 text-base font-bold text-ink">{title}</h2>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function FilePicker({ label, file, onChange }: { label: string; file: File | null; onChange: (f: File | null) => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <div className="space-y-1">
      <span className="text-sm font-medium text-ink">{label}</span>
      <input
        type="file"
        accept={ACCEPT}
        className="block w-full text-sm text-muted file:mr-3 file:rounded-md file:border-0 file:bg-accent-soft file:px-3 file:py-2 file:text-sm file:font-medium file:text-accent"
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          const err = f ? checkFile(f) : null;
          setProblem(err);
          onChange(err ? null : f);
          if (err) e.target.value = "";
        }}
      />
      {file && !problem && <span className="block text-xs text-muted-soft">Selecionado: {file.name}</span>}
      {problem && <span className="block text-xs text-red-600">{problem}</span>}
      <span className="block text-xs text-muted-soft">PDF, foto, Word ou Excel — até 4 MB por arquivo.</span>
    </div>
  );
}

/** Vários arquivos no mesmo campo (documentos dos sócios, documentos da empresa). */
function MultiFilePicker({ label, hint, files, onChange }: { label: string; hint?: string; files: File[]; onChange: (f: File[]) => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <div className="space-y-1">
      <span className="text-sm font-medium text-ink">{label}</span>
      <input
        type="file"
        multiple
        accept={ACCEPT}
        className="block w-full text-sm text-muted file:mr-3 file:rounded-md file:border-0 file:bg-accent-soft file:px-3 file:py-2 file:text-sm file:font-medium file:text-accent"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          const err = picked.map(checkFile).find(Boolean) ?? (files.length + picked.length > MAX_MULTI_FILES ? `No máximo ${MAX_MULTI_FILES} arquivos neste campo.` : null);
          setProblem(err);
          if (!err) onChange([...files, ...picked]);
          e.target.value = "";
        }}
      />
      {files.length > 0 && (
        <ul className="space-y-1 pt-1">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-3 rounded-md bg-surface-alt/60 px-3 py-1.5 text-xs text-ink">
              <span className="truncate">{f.name}</span>
              <button type="button" onClick={() => onChange(files.filter((_, k) => k !== i))} className="shrink-0 font-medium text-red-600 hover:underline">
                Remover
              </button>
            </li>
          ))}
        </ul>
      )}
      {problem && <span className="block text-xs text-red-600">{problem}</span>}
      <span className="block text-xs text-muted-soft">{hint ?? "PDF, foto, Word ou Excel — até 4 MB por arquivo. Você pode escolher vários de uma vez."}</span>
    </div>
  );
}

function SocioFields({
  index,
  value,
  onChange,
  onRemove,
  title,
}: {
  index: number;
  value: SocioState;
  onChange: (v: SocioState) => void;
  onRemove?: () => void;
  title: string;
}) {
  const set = (patch: Partial<SocioState>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-4 rounded-xl border border-border bg-surface-alt/40 p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-ink">
          {title} {index + 1}
        </h3>
        {onRemove && (
          <button type="button" onClick={onRemove} className="text-xs font-medium text-red-600 hover:underline">
            Remover
          </button>
        )}
      </div>
      <Field label="Nome completo">
        <Input value={value.nome} onChange={(e) => set({ nome: e.target.value })} autoComplete="off" />
      </Field>
      <FilePicker label="RG ou CNH (foto ou PDF)" file={value.file} onChange={(file) => set({ file })} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Estado civil">
          <Select value={value.estadoCivil} onChange={(e) => set({ estadoCivil: e.target.value })}>
            <option value="">Escolha…</option>
            {ESTADOS_CIVIS.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Quotas" hint="Ex.: 50% ou 5.000 quotas.">
          <Input value={value.quotas} onChange={(e) => set({ quotas: e.target.value })} />
        </Field>
      </div>
      <Field label="Endereço completo">
        <Input value={value.endereco} onChange={(e) => set({ endereco: e.target.value })} placeholder="Rua, número, complemento, bairro, cidade/UF, CEP" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Telefone">
          <Input value={value.telefone} onChange={(e) => set({ telefone: e.target.value })} inputMode="tel" placeholder="(31) 99999-9999" />
        </Field>
        <Field label="E-mail">
          <Input value={value.email} onChange={(e) => set({ email: e.target.value })} type="email" />
        </Field>
      </div>
    </div>
  );
}

function SociosBlock({ socios, setSocios, title }: { socios: SocioState[]; setSocios: (s: SocioState[]) => void; title: string }) {
  return (
    <div className="space-y-4">
      {socios.map((s, i) => (
        <SocioFields
          key={i}
          index={i}
          title={title}
          value={s}
          onChange={(v) => setSocios(socios.map((x, k) => (k === i ? v : x)))}
          onRemove={socios.length > 1 ? () => setSocios(socios.filter((_, k) => k !== i)) : undefined}
        />
      ))}
      {socios.length < MAX_SOCIOS && (
        <Button type="button" variant="outline" onClick={() => setSocios([...socios, emptySocio()])}>
          + Adicionar mais um sócio
        </Button>
      )}
    </div>
  );
}

type SocioBaixaState = { nome: string; endereco: string; file: File | null };
const emptySocioBaixa = (): SocioBaixaState => ({ nome: "", endereco: "", file: null });

function SociosBaixaBlock({ socios, setSocios }: { socios: SocioBaixaState[]; setSocios: (s: SocioBaixaState[]) => void }) {
  return (
    <div className="space-y-4">
      {socios.map((s, i) => {
        const set = (patch: Partial<SocioBaixaState>) => setSocios(socios.map((x, k) => (k === i ? { ...x, ...patch } : x)));
        return (
          <div key={i} className="space-y-4 rounded-xl border border-border bg-surface-alt/40 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-ink">Sócio {i + 1}</h3>
              {socios.length > 1 && (
                <button type="button" onClick={() => setSocios(socios.filter((_, k) => k !== i))} className="text-xs font-medium text-red-600 hover:underline">
                  Remover
                </button>
              )}
            </div>
            <Field label="Nome completo">
              <Input value={s.nome} onChange={(e) => set({ nome: e.target.value })} autoComplete="off" />
            </Field>
            <FilePicker label="Documento do sócio — RG ou CNH (anexar)" file={s.file} onChange={(file) => set({ file })} />
            <Field label="Endereço completo do sócio">
              <Input value={s.endereco} onChange={(e) => set({ endereco: e.target.value })} placeholder="Rua, número, complemento, bairro, cidade/UF, CEP" />
            </Field>
          </div>
        );
      })}
      {socios.length < MAX_SOCIOS && (
        <Button type="button" variant="outline" onClick={() => setSocios([...socios, emptySocioBaixa()])}>
          + Adicionar mais um sócio
        </Button>
      )}
    </div>
  );
}

export function IntakeForm({ token, clientName }: { token: string; clientName: string }) {
  const topRef = useRef<HTMLDivElement>(null);
  const [kind, setKind] = useState<IntakeKind | null>(null);

  // abertura
  const [empresa, setEmpresa] = useState(emptyEmpresa);
  const [abSocios, setAbSocios] = useState<SocioState[]>([emptySocio()]);
  // alteração / baixa
  const [cnpj, setCnpj] = useState("");
  const [contrato, setContrato] = useState<File | null>(null);
  const [tipos, setTipos] = useState<AlteracaoTipo[]>([]);
  const [end, setEnd] = useState({ iptu: "", endereco: "", area: "" });
  const [altSocios, setAltSocios] = useState<SocioState[]>([emptySocio()]);
  const [quotas, setQuotas] = useState("");
  const [cnaes, setCnaes] = useState("");
  const [objeto, setObjeto] = useState("");
  const [dadosSocios, setDadosSocios] = useState("");
  const [novoEmail, setNovoEmail] = useState("");
  const [novoTelefone, setNovoTelefone] = useState("");
  const [mei, setMei] = useState("");
  // renovação de alvarás
  const [alvaras, setAlvaras] = useState<AlvaraTipo[]>([]);
  const [alvaraFiles, setAlvaraFiles] = useState<Partial<Record<AlvaraTipo, File | null>>>({});
  const [cnpjDoc, setCnpjDoc] = useState<File | null>(null);
  const [iptuFile, setIptuFile] = useState<File | null>(null);
  const [socioDocs, setSocioDocs] = useState<File[]>([]);
  // solicitações diversas
  const [empresaSol, setEmpresaSol] = useState("");
  const [descricao, setDescricao] = useState("");
  const [docsEmpresa, setDocsEmpresa] = useState<File[]>([]);
  const [baixaSocios, setBaixaSocios] = useState<SocioBaixaState[]>([emptySocioBaixa()]);
  const [observacoes, setObservacoes] = useState("");
  const [trap, setTrap] = useState(""); // campo-isca para robôs

  // andamento
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [submission, setSubmission] = useState<{ id: string; protocol: number } | null>(null);
  const [uploaded, setUploaded] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<{ protocol: number } | null>(null);

  const fail = (message: string) => {
    setError(message);
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const sociosPayload = (list: SocioState[]) => list.map(({ file: _file, ...rest }) => rest);

  function buildPayload(): unknown {
    if (kind === "ABERTURA") return { kind, empresa, socios: sociosPayload(abSocios), observacoes };
    if (kind === "RENOVACAO_ALVARA") return { kind, cnpj, alvaras, observacoes };
    if (kind === "SOLICITACAO") return { kind, empresa: empresaSol, descricao, observacoes };
    if (kind === "BAIXA") return { kind, mei, cnpj, socios: baixaSocios.map(({ file: _file, ...rest }) => rest), observacoes };
    if (kind === "ALTERACAO") {
      const has = (t: AlteracaoTipo) => tipos.includes(t);
      return {
        kind,
        cnpj,
        tipos,
        endereco: has("ENDERECO") ? end : undefined,
        socios: has("QUADRO_SOCIETARIO") ? sociosPayload(altSocios) : undefined,
        novaDistribuicaoQuotas: has("QUOTAS") ? quotas : "",
        cnaes: has("OBJETO_SOCIAL") ? cnaes : "",
        novoObjetoSocial: has("OBJETO_SOCIAL") ? objeto : "",
        quaisDadosSocios: has("DADOS_SOCIOS") ? dadosSocios : "",
        novoEmail: has("EMAIL_TELEFONE") ? novoEmail : "",
        novoTelefone: has("EMAIL_TELEFONE") ? novoTelefone : "",
        observacoes,
      };
    }
    return { kind };
  }

  function collectFiles(): { jobs: FileJob[]; missing: string | null } {
    const jobs: FileJob[] = [];
    let missing: string | null = null;
    const addSocios = (list: SocioState[], prefix: string) =>
      list.forEach((s, i) => {
        if (!s.file) missing = missing ?? `Anexe o RG ou a CNH do sócio ${i + 1}${s.nome ? ` (${s.nome})` : ""}.`;
        else jobs.push({ key: `${prefix}-${i}`, slot: "socio", label: `RG ou CNH — ${s.nome || `sócio ${i + 1}`}`, file: s.file });
      });
    const addIptu = () => {
      if (!iptuFile) missing = missing ?? "Anexe o arquivo do IPTU.";
      else jobs.push({ key: "iptu", slot: "iptu", label: "IPTU", file: iptuFile });
    };
    if (kind === "ABERTURA") {
      addIptu();
      addSocios(abSocios, "ab");
    }
    if (kind === "ALTERACAO") {
      if (!contrato) missing = "Anexe o contrato social da empresa.";
      else jobs.push({ key: "contrato", slot: "contrato", label: "Contrato social", file: contrato });
      if (tipos.includes("ENDERECO")) addIptu();
      if (tipos.includes("QUADRO_SOCIETARIO")) addSocios(altSocios, "alt");
    }
    if (kind === "RENOVACAO_ALVARA") {
      for (const a of alvaras) {
        const f = alvaraFiles[a];
        if (!f) missing = missing ?? `Anexe o último ${ALVARA_TIPO_LABELS[a].toLowerCase()}.`;
        else jobs.push({ key: `alvara-${a}`, slot: "alvara", label: `Último ${ALVARA_TIPO_LABELS[a].toLowerCase()}`, file: f });
      }
      if (!contrato) missing = missing ?? "Anexe o contrato social da empresa.";
      else jobs.push({ key: "contrato", slot: "contrato", label: "Contrato social", file: contrato });
      if (socioDocs.length === 0) missing = missing ?? "Anexe o documento dos sócios.";
      socioDocs.forEach((f, i) => jobs.push({ key: `rsocio-${i}`, slot: "socio", label: `Documento dos sócios (${i + 1})`, file: f }));
      if (!cnpjDoc) missing = missing ?? "Anexe o CNPJ da empresa.";
      else jobs.push({ key: "cnpjdoc", slot: "cnpj", label: "CNPJ", file: cnpjDoc });
    }
    if (kind === "SOLICITACAO") docsEmpresa.forEach((f, i) => jobs.push({ key: `sol-${i}`, slot: "outros", label: `Documento da empresa — ${f.name}`.slice(0, 120), file: f }));
    if (kind === "BAIXA") {
      if (!contrato) missing = "Anexe o contrato social da empresa.";
      else jobs.push({ key: "contrato", slot: "contrato", label: "Contrato social", file: contrato });
      baixaSocios.forEach((s, i) => {
        if (!s.file) missing = missing ?? `Anexe o documento do sócio ${i + 1}${s.nome ? ` (${s.nome})` : ""}.`;
        else jobs.push({ key: `baixa-${i}`, slot: "socio", label: `Documento — ${s.nome || `sócio ${i + 1}`}`, file: s.file });
      });
    }
    return { jobs, missing };
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !kind) return;
    setError(null);

    const parsed = parseIntake(buildPayload());
    if (!parsed.success) return fail(parsed.error);
    const { jobs, missing } = collectFiles();
    if (missing) return fail(missing);

    setBusy(true);
    try {
      let current = submission;
      if (!current) {
        setProgress("Enviando os dados…");
        const res = await submitIntakeForm(token, buildPayload(), trap);
        if (!res.ok) return fail(res.error);
        current = { id: res.submissionId, protocol: res.protocol };
        setSubmission(current);
      }

      const sent = new Set(uploaded);
      let n = 0;
      for (const job of jobs) {
        n++;
        if (sent.has(job.key)) continue;
        setProgress(`Enviando arquivo ${n} de ${jobs.length}…`);
        const fd = new FormData();
        fd.set("file", job.file);
        fd.set("slot", job.slot);
        fd.set("label", job.label);
        const up = await uploadIntakeFile(token, current.id, fd);
        if (!up.ok) {
          setUploaded(sent);
          return fail(`Seus dados já foram recebidos, mas um arquivo não subiu: ${up.error} Corrija e toque em "Enviar" de novo — só o que faltou será reenviado.`);
        }
        sent.add(job.key);
      }
      setUploaded(sent);

      setProgress("Finalizando…");
      const fin = await finalizeIntake(token, current.id);
      if (!fin.ok) return fail(fin.error);
      setDone({ protocol: current.protocol });
      topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch {
      fail("Não foi possível enviar agora. Confira sua conexão e tente de novo.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  if (done) {
    return (
      <div ref={topRef} className="rounded-2xl border border-border/70 bg-surface p-8 text-center shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-2xl text-emerald-700">✓</div>
        <h2 className="mt-4 text-xl font-bold text-ink">Formulário enviado!</h2>
        <p className="mt-2 text-sm text-muted">
          Recebemos os seus dados e eles já foram encaminhados para {clientName}. Se precisarmos de algo mais, entraremos em contato.
        </p>
        {done.protocol > 0 && <p className="mt-4 text-sm text-ink">Número do pedido: <b>#{done.protocol}</b></p>}
      </div>
    );
  }

  const toggleTipo = (t: AlteracaoTipo) => setTipos((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
  const setEmp = (patch: Partial<typeof emptyEmpresa>) => setEmpresa((cur) => ({ ...cur, ...patch }));

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      <div ref={topRef} />
      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
          {error}
        </div>
      )}

      <Card title="O que você precisa?">
        <div className="grid gap-3 sm:grid-cols-3">
          {INTAKE_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              disabled={!!submission}
              onClick={() => {
                setKind(k);
                setError(null);
              }}
              className={cn(
                "rounded-xl border p-4 text-left transition-colors disabled:opacity-60",
                kind === k ? "border-accent bg-accent-soft ring-2 ring-accent" : "border-border bg-surface hover:bg-surface-alt"
              )}
            >
              <span className="block text-sm font-bold text-ink">{INTAKE_KIND_LABELS[k]}</span>
              <span className="mt-1 block text-xs text-muted">{KIND_HINTS[k]}</span>
            </button>
          ))}
        </div>
      </Card>

      {kind === "ABERTURA" && (
        <>
          <Card title="Dados da empresa">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Índice cadastral (IPTU)">
                <Input value={empresa.indiceCadastral} onChange={(e) => setEmp({ indiceCadastral: e.target.value })} />
              </Field>
              <Field label="Metragem utilizada" hint="Área do imóvel que será usada pela empresa.">
                <Input value={empresa.metragem} onChange={(e) => setEmp({ metragem: e.target.value })} placeholder="Ex.: 40 m²" />
              </Field>
            </div>
            <FilePicker label="IPTU do imóvel (anexar)" file={iptuFile} onChange={setIptuFile} />
            <Field label="Endereço completo">
              <Input value={empresa.endereco} onChange={(e) => setEmp({ endereco: e.target.value })} placeholder="Rua, número, sala, bairro, cidade/UF, CEP" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Razão social — opção 1">
                <Input value={empresa.razaoSocial1} onChange={(e) => setEmp({ razaoSocial1: e.target.value })} />
              </Field>
              <Field label="Razão social — opção 2" hint="Caso a primeira já esteja em uso.">
                <Input value={empresa.razaoSocial2} onChange={(e) => setEmp({ razaoSocial2: e.target.value })} />
              </Field>
            </div>
            <Field label="Nome fantasia" required={false}>
              <Input value={empresa.nomeFantasia} onChange={(e) => setEmp({ nomeFantasia: e.target.value })} />
            </Field>
            <Field label="CNAEs / objeto social" hint="Informe os códigos CNAE ou descreva as atividades da empresa.">
              <Textarea rows={3} value={empresa.cnaes} onChange={(e) => setEmp({ cnaes: e.target.value })} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Porte desejado">
                <Select value={empresa.porte} onChange={(e) => setEmp({ porte: e.target.value })}>
                  <option value="">Escolha…</option>
                  {PORTES.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="As atividades serão exercidas no local?">
                <Select value={empresa.atividadesNoLocal} onChange={(e) => setEmp({ atividadesNoLocal: e.target.value })}>
                  <option value="">Escolha…</option>
                  {SIM_NAO.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Capital social">
                <Input value={empresa.capitalSocial} onChange={(e) => setEmp({ capitalSocial: e.target.value })} placeholder="R$ 10.000,00" />
              </Field>
              <Field label="Telefone comercial">
                <Input value={empresa.telefoneComercial} onChange={(e) => setEmp({ telefoneComercial: e.target.value })} inputMode="tel" placeholder="(31) 3333-4444" />
              </Field>
            </div>
          </Card>
          <Card title="Dados dos sócios">
            <SociosBlock socios={abSocios} setSocios={setAbSocios} title="Sócio" />
          </Card>
        </>
      )}

      {(kind === "ALTERACAO" || kind === "BAIXA") && (
        <Card title="Dados da empresa">
          <Field label="CNPJ da empresa">
            <Input value={cnpj} onChange={(e) => setCnpj(e.target.value)} inputMode="numeric" placeholder="00.000.000/0000-00" />
          </Field>
          {kind === "BAIXA" && (
            <Field label="A empresa é MEI?">
              <Select value={mei} onChange={(e) => setMei(e.target.value)}>
                <option value="">Escolha…</option>
                {SIM_NAO.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {(kind === "ALTERACAO" || kind === "BAIXA") && <FilePicker label="Contrato social (anexar)" file={contrato} onChange={setContrato} />}
        </Card>
      )}

      {kind === "BAIXA" && (
        <Card title="Dados dos sócios">
          <SociosBaixaBlock socios={baixaSocios} setSocios={setBaixaSocios} />
        </Card>
      )}

      {kind === "RENOVACAO_ALVARA" && (
        <>
          <Card title="Dados da empresa">
            <Field label="CNPJ da empresa">
              <Input value={cnpj} onChange={(e) => setCnpj(e.target.value)} inputMode="numeric" placeholder="00.000.000/0000-00" />
            </Field>
          </Card>
          <Card title="Quais alvarás você quer renovar?">
            <p className="-mt-2 text-xs text-muted-soft">Marque um ou os dois.</p>
            <div className="space-y-2">
              {ALVARA_TIPOS.map((a) => (
                <label key={a} className={cn("flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm", alvaras.includes(a) ? "border-accent bg-accent-soft" : "border-border bg-surface")}>
                  <input
                    type="checkbox"
                    checked={alvaras.includes(a)}
                    onChange={() => setAlvaras((cur) => (cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a]))}
                    className="h-4 w-4 accent-[rgb(var(--color-accent))]"
                  />
                  <span className="font-medium text-ink">{ALVARA_TIPO_LABELS[a]}</span>
                </label>
              ))}
            </div>
          </Card>
          {alvaras.length > 0 && (
            <Card title="Documentos para a renovação">
              {alvaras.map((a) => (
                <FilePicker key={a} label={`Último ${ALVARA_TIPO_LABELS[a].toLowerCase()} (anexar)`} file={alvaraFiles[a] ?? null} onChange={(f) => setAlvaraFiles((cur) => ({ ...cur, [a]: f }))} />
              ))}
              <FilePicker label="Contrato social (anexar)" file={contrato} onChange={setContrato} />
              <MultiFilePicker label="Documento dos sócios — RG ou CNH (anexar)" files={socioDocs} onChange={setSocioDocs} />
              <FilePicker label="CNPJ — cartão ou comprovante de inscrição (anexar)" file={cnpjDoc} onChange={setCnpjDoc} />
            </Card>
          )}
        </>
      )}

      {kind === "SOLICITACAO" && (
        <Card title="Sua solicitação">
          <Field label="CNPJ ou nome da empresa">
            <Input value={empresaSol} onChange={(e) => setEmpresaSol(e.target.value)} />
          </Field>
          <Field label="Descreva a solicitação" hint="Explique o que você precisa com o máximo de detalhes.">
            <Textarea rows={5} value={descricao} onChange={(e) => setDescricao(e.target.value)} />
          </Field>
          <MultiFilePicker label="Documentos da empresa (anexar)" files={docsEmpresa} onChange={setDocsEmpresa} hint="Inclua aqui os documentos da empresa que ajudem no pedido. PDF, foto, Word ou Excel — até 4 MB por arquivo." />
        </Card>
      )}

      {kind === "ALTERACAO" && (
        <>
          <Card title="Quais alterações você deseja?">
            <p className="-mt-2 text-xs text-muted-soft">Marque quantas precisar.</p>
            <div className="space-y-2">
              {ALTERACAO_TIPOS.map((t) => (
                <label key={t} className={cn("flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm", tipos.includes(t) ? "border-accent bg-accent-soft" : "border-border bg-surface")}>
                  <input type="checkbox" checked={tipos.includes(t)} onChange={() => toggleTipo(t)} className="h-4 w-4 accent-[rgb(var(--color-accent))]" />
                  <span className="font-medium text-ink">{ALTERACAO_TIPO_LABELS[t]}</span>
                </label>
              ))}
            </div>
          </Card>

          {tipos.includes("ENDERECO") && (
            <Card title="Alteração de endereço">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="IPTU">
                  <Input value={end.iptu} onChange={(e) => setEnd({ ...end, iptu: e.target.value })} />
                </Field>
                <Field label="Área utilizada">
                  <Input value={end.area} onChange={(e) => setEnd({ ...end, area: e.target.value })} placeholder="Ex.: 40 m²" />
                </Field>
              </div>
              <FilePicker label="IPTU do imóvel (anexar)" file={iptuFile} onChange={setIptuFile} />
              <Field label="Endereço completo">
                <Input value={end.endereco} onChange={(e) => setEnd({ ...end, endereco: e.target.value })} placeholder="Rua, número, sala, bairro, cidade/UF, CEP" />
              </Field>
            </Card>
          )}

          {tipos.includes("QUADRO_SOCIETARIO") && (
            <Card title="Alteração de quadro societário — dados dos sócios">
              <SociosBlock socios={altSocios} setSocios={setAltSocios} title="Sócio" />
            </Card>
          )}

          {tipos.includes("QUOTAS") && (
            <Card title="Alteração de quotas">
              <Field label="Nova distribuição de quotas">
                <Textarea rows={3} value={quotas} onChange={(e) => setQuotas(e.target.value)} placeholder="Ex.: Maria 60% e João 40%" />
              </Field>
            </Card>
          )}

          {tipos.includes("OBJETO_SOCIAL") && (
            <Card title="Alteração de objeto social e atividades">
              <Field label="CNAEs desejados">
                <Textarea rows={2} value={cnaes} onChange={(e) => setCnaes(e.target.value)} />
              </Field>
              <Field label="Novo objeto social">
                <Textarea rows={3} value={objeto} onChange={(e) => setObjeto(e.target.value)} />
              </Field>
            </Card>
          )}

          {tipos.includes("DADOS_SOCIOS") && (
            <Card title="Alteração de dados dos sócios">
              <Field label="Quais dados serão alterados?" hint="Diga de qual sócio e o que muda (nome, estado civil, endereço, documento…).">
                <Textarea rows={3} value={dadosSocios} onChange={(e) => setDadosSocios(e.target.value)} />
              </Field>
            </Card>
          )}

          {tipos.includes("EMAIL_TELEFONE") && (
            <Card title="Alteração de e-mail e telefone">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Novo e-mail" required={false}>
                  <Input type="email" value={novoEmail} onChange={(e) => setNovoEmail(e.target.value)} />
                </Field>
                <Field label="Novo telefone" required={false}>
                  <Input inputMode="tel" value={novoTelefone} onChange={(e) => setNovoTelefone(e.target.value)} placeholder="(31) 99999-9999" />
                </Field>
              </div>
              <p className="text-xs text-muted-soft">Informe o novo e-mail, o novo telefone ou os dois.</p>
            </Card>
          )}
        </>
      )}

      {kind && (
        <>
          <Card title="Observações">
            <Field label="Algo mais que a gente precise saber?" required={false}>
              <Textarea rows={3} value={observacoes} onChange={(e) => setObservacoes(e.target.value)} />
            </Field>
          </Card>

          {/* campo-isca: invisível para pessoas; se vier preenchido, o envio é descartado */}
          <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
            <label>
              Não preencha este campo
              <input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
            </label>
          </div>

          <div className="space-y-2">
            <Button type="submit" disabled={busy} className="h-12 w-full text-base">
              {busy ? progress ?? "Enviando…" : submission ? "Enviar de novo os arquivos que faltam" : "Enviar formulário"}
            </Button>
            <p className="text-center text-xs text-muted-soft">
              Os dados enviados são protegidos pela Lei Geral de Proteção de Dados (LGPD, Lei nº 13.709/2018) e usados somente para atender a este pedido.
            </p>
          </div>
        </>
      )}
    </form>
  );
}
