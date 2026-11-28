# Fatia D — Cirurgias (relatório do item 13.1 do PRD)

Escopo entregue: CRUD de cirurgia com ciclo de vida (rascunho, agendada, realizada, cancelada), hospital,
procedimentos, histórico de eventos com valor anterior e novo, agenda em lista, semana e mês, e cadastro de
hospitais e procedimentos próprios da organização.

Base: "MVP 1 — Modelo de dados e mapa de telas" (telas 7, 8, 9 com abas Resumo, Paciente e Histórico, e 18
parcial; tabelas `hospitals`, `procedure_catalogs`, `procedures`, `surgeries`, `surgery_procedures`) e "Matriz de
permissões por papel – MVP 1" (S1, S2, S3, P5, GO1).

## Regras implementadas

| Ação | Quem pode | Onde é garantido |
|---|---|---|
| Ver cirurgia, procedimentos e histórico | Médico responsável; secretária com delegação vigente dele ("ver" ou "operar") | RLS `can_act_for_doctor` / `can_access_surgery` |
| Criar, editar, reagendar, cancelar, registrar realização | Médico responsável; secretária com delegação "operar" | RLS + gatilho |
| Ver cirurgia de outro médico do grupo | Ninguém (S1) | RLS |
| Ver qualquer cirurgia como admin | Ninguém (S3); admin vê só a auditoria de hospitais e procedimentos | RLS |
| Ver (só ler) a paciente de uma cirurgia | Quem vê a cirurgia, mesmo que a paciente seja de outro médico | `patients_select`, `can_access_patient`, `get_patient` |
| Cadastrar hospital e procedimento próprio | Médico, secretária delegada, admin com MFA | RLS `can_manage_catalogs` |
| Escrever no catálogo global | Ninguém pela API (só carga/importação) | RLS + gatilho |
| Apagar cirurgia | Só rascunho; o resto se cancela | RLS |
| Editar ou apagar o histórico | Ninguém | Sem GRANT + gatilho |

## Ciclo de vida

- **Rascunho**: criado na etapa 1 (paciente). Pode ficar sem hospital, data e procedimento.
- **Agendada**: o banco exige paciente ativa, hospital, data futura e ao menos um procedimento.
- **Reagendar** não é estado: muda data/hora, entra no histórico como "Cirurgia reagendada" e não aceita data no passado.
- **Cancelada**: a partir de rascunho ou agendada; exige motivo e nota justificativa (10+ caracteres); previsão de
  nova data opcional. A secretária cancela sem aprovação e o médico responsável recebe e-mail (sandbox), sem dado
  da paciente. O aviso à equipe chega com a fatia E.
- **Realizada**: a partir de agendada, no dia da cirurgia ou depois; data efetiva não pode estar no futuro.
- Realizada e cancelada não mudam mais. Paciente, médico responsável, código e organização nunca mudam.
- Cada gravação sobe `version`; as telas salvam com `.eq("version", …)` e avisam se outra pessoa alterou antes.

## Alertas (não bloqueiam, P5)

`surgery_warnings` avisa: outra cirurgia ativa da mesma paciente no mesmo dia (duplicidade) e choque de horário
do médico responsável nesta organização. Se a outra cirurgia é de um médico que você não acompanha, o aviso
não mostra código nem horário (S1). A checagem entre organizações (`busy_slots`) e da equipe fica na fatia E.

## Decisões para validar com a médica (negócio)

1. **Códigos TUSS.** A amostra de Ginecologia (histeroscopia diagnóstica e cirúrgica, histerectomias por via
   abdominal, videolaparoscópica, vaginal e subtotal, endometriose, miomectomia, laparoscopia diagnóstica,
   anexectomia, laqueadura) entrou **sem código**. Não consegui abrir a tabela oficial da ANS daqui, e preferi não
   colocar código de memória. Os códigos entram com a importação TUSS (fatia F), conferidos pela médica.
2. **Etapas da criação:** 1 paciente e convênio, 2 procedimentos, 3 hospital e horário, 4 revisão. A etapa "equipe"
   do mapa de telas entra com a fatia E.
3. **Agendar exige ao menos um procedimento.** O modelo pedia só data, hospital, paciente e responsável; incluí o
   procedimento porque sem ele a cirurgia não serve para autorização nem para a equipe.
4. **Motivos de cancelamento:** pedido da paciente, autorização do convênio, condição clínica (decisão médica),
   agenda do hospital, agenda da equipe, outro. A nota justificativa é sempre obrigatória.
5. **Exclusão definitiva da paciente (LGPD) apaga também as cirurgias dela**, inclusive realizadas, com o histórico.
   O app não é prontuário, mas vale confirmar se alguma cirurgia realizada precisa ser guardada (ex.: faturamento).
