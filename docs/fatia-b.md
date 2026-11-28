# Fatia B — Profissionais (relatório do item 13.1 do PRD)

Escopo entregue: diretório de profissionais por organização, cadastro e edição, catálogo de especialidades,
convite para o profissional vincular a própria conta, perfil profissional único em várias organizações,
entrada do próprio membro no diretório, desativação sem exclusão e auditoria.

Base: "MVP 1 — Modelo de dados e mapa de telas" (P1: profissional é uma entrada por organização ligada ao usuário)
e "Matriz de permissões por papel – MVP 1" (v0.5, linhas das fatias A e B).

## Regras implementadas

| Ação | Quem pode | Onde é garantido |
|---|---|---|
| Ver o diretório da organização | Todo membro ativo (médico, secretária com ou sem delegação, profissional, admin) | RLS `is_member` |
| Cadastrar e editar profissional | Médico, secretária com delegação ativa, admin com MFA | RLS `can_manage_professionals` |
| Convidar, prorrogar e cancelar convite de vínculo | Os mesmos | RLS + trigger |
| Aceitar convite de vínculo | Só a conta com o mesmo e-mail do cadastro, confirmado | Função `accept_professional_invitation` |
| Recusar convite | Qualquer pessoa com o link, sem conta (S15) | Função `decline_professional_invitation` |
| Editar nome, registro e especialidades de quem já vinculou a conta | Só o próprio profissional (vale em todas as organizações) | Trigger `guard_professional` |
| Desfazer o vínculo | Só o próprio profissional | Função `unlink_my_professional` |
| Apagar cadastro | Ninguém (só desativar) | Sem GRANT de DELETE |

## Decisões tomadas nesta fatia

| Decisão | Por quê |
|---|---|
| Vincular a conta não torna a pessoa membro da organização | A matriz separa o "contato de profissional" (da org) do acesso a dados. Um anestesista externo só ganha acesso a uma cirurgia pelo convite da equipe (fatia E). |
| Vínculo só por convite (ou pelo próprio membro), nunca automático pelo e-mail | A pessoa decide em quais organizações o cadastro dela fica ligado e pode desfazer. Evita ligar dados a alguém sem consentimento. |
| Depois do vínculo, nome, e-mail, registro e especialidades são do profissional | Matriz: "perfil profissional é do usuário e compartilhado entre orgs". A organização continua editando função padrão, telefone, observações e situação. |
| Ao vincular em uma segunda organização, o cadastro herda o perfil já existente | Mantém um perfil só; a organização não precisa redigitar. |
| E-mail e registro no conselho não se repetem dentro da organização | Evita cadastro duplicado. Em organizações diferentes, a mesma pessoa pode (e deve) aparecer. |
| Convite de vínculo: 7 dias, prorrogável até 30, só o hash do token no banco | Mesmo padrão do convite de organização (S14). |
| Funções da equipe como tipo `team_role` (cirurgião principal, auxiliar, anestesista, instrumentador, neonatologista, outra) | Mesmos valores de `organizations.settings.required_team_roles`; a fatia E reaproveita em `surgery_team`. Lista GO2. |
| Catálogo de especialidades global, só leitura, com recorte da lista do CFM mais áreas de atuação (Neonatologia, Endoscopia Ginecológica, Reprodução Assistida, Medicina Fetal) e "Enfermagem"/"Instrumentação Cirúrgica" | Atende a equipe típica de GO sem depender de cadastro manual. Ampliar é só inserir linhas. |
| CPF do profissional não entra | O PRD pede CPF só para pacientes (P4). Menos dado pessoal guardado (LGPD). Entra junto com honorários (MVP 3) se for preciso. |
| O histórico do admin passa a mostrar alterações do diretório | O diretório não tem dado de paciente; ajuda a saber quem cadastrou ou desativou alguém. |

## Arquivos

- `supabase/migrations/20261128000100_fatia_b_profissionais.sql` — tipos, tabelas, função de permissão, triggers, RLS, GRANTs por coluna, RPCs e carga de especialidades.
- `src/lib/professionals.ts` — rótulos, validação (zod) do registro no conselho, e-mail, telefone e busca.
- `src/lib/auth/permissions.ts` — `canManageProfessionals` (só para a tela; o banco decide).
- `src/app/(app)/profissionais/*` — diretório com busca e filtros (tela 12), cadastro (`/novo`), detalhe e edição com convite (tela 13).
- `src/app/convite/profissional/[token]/*` — prévia, aceite e recusa do convite de vínculo (pública).
- `src/app/(app)/conta/professional-section.tsx` e `actions.ts` — "Meu perfil profissional": convites pendentes, edição do perfil em todas as organizações, lista de organizações e desvincular.
- `src/app/(app)/header.tsx` — link "Profissionais".
- `tests/db/rls-fatia-b.test.ts`, `tests/unit/professionals.test.ts`.

## Tabelas e RPCs

