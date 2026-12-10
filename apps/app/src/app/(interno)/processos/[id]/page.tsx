import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@terceirizei/db";
import { getCurrentUser } from "@/lib/rbac";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { WhatsAppLink } from "@/components/whatsapp-link";
import {
  LayoutList,
  MessageSquare,
  Wallet,
  AlertTriangle,
  ListChecks,
  PackageCheck,
  Building2,
  ChevronLeft,
} from "lucide-react";
import {
  hasUnreadClientComment,
  getProcessPaymentSummary,
  isPresenceActive,
  PAYMENT_STATUS_LABELS,
  serviceTypeLabel,
} from "@/modules/processes/labels";
import { ProcessSections } from "@/modules/processes/process-sections";
import {
  ProcessFieldsProvider,
  PropertiesCard,
  NotesCard,
  DetailsSummary,
  ScheduleCard,
  PortalToggleButton,
  SaveIndicator,
  CopyLinkButton,
} from "@/modules/processes/process-fields";
import { Checklist } from "@/modules/processes/checklist";
import { ProcessComments } from "@/modules/processes/process-comments";
import { MarkCommentsRead } from "@/modules/processes/mark-comments-read";
import { Impediments } from "@/modules/processes/impediments";
import { Installments } from "@/modules/processes/installments";
import { ProcessPresence } from "@/modules/processes/process-presence";
import { RemindersCard } from "@/modules/reminders/reminders-card";
import { brtDay, reminderTiming } from "@/modules/reminders/logic";
import { completeReminder, createReminder, deleteReminder, snoozeReminder } from "@/modules/reminders/actions";
import { EditableTitle } from "@/modules/processes/editable-title";
import { DocumentList } from "@/modules/documents/document-list";
import { DocumentRequests } from "@/modules/documents/document-requests";
import { Deliverables } from "@/modules/processes/deliverables";
import { ClientInfoTab } from "@/modules/processes/client-info";
import { ArchiveButton } from "@/modules/processes/archive-button";
import { DeleteTaskButton } from "@/modules/processes/delete-button";
import {
  updateProcess,
  updateProcessStage,
  addChecklistItem,
  toggleChecklistItem,
  deleteChecklistItem,
  addProcessComment,
  setCommentClientVisible,
  deleteProcessComment,
  setProcessServiceTypes,
  setProcessStartDate,
  setProcessClient,
  renameProcess,
  createCategory,
  setProcessValue,
  updateInstallment,
  setProcessPaymentStatus,
  setNextPaymentDate,
  markCommentsRead,
  addInstallment,
  markInstallmentPaid,
  deleteInstallment,
  addImpediment,
  resolveImpediment,
  reopenImpediment,
  markPresence,
  clearPresence,
  addDeliverable,
  deleteDeliverable,
  setProcessArchived,
  deleteProcess,
} from "@/modules/processes/actions";
import {
  uploadNewDocument,
  uploadNewVersion,
  requestDocument,
  markRequestReceived,
  cancelRequest,
  requestDocumentApproval,
  deleteDocument,
} from "@/modules/documents/actions";

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const isoDay = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

// Ordem das partes na página única: Atividade logo depois de Detalhes (pedido do usuário), depois o resto.
const TAB_ORDER = ["detalhes", "atividade", "checklist", "financeiro", "impedimentos", "entregas", "cliente"];
const sortTabs = <T extends { key: string }>(tabs: T[]): T[] =>
  [...tabs].sort((a, b) => TAB_ORDER.indexOf(a.key) - TAB_ORDER.indexOf(b.key));

