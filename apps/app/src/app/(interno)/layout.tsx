import { redirect } from "next/navigation";
import Link from "next/link";
import { prisma } from "@terceirizei/db";
import {
  LayoutDashboard,
  Calendar,
  ClipboardList,
  Repeat,
  FileSignature,
  Users,
  Handshake,
  ExternalLink,
  MessageSquare,
  DollarSign,
  Activity,
  UserCircle,
  FileClock,
  LogOut,
  Bell,
  Settings,
  Inbox,
  BellRing,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { getCurrentUser } from "@/lib/rbac";
import { ThemeToggle } from "@/components/theme-toggle";
import { SidebarNav, type NavGroup } from "@/components/sidebar-nav";
import { MobileMenu } from "@/components/mobile-menu";
import { CommandPalette } from "@/components/command-palette";
import { MobileBottomNav } from "@/components/mobile-bottom-nav";
import { CreateMenu, type CreateAction } from "@/components/create-menu";
import { searchCommand } from "@/modules/command/actions";
import { loadReminderOverview } from "@/modules/reminders/data";
import { loadNewClientRequests } from "@/modules/intake/new-requests";

const ROLE_LABELS: Record<string, string> = {
  ADMIN: "Administrador",
  GESTOR: "Gestor",
  OPERACIONAL: "Operacional",
  FINANCEIRO: "Financeiro",
};

type NavItem = { href: string; label: string; roles: string[]; icon: LucideIcon };

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase();
}

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Operações",
    items: [
      { href: "/hoje", label: "Hoje", roles: ["ADMIN", "GESTOR", "OPERACIONAL", "FINANCEIRO"], icon: Sun },
      { href: "/dashboard", label: "Dashboard", roles: ["ADMIN", "GESTOR", "OPERACIONAL", "FINANCEIRO"], icon: LayoutDashboard },
      { href: "/processos", label: "Área de Trabalho", roles: ["ADMIN", "GESTOR", "OPERACIONAL", "FINANCEIRO"], icon: ClipboardList },
      { href: "/calendario", label: "Calendário", roles: ["ADMIN", "GESTOR", "OPERACIONAL", "FINANCEIRO"], icon: Calendar },
      { href: "/lembretes", label: "Lembretes", roles: ["ADMIN", "GESTOR", "OPERACIONAL"], icon: BellRing },
      { href: "/tarefas-recorrentes", label: "Tarefas Recorrentes", roles: ["ADMIN", "GESTOR", "OPERACIONAL"], icon: Repeat },
      { href: "/propostas", label: "Propostas", roles: ["ADMIN", "GESTOR", "FINANCEIRO"], icon: FileSignature },
    ],
  },
  {
    label: "Gestão",
    items: [
      { href: "/equipe", label: "Equipe", roles: ["ADMIN", "GESTOR"], icon: Users },
      { href: "/clientes", label: "Clientes", roles: ["ADMIN", "GESTOR", "OPERACIONAL", "FINANCEIRO"], icon: Handshake },
      { href: "/clientes/portal", label: "Portal de Clientes", roles: ["ADMIN", "GESTOR"], icon: ExternalLink },
      { href: "/pedidos", label: "Pedidos do Portal", roles: ["ADMIN", "GESTOR", "OPERACIONAL"], icon: Inbox },
      {
        href: "/licencas",
        label: "Licenças e Certidões",
        roles: ["ADMIN", "GESTOR", "OPERACIONAL", "FINANCEIRO"],
        icon: FileClock,
      },
    ],
  },
  {
    label: "Comunicação",
    items: [{ href: "/chat", label: "Chat", roles: ["ADMIN", "GESTOR", "OPERACIONAL"], icon: MessageSquare }],
  },
  {
    label: "Relatórios",
    items: [
      { href: "/financeiro", label: "Financeiro", roles: ["ADMIN", "GESTOR", "FINANCEIRO"], icon: DollarSign },
      { href: "/atividades", label: "Atividades", roles: ["ADMIN", "GESTOR", "OPERACIONAL", "FINANCEIRO"], icon: Activity },
    ],
  },
  {
    label: "Conta",
    items: [{ href: "/perfil", label: "Meu Perfil", roles: ["ADMIN", "GESTOR", "OPERACIONAL", "FINANCEIRO"], icon: UserCircle }],
  },
];

