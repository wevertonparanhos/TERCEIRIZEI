-- 049: formulario publico por cliente (Abertura / Alteracao / Baixa).
-- Cada cliente do portal ganha um link proprio (token secreto) que ele envia aos clientes dele; o formulario preenchido
-- vira uma tarefa na area de entrada e avisa por e-mail a equipe e o cliente.

alter table public.client_portal_settings
  add column if not exists intake_enabled boolean not null default false,
  add column if not exists intake_token text;

create unique index if not exists client_portal_settings_intake_token_key
  on public.client_portal_settings(intake_token) where intake_token is not null;

comment on column public.client_portal_settings.intake_enabled is 'Link publico do formulario ligado para este cliente.';
comment on column public.client_portal_settings.intake_token is 'Parte secreta do link /formulario/<token>; trocar o token invalida o link antigo.';

-- Cada envio do formulario: guarda o que foi preenchido (para conferir/auditar) e a tarefa gerada.
create table if not exists public.intake_submissions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  client_id uuid not null references public.clients(id) on delete cascade,
  process_id uuid references public.processes(id) on delete set null,
  kind text not null check (kind in ('ABERTURA', 'ALTERACAO', 'BAIXA')),
  payload jsonb not null default '{}'::jsonb,
  files_count int not null default 0,
  finalized_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists intake_submissions_client_idx on public.intake_submissions(client_id, created_at desc);
create index if not exists intake_submissions_tenant_idx on public.intake_submissions(tenant_id);

-- O acesso e feito pelo servidor (Prisma, que ignora RLS) depois de validar o token; ninguem le pela API publica.
alter table public.intake_submissions enable row level security;

create policy "intake_submissions_staff" on public.intake_submissions
  for select using (
    tenant_id = public.current_tenant_id()
    and public.current_role_name() in ('ADMIN', 'GESTOR', 'OPERACIONAL')
  );