export default async function ProcessoDetalhePage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { tab?: string };
}) {
  const user = await getCurrentUser();
  if (!user) return null;
  if (!["ADMIN", "GESTOR", "OPERACIONAL", "FINANCEIRO"].includes(user.role)) redirect("/");

  const process = await prisma.process.findFirst({
    where: { id: params.id, tenantId: user.tenantId },
    include: {
      client: {
        select: {
          id: true,
          name: true,
          fantasyName: true,
          type: true,
          doc: true,
          email: true,
          phone: true,
          whatsapp: true,
          address: true,
          city: true,
          state: true,
          contacts: { orderBy: { createdAt: "asc" }, select: { id: true, name: true, role: true, email: true, phone: true } },
          contactName: true,
          notes: true,
        },
      },
      company: {
        select: { id: true, razaoSocial: true, nomeFantasia: true, cnpj: true, address: true, city: true, state: true },
      },
      serviceType: { select: { name: true } },
      serviceTypeTags: { select: { serviceTypeId: true, serviceType: { select: { name: true } } } },
      assignees: { select: { userId: true } },
      stage: { select: { label: true, color: true } },
      checklist: { orderBy: { createdAt: "asc" } },
      stageHistory: {
        orderBy: { changedAt: "asc" },
        include: { fromStage: { select: { label: true } }, toStage: { select: { label: true } } },
      },
      documents: {
        orderBy: { createdAt: "desc" },
        include: { uploadedBy: { select: { name: true, role: { select: { name: true } } } }, versions: true },
      },
      documentRequests: { orderBy: { createdAt: "desc" } },
      comments: {
        orderBy: { createdAt: "asc" },
        include: {
          author: { select: { name: true, role: { select: { name: true } } } },
          mentions: { include: { mentionedUser: { select: { name: true } } } },
        },
      },
      commentReads: { where: { userId: user.id }, select: { lastReadAt: true } },
      impediments: {
        orderBy: { createdAt: "desc" },
        include: { createdBy: { select: { name: true } }, resolvedBy: { select: { name: true } } },
      },
      installments: { orderBy: { position: "asc" } },
      presence: { include: { user: { select: { id: true, name: true } } } },
      reminders: { where: { doneAt: null }, orderBy: [{ remindOn: "asc" }, { createdAt: "asc" }], include: { createdBy: { select: { name: true } } } },
      deliverables: {
        orderBy: { createdAt: "desc" },
        include: { document: { select: { id: true, name: true } } },
      },
    },
  });

  if (!process) notFound();
  const isAssignedToMe = process.assignees.some((a) => a.userId === user.id);
  // Ser mencionado num comentário dá acesso de leitura ao processo mesmo sem
  // ser responsável — senão a notificação de menção levaria a um redirect.
  const isMentionedHere = process.comments.some((c) => c.mentions.some((m) => m.mentionedUserId === user.id));
  if (user.role === "OPERACIONAL" && !isAssignedToMe && !isMentionedHere) redirect("/processos");

  const canWrite = user.role === "ADMIN" || user.role === "GESTOR" || (user.role === "OPERACIONAL" && isAssignedToMe);

  const lastClientCommentAt = [...process.comments]
    .reverse()
    .find((c) => c.author.role.name === "CLIENTE")?.createdAt;
  const hasUnreadComment = hasUnreadClientComment(
    lastClientCommentAt ?? null,
    process.commentReads[0]?.lastReadAt ?? null
  );
  const hasUnreadMention = process.comments.some((c) =>
    c.mentions.some((m) => m.mentionedUserId === user.id && !m.readAt)
  );
  const hasOpenImpediment = process.impediments.some((i) => !i.resolvedAt);

  // Tipos de solicitação da tarefa: o principal primeiro, depois os outros.
  const taskTypeIds = [process.serviceTypeId, ...process.serviceTypeTags.map((t) => t.serviceTypeId).filter((id) => id !== process.serviceTypeId)];

  const [staff, stageUsers, stages, categories] = await Promise.all([
    prisma.user.findMany({
      where: { tenantId: user.tenantId, role: { name: { in: ["ADMIN", "GESTOR", "OPERACIONAL"] } }, active: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.user.findMany({
      where: { id: { in: process.stageHistory.map((s) => s.userId).filter((id): id is string => !!id) } },
      select: { id: true, name: true },
    }),
    prisma.kanbanStage.findMany({
      where: { tenantId: user.tenantId, workspaceId: process.workspaceId },
      orderBy: { position: "asc" },
      select: { id: true, label: true, color: true },
    }),
    prisma.serviceType.findMany({
      // Tipos de solicitação da área de trabalho da tarefa (mais os que ela já tem, mesmo desativados).
      where: { tenantId: user.tenantId, workspaceId: process.workspaceId, OR: [{ active: true }, { id: { in: taskTypeIds } }] },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);
  const userNameById = new Map(stageUsers.map((u) => [u.id, u.name]));
  // Trocar o cliente da tarefa (Vínculos): só administrador/gestor; lista os clientes ativos e o atual.
  const isManager = user.role === "ADMIN" || user.role === "GESTOR";
  const clientOptions = isManager
    ? await prisma.client.findMany({
        where: { tenantId: user.tenantId, OR: [{ status: "ativo" }, { id: process.clientId }] },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      })
    : undefined;

  const paymentSummary = getProcessPaymentSummary(
    process.installments.map((i) => ({ value: Number(i.value), paymentDueDate: i.paymentDueDate, paidAt: i.paidAt }))
  );
  const paidTotal = process.installments.filter((i) => i.paidAt).reduce((s, i) => s + Number(i.value), 0);
  // Mesma regra do servidor: a primeira parcela em aberto, pela data (sem data por último).
  const nextOpenInstallment = process.installments
    .filter((i) => !i.paidAt)
    .sort((a, b) => (a.paymentDueDate?.getTime() ?? Infinity) - (b.paymentDueDate?.getTime() ?? Infinity) || a.position - b.position)[0];

  const activePresenceUsers = process.presence
    .filter((p) => isPresenceActive(p.lastSeenAt))
    .map((p) => ({ id: p.user.id, name: p.user.name }));

  const detailsTab = (
    <div className="space-y-4">
      <DetailsSummary createdAt={process.createdAt.toISOString()} stages={stages} totalValue={paymentSummary.totalValue} paidValue={paidTotal} />
      <NotesCard />
      <PropertiesCard
        stages={stages}
        staff={staff}
        client={{ id: process.client.id, name: process.client.name }}
        categoryIds={taskTypeIds}
        categories={categories}
        setCategories={setProcessServiceTypes.bind(null, process.id)}
        newCategory={createCategory}
        workspaceId={process.workspaceId}
        clients={clientOptions}
        setClient={isManager ? setProcessClient.bind(null, process.id) : undefined}
        finance={{
          total: paymentSummary.totalValue,
          installmentCount: process.installments.length,
          status: paymentSummary.status === "SEM_PAGAMENTO" ? "NONE" : paymentSummary.status,
          nextDate: nextOpenInstallment?.paymentDueDate ? isoDay(nextOpenInstallment.paymentDueDate) : "",
          hasOpen: !!nextOpenInstallment,
          setValue: setProcessValue.bind(null, process.id),
          setPaid: setProcessPaymentStatus.bind(null, process.id),
          setNextDate: setNextPaymentDate.bind(null, process.id),
        }}
      />
    </div>
  );

  return (
    <ProcessFieldsProvider
      processId={process.id}
      readOnly={!canWrite}
      initialStageId={process.stageId}
      updateProcess={updateProcess}
      updateStage={updateProcessStage}
      initial={{
        assigneeIds: process.assignees.map((a) => a.userId),
        priority: process.priority,
        dueAt: isoDay(process.dueAt),
        plannedStartAt: isoDay(process.plannedStartAt),
        actualStartAt: isoDay(process.actualStartAt),
        actualCompletionAt: isoDay(process.actualCompletionAt),
        plannedDeliveryAt: isoDay(process.plannedDeliveryAt),
        actualDeliveryAt: isoDay(process.actualDeliveryAt),
        visibleInPortal: process.visibleInPortal,
        notes: process.notes ?? "",
      }}
    >
      <div className="mx-auto max-w-7xl space-y-4 p-4 sm:p-8">
        <MarkCommentsRead processId={process.id} markCommentsRead={markCommentsRead} />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <nav className="flex min-w-0 items-center gap-1 text-sm text-muted">
            <Link href="/processos" className="inline-flex items-center gap-1 hover:text-ink">
              <ChevronLeft className="h-4 w-4" />
              Voltar
            </Link>
            <span className="text-muted-soft">/</span>
            <span className="truncate text-ink">{process.description}</span>
          </nav>
          <div className="flex items-center gap-2">
            <SaveIndicator />
            <WhatsAppLink
              phone={process.client.whatsapp || process.client.phone}
              message={`Olá! Sobre a tarefa #${process.number} (${serviceTypeLabel(process.serviceType.name, process.serviceTypeTags.map((t) => t.serviceType.name))})...`}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              WhatsApp
            </WhatsAppLink>
            <CopyLinkButton />
            {canWrite && <ArchiveButton processId={process.id} archived={!!process.archivedAt} setArchived={setProcessArchived} />}
            {(user.role === "ADMIN" || user.role === "GESTOR") && (
              <DeleteTaskButton processId={process.id} number={process.number} title={process.description} deleteTask={deleteProcess} />
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <EditableTitle title={process.description} canEdit={canWrite} rename={renameProcess.bind(null, process.id)} />
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
              <span className="font-mono">#{process.number}</span>
              <span>· {process.client.name}</span>
              <span>· aberta em {process.createdAt.toLocaleDateString("pt-BR")}</span>
              {process.archivedAt && <Badge variant="neutral">Arquivada</Badge>}
              {process.requestedByClient && <Badge variant="info">Solicitada pelo cliente</Badge>}
            </p>
          </div>
          <PortalToggleButton />
        </div>

        {/* "Estou aqui" no início da tarefa: liga sozinho ao abrir (para quem pode mexer nela) e desliga ao sair. */}
        {user.role !== "FINANCEIRO" && (
          <ProcessPresence
            variant="bar"
            autoStart={canWrite}
            processId={process.id}
            currentUserId={user.id}
            activeUsers={activePresenceUsers}
            markPresence={markPresence}
            clearPresence={clearPresence}
          />
        )}

        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0">
            <ProcessSections
              initialKey={searchParams.tab}
              sections={sortTabs([
                {
                  key: "detalhes",
                  label: "Detalhes",
                  icon: <LayoutList className="h-4 w-4" />,
                  content: detailsTab,
                  bare: true,
                },
                {
                  key: "checklist",
                  label: "Checklist",
                  icon: <ListChecks className="h-4 w-4" />,
                  content: (
                    <Checklist
                      processId={process.id}
                      canWrite={canWrite}
                      items={process.checklist}
                      addItem={addChecklistItem}
                      toggleItem={toggleChecklistItem}
                      deleteItem={deleteChecklistItem}
                    />
                  ),
                },
                {
                  key: "impedimentos",
                  label: "Impedimentos",
                  icon: <AlertTriangle className="h-4 w-4" />,
                  badge: hasOpenImpediment,
                  content: (
                    <Impediments
                      processId={process.id}
                      canWrite={canWrite}
                      impediments={process.impediments.map((i) => ({
                        id: i.id,
                        title: i.title,
                        createdAt: i.createdAt.toISOString(),
                        createdByName: i.createdBy.name,
                        resolvedAt: i.resolvedAt ? i.resolvedAt.toISOString() : null,
                        resolvedByName: i.resolvedBy?.name ?? null,
                      }))}
                      addImpediment={addImpediment}
                      resolveImpediment={resolveImpediment}
                      reopenImpediment={reopenImpediment}
                    />
                  ),
                },
                ...(user.role !== "FINANCEIRO"
                  ? [
                      {
                        key: "entregas",
                        label: "Entregas",
                        icon: <PackageCheck className="h-4 w-4" />,
                        content: (
                          <div className="space-y-8">
                            <Deliverables
                              processId={process.id}
                              canWrite={canWrite}
                              canRespond={false}
                              deliverables={process.deliverables.map((d) => ({
                                id: d.id,
                                type: d.type,
                                title: d.title,
                                content: d.content,
                                url: d.url,
                                documentId: d.documentId,
                                documentName: d.document?.name ?? null,
                                approvalStatus: d.approvalStatus,
                                approvalNote: d.approvalNote,
                                createdAt: d.createdAt.toISOString(),
                              }))}
                              availableDocuments={process.documents.map((doc) => ({ id: doc.id, name: doc.name }))}
                              addDeliverable={addDeliverable}
                              deleteDeliverable={deleteDeliverable}
                            />
                            <div className="space-y-6 border-t border-border pt-6">
                              <h3 className="text-sm font-semibold text-ink">Documentos e arquivos</h3>
                              <DocumentList
                                clientId={process.clientId}
                                processId={process.id}
                                canWrite={canWrite}
                                documents={process.documents.map((d) => {
                                  const latest = d.versions.find((v) => v.version === d.currentVersion) ?? d.versions[0];
                                  return {
                                    id: d.id,
                                    name: d.name,
                                    category: d.category,
                                    currentVersion: d.currentVersion,
                                    uploadedByName: d.uploadedBy.name,
                                    uploadedByIsClient: d.uploadedBy.role.name === "CLIENTE",
                                    createdAt: d.createdAt.toISOString(),
                                    latestFileName: latest?.fileName ?? "",
                                    latestSizeBytes: latest?.sizeBytes ?? 0,
                                    approvalStatus: d.approvalStatus,
                                    approvalNote: d.approvalNote,
                                  };
                                })}
                                requestApproval={requestDocumentApproval}
                                openRequests={process.documentRequests
                                  .filter((r) => r.status === "PENDENTE")
                                  .map((r) => ({ id: r.id, label: r.label }))}
                                uploadNewDocument={uploadNewDocument}
                                uploadNewVersion={uploadNewVersion}
                                deleteDocument={deleteDocument}
                              />
                              <DocumentRequests
                                clientId={process.clientId}
                                processId={process.id}
                                canWrite={canWrite}
                                requests={process.documentRequests.map((r) => ({
                                  id: r.id,
                                  label: r.label,
                                  deadline: r.deadline ? r.deadline.toISOString() : null,
                                  status: r.status,
                                }))}
                                requestDocument={requestDocument}
                                markRequestReceived={markRequestReceived}
                                cancelRequest={cancelRequest}
                              />
                            </div>
                          </div>
                        ),
                      },
                    ]
                  : []),
                {
                  key: "financeiro",
                  label: "Financeiro",
                  icon: <Wallet className="h-4 w-4" />,
                  badge: paymentSummary.status === "ATRASADO",
                  content: (
                    <div className="space-y-5">
                      {paymentSummary.totalValue > 0 && (
                        <div className="space-y-2 rounded-2xl border border-border/70 bg-surface-alt p-4">
                          <div className="flex items-baseline justify-between text-sm">
                            <span className="font-semibold text-ink">Progresso</span>
                            <span className="font-mono text-ink">
                              {currency.format(paidTotal)} <span className="text-muted-soft">de</span>{" "}
                              {currency.format(paymentSummary.totalValue)}
                            </span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-border">
                            <div
                              className="h-full rounded-full bg-emerald-500"
                              style={{ width: `${Math.min(100, Math.round((paidTotal / paymentSummary.totalValue) * 100))}%` }}
                            />
                          </div>
                          <p className="text-xs text-muted">
                            {paymentSummary.paidCount} de {paymentSummary.totalCount} efetuado(s)
                            {paidTotal >= paymentSummary.totalValue
                              ? " · ✓ Pago integralmente"
                              : ` · Faltam ${currency.format(paymentSummary.totalValue - paidTotal)}`}
                          </p>
                        </div>
                      )}
                      <Installments
                        processId={process.id}
                        canWrite={canWrite}
                        installments={process.installments.map((i) => ({
                          id: i.id,
                          position: i.position,
                          value: Number(i.value),
                          title: i.title,
                          notes: i.notes,
                          paymentDueDate: i.paymentDueDate ? i.paymentDueDate.toISOString() : null,
                          paidAt: i.paidAt ? i.paidAt.toISOString() : null,
                        }))}
                        addInstallment={addInstallment}
                        markInstallmentPaid={markInstallmentPaid}
                        deleteInstallment={deleteInstallment}
                        updateInstallment={updateInstallment}
                      />
                    </div>
                  ),
                },
                {
                  key: "atividade",
                  label: "Atividade",
                  icon: <MessageSquare className="h-4 w-4" />,
                  badge: hasUnreadComment || hasUnreadMention,
                  content: (
                    <div className="space-y-8">
                      <ProcessComments
                        processId={process.id}
                        comments={process.comments.map((c) => ({
                          id: c.id,
                          body: c.body,
                          createdAt: c.createdAt.toISOString(),
                          authorName: c.author.name,
                          authorIsClient: c.author.role.name === "CLIENTE",
                          mentionedNames: c.mentions.map((m) => m.mentionedUser.name),
                          clientVisible: c.clientVisible,
                          canDelete: user.role === "ADMIN" || user.role === "GESTOR" || c.authorId === user.id,
                        }))}
                        deleteComment={deleteProcessComment}
                        mentionable={staff}
                        addComment={addProcessComment}
                        showVisibility
                        setCommentVisibility={setCommentClientVisible}
                      />
                      <div className="border-t border-border pt-6">
                        <h3 className="mb-3 text-sm font-semibold text-ink">Histórico</h3>
                        <ul className="space-y-2">
                          {process.stageHistory.map((entry) => (
                            <li key={entry.id} className="text-sm text-muted">
                              <span className="font-mono text-xs text-muted-soft">
                                {entry.changedAt.toLocaleString("pt-BR")}
                              </span>{" "}
                              — {entry.userId ? userNameById.get(entry.userId) ?? "Sistema" : "Sistema"}{" "}
                              {entry.fromStage ? (
                                <>
                                  moveu de <b>{entry.fromStage.label}</b> para{" "}
                                </>
                              ) : (
                                "abriu a tarefa em "
                              )}
                              <b>{entry.toStage.label}</b>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  ),
                },
                {
                  key: "cliente",
                  label: "Cliente",
                  icon: <Building2 className="h-4 w-4" />,
                  content: (
                    <ClientInfoTab
                      client={{
                        id: process.client.id,
                        name: process.client.name,
                        fantasyName: process.client.fantasyName,
                        type: process.client.type,
                        doc: process.client.doc,
                        email: process.client.email,
                        phone: process.client.phone,
                        whatsapp: process.client.whatsapp,
                        address: process.client.address,
                        city: process.client.city,
                        state: process.client.state,
                        contacts: process.client.contacts,
                      }}
                      company={process.company}
                    />
                  ),
                },
              ])}
            />
          </div>

          <aside className="space-y-4">
            {user.role !== "FINANCEIRO" && (
              <RemindersCard
                processId={process.id}
                canWrite={canWrite}
                todayIso={brtDay(new Date()).toISOString().slice(0, 10)}
                reminders={process.reminders.map((r) => ({
                  id: r.id,
                  remindOn: r.remindOn.toISOString().slice(0, 10),
                  note: r.note,
                  createdByName: r.createdBy.name,
                  timing: reminderTiming(r.remindOn, brtDay(new Date())),
                }))}
                create={createReminder}
                complete={completeReminder}
                snooze={snoozeReminder}
                remove={deleteReminder}
              />
            )}
            <ScheduleCard createdAt={process.createdAt.toISOString()} setStartDate={["ADMIN", "GESTOR"].includes(user.role) ? setProcessStartDate.bind(null, process.id) : undefined} />
            {/* Dados do cliente à mão dentro da tarefa (sem precisar abrir a ficha do cliente). */}
            <section className="space-y-2.5 rounded-2xl border border-border/70 bg-surface p-4 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-ink">Sobre o cliente</h2>
                <Link href={`/clientes/${process.client.id}`} className="text-xs font-semibold text-accent hover:underline">
                  Abrir ficha
                </Link>
              </div>
              <p className="text-sm font-medium text-ink">{process.client.name}</p>
              <dl className="space-y-1 text-xs">
                {process.client.contactName && (
                  <div className="flex gap-1.5">
                    <dt className="text-muted">Responsável:</dt>
                    <dd className="text-ink">{process.client.contactName}</dd>
                  </div>
                )}
                {process.client.phone && (
                  <div className="flex gap-1.5">
                    <dt className="text-muted">Telefone:</dt>
                    <dd className="text-ink">{process.client.phone}</dd>
                  </div>
                )}
                {process.client.email && (
                  <div className="flex gap-1.5">
                    <dt className="text-muted">E-mail:</dt>
                    <dd className="break-all text-ink">{process.client.email}</dd>
                  </div>
                )}
              </dl>
              <div className="space-y-1 border-t border-border pt-2.5">
                <p className="text-xs font-semibold text-muted">Observações do cliente</p>
                {process.client.notes?.trim() ? (
                  <p className="max-h-72 overflow-y-auto whitespace-pre-line break-words text-[13px] leading-relaxed text-ink">{process.client.notes}</p>
                ) : (
                  <p className="text-xs text-muted-soft">Nenhuma observação no cadastro do cliente.</p>
                )}
              </div>
            </section>
          </aside>
        </div>
      </div>
    </ProcessFieldsProvider>
  );
}
