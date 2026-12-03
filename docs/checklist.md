# Checklist pré-operatório (PRD módulo 07, último item do MVP 1)

Itens de preparo de cada cirurgia, com responsável, prazo e progresso, a partir de um modelo
configurável pela organização.

Migração: `supabase/migrations/20261203000100_checklist_preoperatorio.sql` (roda depois da
`20261201000100`, fatia F).

## Regras implementadas

- **Modelo da organização** (`/configuracoes/checklist`): cada organização começa com os 12 itens
  (8 do PRD e 4 de GO incluídos na fatia G). Quem altera: médico ou administrador com verificação em duas etapas (decisão S11). Os demais
  membros veem. Itens não se apagam: desativam. Um item pode valer só para uma especialidade ou só
  para cirurgias com um procedimento.
- **Itens padrão**: códigos TUSS definidos (médico, 10 dias antes), sala e horário confirmados com
  o hospital (7), autorização do convênio aprovada (5), exames pré-operatórios prontos (5), risco
  cirúrgico avaliado (médico, 5), equipe confirmada (3), documentos reunidos (pedido, guia, laudos)
  (3), termo de consentimento assinado (médico, 2), reserva de sangue quando indicada (2),
  orientações pré-operatórias enviadas (3), paciente comunicada sobre data, horário e local (2),
  pendências resolvidas (1). Responsável padrão: secretária, exceto TUSS, risco cirúrgico e termo.
- **Itens automáticos**: equipe (equipe obrigatória confirmada, fatia E), autorização (aprovada ou
  cirurgia particular, fatia F) e TUSS (todos os procedimentos com código). Ficam prontos sozinhos e
  não se marcam à mão; podem ser marcados "não se aplica" com motivo.
- **Na cirurgia**: o checklist entra ao agendar (ou antes, pelo botão "Criar checklist agora").
  Procedimento incluído depois traz os itens do modelo ligados a ele. "Trazer itens novos do
  modelo" completa uma cirurgia já agendada.
- **Prazo**: dias antes da data da cirurgia (acompanha o reagendamento) ou uma data escolhida.
- **Responsável**: o papel (médico ou secretária) ou uma pessoa ativa da organização com esse papel.
  Itens do papel médico já vêm com o médico da cirurgia.
- **Quem vê e mexe**: as mesmas pessoas da cirurgia (médico responsável e secretária delegada;
  alterar exige delegação "operar"). Admin e outras organizações não veem. Item avulso vale só para
  a cirurgia. Nada se apaga: "não se aplica" exige motivo.
- **Cirurgia cancelada ou realizada**: o checklist fica como estava.
- **Só alerta**: o checklist não bloqueia agendar nem realizar.
- **Subestado** `checklist_status`: sem checklist, em andamento, atrasado (item aberto com prazo
  vencido) ou concluído, que aparece como **"Pronta"** (estado do PRD).
- **Histórico da cirurgia**: marcar, reabrir, "não se aplica", prazo, responsável e itens avulsos.

## Telas

- Aba **Checklist** na cirurgia (substitui a aba bloqueada): itens, progresso, "Feito", "Reabrir",
  "Não se aplica", responsável e prazo, item avulso.
- **Resumo** da cirurgia: cartão com progresso e os próximos itens; selo "Pronta" ou "Checklist
  atrasado" no cabeçalho.
- **Início**: cartão "Checklist pré-operatório" com itens vencidos e vencendo em até 3 dias (no lugar
  do "Em breve").
- **Configurações**: link para o modelo.

## Decisões para validar com a médica

1. Itens padrão, responsáveis e prazos (dias antes).
2. Só alertar, sem bloquear agendar ou realizar. Alternativa: exigir itens antes de "realizada".
3. Autorização "aprovada em parte" deixa o item em aberto. Alternativa: contar como pronta.

## Arquivos

- Banco: migração acima; `tests/db/rls-checklist.test.ts` (11 testes).
- `src/lib/checklist.ts`, `tests/unit/checklist.test.ts` (4 testes).
- `cirurgias/checklist-panel.tsx`, `cirurgias/checklist-actions.ts`, `loadChecklist` em `data.ts`,
  `cirurgias/[id]/page.tsx`, `surgery-ui.tsx`, `src/app/(app)/page.tsx`,
  `configuracoes/checklist/` (página e ações), link em `configuracoes/page.tsx`, rótulos do
  histórico em `src/lib/surgeries.ts`.

## Testes executados

- Banco (Postgres 16 local com RLS): 189 passando, 11 novos.
- Unitários: 58 passando, 4 novos.
- typecheck, lint, build e check:secrets sem erro.
- Telas logadas não foram abertas contra o Supabase real (a migração ainda não está lá).

## Riscos conhecidos

- O estado dos itens automáticos é calculado a cada leitura; com muitas cirurgias o painel inicial
  pode ficar mais lento (hoje são poucas).
- Lembretes por e-mail dos prazos ficam para a fatia G (comunicação).

## Variáveis (nomes apenas)

Nenhuma nova.

## Deploy

1. Colar `checklist-migracao-colar-no-supabase.sql` no SQL Editor do Supabase e rodar.
2. Merge do PR (a Vercel publica).

## Checklist manual (produção, após o merge)

- Abrir uma cirurgia agendada: aba Checklist com 12 itens; TUSS, autorização e equipe conforme o caso.
- Marcar um item como feito e outro como "não se aplica" (com motivo); ver no Histórico.
- Mudar o prazo de um item para ontem: aparece "Checklist atrasado" no cabeçalho e no Início.
- Incluir um item no modelo em Configurações e trazê-lo para a cirurgia.
