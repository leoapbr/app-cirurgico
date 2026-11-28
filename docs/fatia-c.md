# Fatia C — Pacientes (relatório do item 13.1 do PRD)

Escopo entregue: cadastro mínimo de pacientes fictícios, busca por nome e por CPF, convênios do paciente,
inativação, pedido e execução de exclusão definitiva (LGPD), regras de acesso no banco e auditoria de leitura.

Base: "MVP 1 — Modelo de dados e mapa de telas" (telas 10 e 11, tabelas `patients`, `patient_insurances`, `payers`,
`payer_plans`) e "Matriz de permissões por papel – MVP 1" (v0.5, seção Fatia C, S1, S3, S7, S9, S10).

## Regras implementadas

| Ação | Quem pode | Onde é garantido |
|---|---|---|
| Ver lista e ficha do paciente | Médico responsável; secretária com delegação vigente dele (escopo "ver" ou "operar") | RLS `can_act_for_doctor` |
| Cadastrar, editar, inativar, registrar convênio | Médico responsável; secretária com delegação "operar" | RLS + trigger |
| Ver paciente de outro médico do grupo | Ninguém (S1) | RLS |
| Ver qualquer paciente como admin | Ninguém (S3); admin vê só pedidos de exclusão, sem dados | RLS |
| Ler CPF, contato, responsável e observações | Só pela função `get_patient`, que grava a leitura em `audit_logs` | GRANT por coluna |
| Buscar por CPF | Quem cadastra pacientes na org; responde "já cadastrado" sem dados se for de outro médico (S10); 60 buscas/hora | Função `check_patient_cpf` |
| Pedir exclusão definitiva | Médico responsável ou secretária "operar" | Função `request_patient_erasure` |
| Executar ou recusar a exclusão | Só admin com MFA da organização (S9) | Função `decide_patient_erasure` |
| Apagar paciente pela API, mudar de organização ou de médico | Ninguém | Sem GRANT + trigger |
| Gravar paciente real | Ninguém no protótipo: `is_synthetic` é forçado e travado | Trigger + CHECK |

## Decisões para validar com a médica (negócio)

1. **Paciente pertence a um médico responsável.** Só ele e as secretárias delegadas veem. Se outro médico do grupo
   operar a mesma paciente, hoje ele recebe "já cadastrado, peça acesso ao médico responsável". A fatia D abre o
   acesso a quem tiver uma cirurgia da paciente. Falta decidir se o médico responsável pode "compartilhar" ou
   "transferir" a paciente (não implementado).
2. **Campos do cadastro:** nome, nome social (opcional), nascimento, CPF (opcional), telefone, e-mail, responsável
   (nome, parentesco, telefone), base legal e observações administrativas. Nada clínico. Convênio: operadora, plano,
   carteirinha, validade e acomodação. Falta algo que a secretária sempre pede (ex.: RG, endereço)? Não incluí
   por minimização.
3. **Base legal padrão = tutela da saúde (LGPD art. 11, II, f).** Consentimento fica como opção e grava a data. Vale
   revisão jurídica antes de produção.
4. **Exclusão definitiva:** médico ou secretária registra o pedido do titular; o admin decide sem ver a ficha,
   depois de conferir a identidade fora do sistema. Executar apaga paciente e convênios de vez.
5. **Operadoras são fictícias** (Aurora Saúde, Bem Viver, Cuidar Mais, Rede Horizonte, planos Essencial/Executivo/
   Premium). Cadastro de operadoras reais pela organização fica na fatia F.

## Decisões técnicas

| Decisão | Por quê |
|---|---|
| Delegação "ver" só lê; "operar" escreve | O tipo `delegation_scope` já existia na fatia A; a UI de delegação cria "operar" por padrão. |
| Auditoria de paciente grava só os nomes dos campos alterados, nunca os valores | Não copiar dado pessoal para o log imutável e permitir que a exclusão apague de fato. |
| Leitura da ficha via função auditada; a tabela só libera colunas da lista | PRD 8.5 "auditoria de leitura": quem lê direto pela API não escapa do registro. |
| CPF validado (dígitos verificadores) no banco e na tela; guardado só com números; único por organização | P4 e S10. |
| `app_private.can_act_for_doctor(org, médico, escrever)` | A fatia D reaproveita para cirurgias. |
| Médico responsável não muda depois do cadastro | Transferência é regra de negócio a definir (item 1 acima). |

## Arquivos

- `supabase/migrations/20261128000200_fatia_c_pacientes.sql` — tipos, tabelas, funções de permissão, triggers,
  RLS, GRANTs por coluna, RPCs, carga fictícia de operadoras.
- `src/lib/patients.ts` — validação (CPF, nascimento, responsável, convênio), idade, rótulos, visão mínima
  (iniciais e idade) para a fatia E.
- `src/lib/auth/permissions.ts` — `patientDoctorOptions` (só para a tela; o banco decide).
- `src/app/(app)/pacientes/*` — lista e busca (tela 10), cadastro, ficha com convênios, situação e pedido de
  exclusão (tela 11).
- `src/app/(app)/configuracoes/*` — pedidos de exclusão para o admin.
- `src/app/(app)/header.tsx` — link "Pacientes" para médico e secretária.
- `src/components/field.tsx` — campos alinhados no topo quando um vizinho tem dica.
- `tests/db/rls-fatia-c.test.ts`, `tests/unit/patients.test.ts`.

## Testes executados

- `npm run test:db`: **101 testes de RLS** passando (34 novos da fatia C).
- Conferência: afrouxei de propósito a leitura (qualquer membro), o escopo "operar" e a resposta da busca por CPF;
  11 testes falharam como esperado.
- `npm run test:unit`: 31 passando (8 novos).
- `npm run lint`, `npm run typecheck`, `npm run build`, `npm run check:secrets`: sem erros.
- Formulário de cadastro conferido em tela larga e de celular.

**Não testado ainda:** as telas contra o Supabase real (rede do container bloqueia `*.supabase.co`).

## Riscos conhecidos

1. Médico desativado: ninguém vê os pacientes dele até ser reativado. Transferência fica para depois.
2. A busca por CPF revela, a quem cadastra pacientes na org, que aquele CPF é paciente da organização (é o que S10
   pede). Mitigado com limite de 60/hora e registro de cada consulta.
3. Lista mostra até 200 pacientes; acima disso, a busca é necessária.

## Deploy

1. Colar `codigo/fatia-c-migracao-colar-no-supabase.sql` no SQL Editor do Supabase e executar (uma transação).
2. Nada muda na Vercel.

## Checklist manual (produção, após o merge)

- [ ] Como médico, cadastrar "Paciente Teste" com CPF de teste (ex.: 529.982.247-25) e um convênio.
- [ ] Buscar pelo nome e pelo CPF (com máscara): o CPF abre direto a ficha.
- [ ] Como outro médico da organização: a lista não mostra a paciente; cadastrar com o mesmo CPF avisa "já cadastrado".
- [ ] Como secretária com delegação: vê, edita e cadastra para o médico; sem delegação: tela "sem acesso".
- [ ] Como admin: menu sem "Pacientes"; em Configurações, o pedido de exclusão aparece sem dados da paciente.
- [ ] Pedir exclusão na ficha; como admin com MFA, executar; a paciente some da lista do médico.