export default async function InternoLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();

  if (!user) redirect("/login");
  if (user.role === "CLIENTE") redirect("/");

  // Pedidos novos de clientes (formulário/portal) ainda não iniciados: selo na Área de Trabalho e no sino.
  const newRequests = await loadNewClientRequests(user);

  // Pedidos de clientes esperando revisão (selo no menu).
  const pendingRequests = ["ADMIN", "GESTOR", "OPERACIONAL"].includes(user.role)
    ? await prisma.portalRequest.count({ where: { tenantId: user.tenantId, status: "PENDENTE" } })
    : 0;

  // Lembretes vencidos e tarefas paradas (selo no menu); se algo falhar aqui, o menu continua funcionando.
  const reminderAttention = await loadReminderOverview(user)
    .then((o) => o.attentionCount)
    .catch(() => 0);

  const navGroups: NavGroup[] = NAV_GROUPS.map((group) => ({
    label: group.label,
    items: group.items
      .filter((item) => item.roles.includes(user.role))
      .map((item) => ({
        href: item.href,
        label: item.label,
        icon: <item.icon className="h-4 w-4" />,
        badge:
          item.href === "/pedidos"
            ? pendingRequests
            : item.href === "/lembretes"
              ? reminderAttention
              : item.href === "/processos"
                ? newRequests.unreadCount
                : undefined,
      })),
  })).filter((group) => group.items.length > 0);

  // Botão "Criar": só para quem cria tarefas, clientes e propostas (administrador e gestor).
  const createActions: CreateAction[] =
    user.role === "ADMIN" || user.role === "GESTOR"
      ? [
          { href: "/processos?nova=1", label: "Nova tarefa", hint: "Abre o assistente de nova tarefa" },
          { href: "/clientes?novo=1", label: "Novo cliente", hint: "Cadastro de cliente e acesso ao portal" },
          { href: "/propostas?nova=1", label: "Nova proposta", hint: "Proposta comercial a partir de um modelo" },
        ]
      : [];
  const commandLinks = navGroups.flatMap((g) => g.items.map((i) => ({ href: i.href, label: i.label })));

  const unreadMentions = await prisma.processCommentMention.count({
    where: { mentionedUserId: user.id, readAt: null, comment: { process: { tenantId: user.tenantId } } },
  });
  // O sino soma as menções não lidas e os pedidos novos de clientes que o usuário ainda não abriu (e seguem em "Não Iniciadas").
  const bellCount = unreadMentions + newRequests.unreadCount;

  return (
    <div className="flex min-h-screen bg-bg">
      <aside className="sticky top-0 hidden h-screen w-60 flex-none flex-col border-r border-border bg-surface md:flex print:hidden">
        <div className="px-4 pb-1 pt-4">
          {/* No tema escuro a logo (texto navy) ganha um cartão branco para continuar legível. */}
          <div className="flex h-12 items-center justify-center rounded-xl px-3 dark:bg-white">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-terceirizei.png" alt="Terceirizei" className="h-9 w-auto" />
          </div>
          <p className="mt-1 text-center text-[10px] font-semibold uppercase tracking-[1.5px] text-muted-soft">Sistema de gestão</p>
          {createActions.length > 0 && (
            <div className="mt-3">
              <CreateMenu actions={createActions} />
            </div>
          )}
        </div>
        <SidebarNav groups={navGroups} />
        <div className="border-t border-border p-3">
          <div className="flex items-center gap-2.5 rounded-xl border border-border/50 bg-surface-alt/50 px-2 py-2">
            <span className="flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-brand-orange text-xs font-bold text-white">
              {initials(user.name)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-ink">{user.name}</p>
              <p className="truncate text-[11px] text-muted">{ROLE_LABELS[user.role]}</p>
            </div>
            <form action="/logout" method="post">
              <button
                type="submit"
                title="Sair"
                aria-label="Sair"
                className="flex h-8 w-8 flex-none items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-alt hover:text-ink"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-[calc(3.5rem+env(safe-area-inset-top))] flex-none items-center justify-end gap-1 border-b border-border bg-bg/80 px-3 pt-[env(safe-area-inset-top)] backdrop-blur sm:px-6 print:hidden">
          <MobileMenu groups={navGroups} userName={user.name} userInitials={initials(user.name)} roleLabel={ROLE_LABELS[user.role]} />
          <div className="flex items-center md:mr-4 md:flex-1">
            <CommandPalette links={commandLinks} createActions={createActions} search={searchCommand} />
          </div>
          <ThemeToggle className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-alt hover:text-ink" />
          <Link
            href="/atividades"
            title="Notificações"
            aria-label={`Notificações (${bellCount} não lidas)`}
            className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-alt hover:text-ink"
          >
            <Bell className="h-[18px] w-[18px]" />
            {bellCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                {bellCount > 9 ? "9+" : bellCount}
              </span>
            )}
          </Link>
          <Link
            href="/perfil"
            title="Configurações"
            aria-label="Configurações"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-alt hover:text-ink"
          >
            <Settings className="h-[18px] w-[18px]" />
          </Link>
        </header>
        {/* overflow-x-clip (e não hidden): corta o que vaza para o lado sem virar área de rolagem, assim os
            elementos "sticky" das páginas (índice da tarefa, editor de proposta) ficam presos ao rolar. */}
        {/* No celular sobra espaço embaixo para o conteúdo não ficar atrás da barra de navegação. */}
        <main className="min-w-0 flex-1 overflow-x-clip pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0">{children}</main>
      </div>
      <MobileBottomNav
        createActions={createActions}
        showReminders={["ADMIN", "GESTOR", "OPERACIONAL"].includes(user.role)}
        reminderBadge={reminderAttention}
      />
    </div>
  );
}
