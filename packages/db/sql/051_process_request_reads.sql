-- 051: "lido" do aviso de pedido novo de cliente (formulario/portal), por usuario.
-- O aviso aparece no sino enquanto a tarefa esta em "Nao Iniciadas" E o usuario ainda nao abriu a tarefa;
-- abrir a tarefa grava uma linha aqui e o aviso some so para ele. So cria uma tabela nova (nao altera nem apaga dados).

create table if not exists public.process_request_reads (
  process_id uuid not null references public.processes(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (process_id, user_id)
);
create index if not exists process_request_reads_user_id_idx on public.process_request_reads(user_id);

alter table public.process_request_reads enable row level security;

create policy "process_request_reads_own" on public.process_request_reads
  for all using (user_id = auth.uid());