6. **Hospitais de demonstração** são fictícios (Santa Aurora, Bem Nascer, Horizonte). Cada organização cadastra os
   seus em "Hospitais e procedimentos".

## Decisões técnicas

| Decisão | Por quê |
|---|---|
| Histórico em `surgery_events` (não em `audit_logs`) | O médico e a secretária leem o histórico da cirurgia; `audit_logs` é do admin, que não pode ver cirurgias (S3). |
| Histórico grava rótulos (nome do hospital, plano) e não ids | O valor anterior continua legível mesmo se o hospital for renomeado. |
| `surgery_procedures` copia código, descrição e catálogo | Mudança no catálogo não reescreve o que foi pedido (modelo de dados, seção TUSS). |
| Código `CIR-AAAA-NNNN` por organização e ano, em `surgery_code_counters` | Legível ao telefone com o hospital; sem expor quantas cirurgias outras orgs têm. |
| Horários gravados em `timestamptz`, telas sempre em America/Sao_Paulo (UTC−3) | O Brasil não tem horário de verão desde 2019. |
| Subestados (equipe, autorização, checklist, conflito) ainda não existem como colunas | Entram junto com as tabelas que os alimentam (fatias E, F e checklist). |

## Arquivos

- `supabase/migrations/20261128000300_fatia_d_cirurgias.sql` — tipos, tabelas, funções de permissão, gatilhos de
  ciclo de vida e histórico, RLS, GRANTs por coluna, `surgery_warnings`, ampliação do acesso à paciente, carga
  fictícia de hospitais e amostra de procedimentos.
- `src/lib/surgeries.ts` — rótulos, datas em São Paulo, validação (agenda, cancelamento, realização).
- `src/app/(app)/agenda/page.tsx` — tela 7: lista (60 dias + rascunhos sem data), semana e mês; busca por paciente ou código.
- `src/app/(app)/cirurgias/nova` e `cirurgias/[id]/{dados,procedimentos,local,revisao}` — tela 8 em etapas.
- `src/app/(app)/cirurgias/[id]/page.tsx` — tela 9: Resumo (cancelar, registrar realização), Paciente, Histórico.
- `src/app/(app)/catalogos/*` — tela 18 parcial: hospitais e procedimentos próprios.
- `src/app/(app)/page.tsx` — próximas cirurgias e rascunhos no início; `pacientes/[id]` lista as cirurgias da paciente.
- `tests/db/rls-fatia-d.test.ts`, `tests/unit/surgeries.test.ts`.

## Testes executados

- `npm run test:db`: **138 testes de RLS** passando (37 novos da fatia D).
- Conferência: afrouxei de propósito a leitura de cirurgias (qualquer membro), a leitura de paciente via cirurgia
  (também para escrever) e a checagem de `surgery_warnings`; 4 testes falharam como esperado.
- `npm run test:unit`: 39 passando (8 novos).
- `npm run lint`, `npm run typecheck`, `npm run build`, `npm run check:secrets`: sem erros.

**Não testado ainda:** as telas contra o Supabase real (a rede do container bloqueia `*.supabase.co`).

## Riscos conhecidos

1. Agenda em lista mostra até 500 cirurgias por período; a busca cobre o resto.
2. Médico desativado: ninguém vê as cirurgias dele até ser reativado (mesma regra dos pacientes).
3. O e-mail de cancelamento vai só ao médico responsável até a fatia E trazer a equipe.

## Variáveis

Nenhuma nova.

## Deploy

1. Colar `codigo/fatia-d-migracao-colar-no-supabase.sql` no SQL Editor do Supabase e executar (uma transação).
2. Nada muda na Vercel.

## Checklist manual (produção, após o merge)

- [ ] Como médico: Agenda → Nova cirurgia → escolher paciente → incluir "Histerectomia por videolaparoscopia" →
      hospital fictício, data futura → revisar → agendar. A cirurgia aparece na lista, na semana e no mês.
- [ ] Criar outra cirurgia da mesma paciente no mesmo dia: aparece o aviso de duplicidade, mas deixa agendar.
- [ ] Reagendar e abrir a aba Histórico: mostra data anterior riscada e a nova, com quem mudou.
- [ ] Como secretária com delegação: cancelar com nota; o histórico mostra a secretária; o médico recebe o aviso (log sandbox).
- [ ] Como outro médico da organização: a agenda não mostra a cirurgia; a URL dela dá "não encontrada".
- [ ] Como admin: o menu não tem Agenda; Hospitais e procedimentos sim.
- [ ] Cadastrar um hospital e um procedimento próprio e usar numa cirurgia nova.
