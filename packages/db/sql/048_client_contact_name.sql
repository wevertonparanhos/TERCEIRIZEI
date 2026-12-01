-- 048: "Responsável" do cliente (a pessoa do lado do cliente: dono, contador, gestor).
-- Cadastro do cliente simplificado para: Nome, Responsável, CNPJ, Telefone, E-mail e Observações.

alter table public.clients
  add column if not exists contact_name text;

comment on column public.clients.contact_name is 'Responsável do lado do cliente (texto livre).';
