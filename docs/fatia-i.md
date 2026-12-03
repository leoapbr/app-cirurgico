# Fatia I: Financeiro (PRD módulos 12 e 13)

Conta de faturamento por cirurgia, recebimentos, glosas e recursos, regras de honorários e o painel
financeiro. É **controle e registro**: nenhum valor é transferido pelo app.

## Regras implementadas

- **A conta nasce com a cirurgia realizada**: ao marcar "realizada", a cirurgia ganha a conta com o
  convênio e o plano da paciente naquele momento (ou "Particular"). Cirurgias já realizadas antes
  desta fatia ganham a conta ao aplicar o SQL.
- **Quem mexe**: as mesmas pessoas que operam a cirurgia (médico responsável e secretária com
  delegação "operar"). Quem só vê a cirurgia lê a conta, mas não altera.
- **Faturamento** (aba Faturamento da cirurgia): valor previsto, valor faturado, data do faturamento,
  protocolo, "em análise na operadora" e observações. Valor faturado e data andam juntos; a data
  nunca fica no futuro.
- **Recebimentos**: data e valor, vários por conta (pagamento parcial). Apagar um lançamento
  recalcula a situação; a auditoria guarda o registro.
- **Glosas**: valor e motivo. Caminhos possíveis: glosada → em recurso (protocolo e data do recurso)
  → revertida (valor recuperado, por padrão o total) ou aceita (perdida). Também pode ser aceita
  direto, sem recurso. Glosa aceita, ou a parte não recuperada de uma revertida, reduz o que a
  operadora deve.
- **Situação da conta** (calculada pelo banco, nesta ordem):
  1. sem data de faturamento: **A faturar**;
  2. alguma glosa em recurso: **Em recurso**;
  3. alguma glosa aberta: **Glosado**;
  4. recebido cobre o devido (faturado menos glosa perdida): **Pago**;
  5. recebeu alguma coisa: **Pago parcialmente**;
  6. marcada "em análise": **Em análise**; se não, **Faturado**.
- **Honorários**: cada profissional que aceitou o convite da equipe recebe pela regra que vale para
  ele, a partir do valor da conta:
  - **Previsto**: percentual sobre o valor faturado (ou o previsto, enquanto não faturou); regra
    fixa, o valor fixo.
  - **Distribuível**: percentual sobre o que já foi recebido; regra fixa, proporcional ao que já
    entrou do devido.
  - **Pago**: o que a equipe registrou como pago ao profissional (data, valor e observação).
  - **Pendente**: distribuível menos pago.
- **Regras de honorários** (`/configuracoes/honorarios`): percentual (até 100%) ou valor fixo, por
  função na equipe, por profissional e/ou por procedimento, com início e fim de vigência. A data que
  decide a vigência é a da cirurgia. Vale a regra mais específica: profissional vence procedimento,
  que vence função; no empate, a regra da equipe de um médico vence a da organização, e depois a de
  início mais recente. Regra não se apaga, desativa.
- **Quem configura regra**: o médico, para a própria equipe (cirurgias em que é o responsável); o
  administrador, com verificação em duas etapas, para a organização toda ou para qualquer equipe.
  A secretária delegada vê as regras da equipe; não altera.
- **Painel** (`/financeiro`): a faturar, faturado, recebido, pendente, glosado (e em recurso), glosa
  perdida e recuperada, honorários previstos, distribuíveis e pagos. Quebras por convênio, por mês e
  por médico, tabela de honorários por profissional e a lista de contas com filtro de situação.
  Filtros: período (data da cirurgia), médico e convênio.
- **LGPD**: o administrador sem papel de médico ou secretária vê só números agregados, sem pacientes
  nem cirurgias. O histórico da cirurgia registra faturamento, recebimentos, glosas e pagamentos de
  honorário.

## Para a médica validar

1. A base do honorário: previsto sobre o faturado e distribuível sobre o recebido. Algumas equipes
   repassam só depois de receber; outras pagam o previsto. Hoje o app mostra os dois.
2. A ordem de especificidade das regras (profissional > procedimento > função; equipe > organização).
3. As situações da conta e a ordem acima (por exemplo, uma conta com glosa aberta e parte recebida
   aparece como "Glosado", não "Pago parcialmente").
4. Quem pode configurar regras (médico para a própria equipe; admin para todas).
5. Se a regra fixa deve ser proporcional ao recebido (hoje é) ou paga inteira ao receber qualquer
   valor.

## Fica para depois

- Importar o demonstrativo de pagamento da operadora (XML TISS) e conciliar automaticamente.
- Emissão de nota fiscal e repasse bancário (fora do escopo: o app só registra).
- Exportar o relatório em planilha.

## Testes

- `tests/db/rls-fatia-i.test.ts` (8): conta nasce ao realizar com o convênio e isolamento entre
  organizações; faturar (valor e data juntos, nunca no futuro, quem só vê não altera);
  recebimentos parcial e total e recálculo ao apagar; glosa, recurso, reversão e aceite; quem cria
  regra; previsto, distribuível e regra mais específica; profissional sem regra; painel, quebras e
  números do admin.
- `tests/unit/finance.test.ts`: valores em reais, formatação e validação dos formulários.

## Deploy

Colar `fatia-i-migracao-colar-no-supabase.sql` no SQL Editor **depois** do SQL da fatia H. Ele cria
as tabelas, as regras de acesso e as contas das cirurgias já realizadas. Se o editor perguntar
sobre RLS, escolher "Run without RLS" (as tabelas já ativam RLS no próprio script).

## Conferência manual

- Numa cirurgia realizada, aba Faturamento: informar valor previsto e salvar (situação "A faturar").
- Informar valor faturado e data: "Faturado". Lançar um recebimento parcial: "Pago parcialmente".
- Registrar uma glosa: "Glosado". Registrar recurso e depois reverter: volta ao cálculo normal.
- Em Regras de honorários, criar "Auxiliar, 30%": a tabela de honorários da cirurgia mostra o
  previsto e o distribuível do auxiliar. Registrar um pagamento: o pendente cai.
- Em Financeiro, conferir os totais e filtrar por convênio e por situação.
