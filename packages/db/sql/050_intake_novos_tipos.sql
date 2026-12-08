-- 050: o formulario publico ganha dois tipos novos: Renovacao de alvaras e Solicitacoes diversas.
-- So amplia a lista de tipos aceitos em intake_submissions.kind (nao altera nem apaga dados).

alter table public.intake_submissions drop constraint if exists intake_submissions_kind_check;
alter table public.intake_submissions
  add constraint intake_submissions_kind_check
  check (kind in ('ABERTURA', 'ALTERACAO', 'BAIXA', 'RENOVACAO_ALVARA', 'SOLICITACAO'));