Tabelas: `specialties`, `professionals`, `professional_specialties`, `professional_invitations`.
RPCs: `get_professional_invitation`, `professional_invitation_is_for_me`, `accept_professional_invitation`,
`accept_my_professional_invitation`, `decline_professional_invitation`, `decline_my_professional_invitation`,
`my_professional_invitations`, `my_professional_links`, `update_my_professional_profile`, `unlink_my_professional`,
`add_me_to_directory`. Função de política: `app_private.can_manage_professionals`.

## Variáveis de ambiente

Nenhuma nova. Valem as da fatia A.

## Testes executados

- `npm run test:db`: **67 testes de RLS** passando (31 da fatia A, 36 novos da fatia B) contra Postgres 16. Total do projeto com os unitários: 90.
- Novos testes da fatia B cobrem: quem cadastra (médico, secretária com delegação, admin com MFA) e quem não
  (secretária sem delegação, profissional membro, admin sem MFA, secretária com delegação revogada); todos os
  membros leem e membro desativado deixa de ler; org B, quem não tem organização e anônimo não veem nada de A;
  A não cadastra, altera, convida nem mexe em especialidades de B (nem misturando org e profissional);
  ninguém apaga cadastro, define a conta vinculada direto ou move de organização; duplicidade de e-mail e
  registro na mesma org; especialidades e catálogo só leitura; hash do token ilegível e e-mail do convite vindo
  do cadastro; prévia mascarada para anônimo; aceitar exige mesmo e-mail confirmado; aceite liga a conta sem
  dar acesso à organização; vinculado, a org não altera nome/e-mail/registro/especialidades; recusa sem conta;
  convite expirado, cancelado, de cadastro desativado ou com e-mail trocado não vincula; prorrogação registra
  autor e respeita 30 dias; aceite pela tela da conta só para o e-mail da sessão; segunda organização herda o
  perfil; atualização do perfil vale nas duas e cada org segue vendo só o seu; uma conta, um cadastro por org;
  desvincular mantém o cadastro; membro se adiciona uma vez e quem não é membro não; auditoria sem hash e
  visível só ao admin com MFA da própria org.
- Conferência dos testes: afrouxei de propósito quatro regras (leitura do diretório, checagem de e-mail no
  aceite, MFA do admin e trava dos dados do profissional vinculado) e os testes correspondentes falharam.
- `npm run test:unit`: 6 novos testes de validação do registro, e-mail e limpeza da busca (um pegou um bug real:
  e-mail colado com espaço era rejeitado).
- `npm run lint`, `npm run typecheck`, `npm run build`, `npm run check:secrets`: sem erros.
- Smoke test com `next start`: `/profissionais`, `/profissionais/novo` e `/profissionais/[id]` redirecionam para o
  login; `/convite/profissional/[token]` é pública.

**Não testado ainda:** as telas contra o Supabase real (a rede do container bloqueia `*.supabase.co` e `*.vercel.app`).
Fazer o checklist manual abaixo no preview depois de aplicar a migração.

## Riscos conhecidos

1. Se duas organizações tiverem a mesma pessoa cadastrada sem vínculo e com o mesmo registro em uma delas
   duplicado, a atualização do perfil pelo profissional falha naquela org com aviso; a org precisa desativar o duplicado.
2. A lista do diretório mostra até 200 profissionais; acima disso, a busca é necessária (paginação fica para quando houver volume).
3. Convite de vínculo usa o e-mail em modo sandbox, como na fatia A: o link aparece na tela para copiar.
4. Revogar sessões de usuário (pendência da fatia A) continua pendente; não é parte do diretório de profissionais.

## Deploy

1. Aplicar a migração no Supabase (`supabase db push` ou conector). Ela recria a política `audit_logs_select_admin`
   (DROP + CREATE), o que pede confirmação no conector.
2. Nada muda na Vercel.

## Checklist manual (preview)

- [ ] Como médico, abrir Profissionais, cadastrar "Dra. Teste" com CRM, UF e Ginecologia e Obstetrícia.
- [ ] Tentar cadastrar outro com o mesmo CRM/UF: deve avisar duplicidade.
- [ ] Como secretária sem delegação: vê a lista, não vê o botão de cadastrar; com delegação, vê e cadastra.
- [ ] No detalhe, enviar convite; abrir o link em janela anônima e recusar sem conta.
- [ ] Enviar novo convite; criar conta com o mesmo e-mail e vincular. Em Minha conta, aparece "Meu perfil profissional".
- [ ] Como a org, tentar mudar o nome do vinculado (campo bloqueado) e mudar a função padrão (funciona).
- [ ] Em outra organização, cadastrar a mesma pessoa e convidar; ao vincular, nome, registro e especialidades vêm iguais.
- [ ] Em Minha conta, mudar a especialidade e conferir nas duas organizações; desvincular uma delas.
- [ ] Como membro sem cadastro, usar "Entrar no diretório".
- [ ] Como admin com MFA, ver no Histórico o cadastro e o convite.
