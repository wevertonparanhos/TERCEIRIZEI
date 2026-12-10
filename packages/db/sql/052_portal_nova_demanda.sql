-- 052: "Nova Demanda" do portal passa a usar o formulario por tipo de servico (mesmo do link publico) e o pedido vira
-- tarefa direto em "Nao Iniciadas" - sem a caixa de revisao.
--  1) a revisao dos pedidos do portal fica DESLIGADA para todos os clientes (e passa a ser o padrao dos novos);
--  2) os 12 servicos oferecidos ao cliente entram como tipos de servico da area de entrada (primeira area de trabalho ativa).
-- Nao apaga nada: pedidos que ja estejam na caixa de revisao continuam la.

alter table public.client_portal_settings alter column review_requests set default false;
update public.client_portal_settings set review_requests = false where review_requests;

insert into public.service_types (tenant_id, workspace_id, name, active)
select w.tenant_id, w.id, s.name, true
from (
  select distinct on (tenant_id) tenant_id, id
  from public.workspaces
  where archived_at is null
  order by tenant_id, position
) w
cross join (values
  ('ABERTURA DE EMPRESA - JUNTA COMERCIAL'),
  ('ABERTURA DE EMPRESA - CARTORIO/OAB'),
  ('ABERTURA MEI'),
  ('ABERTURA CNPJ TECNICO'),
  ('ALTERAÇÃO CONTRATUAL - JUNTA COMERCIAL'),
  ('ALTERAÇÃO CONTRATUAL - CARTORIO/OAB'),
  ('BAIXA - JUNTA COMERCIAL'),
  ('BAIXA - CARTORIO'),
  ('ATAS'),
  ('SOMENTE DBEs'),
  ('RENOVAÇÃO DE ALVARAS'),
  ('OUTROS SERVIÇOS')
) as s(name)
on conflict (tenant_id, workspace_id, name) do nothing;
