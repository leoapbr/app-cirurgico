# Fatia G: Comunicação (modo sandbox)

Avisos e lembretes à equipe, com fila, histórico e reenvio. Nada sai de verdade ainda: e-mail e
WhatsApp ficam em **sandbox** (o envio é simulado e registrado) até escolhermos o provedor oficial
(PRD §14). Os avisos dentro do app são reais.

## Regras implementadas

- **Uma fila só** (`notifications`): cada mensagem guarda canal, destinatário, modelo, dados não
  sensíveis (`payload`), status, tentativas e erro. O texto é montado na tela a partir do modelo,
  igual na caixa de saída, na aba Mensagens e nos avisos.
- **Sem dado da paciente**: o conteúdo leva só código da cirurgia, data, hospital e função. Detalhes
  ficam atrás do login.
- **Modelos** (`notification_templates`): cada modelo por canal tem os campos obrigatórios e se está
  aprovado. Modelo inexistente, desativado, não aprovado ou com campo faltando falha com motivo
  claro. WhatsApp está cadastrado mas **não aprovado** (mostra a regra do modelo aprovado do PRD).
- **Lembretes à equipe confirmada**: N dias antes (padrão 7, ajustável em Configurações, 0 desliga)
  às 8h, 1 dia antes às 8h e no dia às 6h (horário de São Paulo). Vão por e-mail e aviso no app;
  WhatsApp só se o modelo estiver aprovado e a pessoa tiver aceitado. Cada lembrete sai uma vez.
- **Eventos**: resposta da equipe avisa médico e secretárias da cirurgia; aceite gera e-mail de
  confirmação da escala; cancelamento e reagendamento avisam gestores e equipe (menos quem fez) e
  cancelam lembretes pendentes.
- **Checklist**: item manual que vence amanhã ou já venceu vira aviso ao responsável (pessoa ou
  papel), uma vez por prazo, a partir das 7h.
- **Opt-out**: em Minha conta, cada pessoa escolhe receber lembretes por e-mail e WhatsApp. Vale só
  para lembretes (acompanhamento); mensagens transacionais (convite, cancelamento) sempre saem.
  Bloqueadas aparecem como "Bloqueado (opt-out)".
- **Falha e reenvio**: o provedor simulado recusa destinatários `@falha.invalid`. Nova tentativa em
  5, 10 min; na 3ª falha fica "Falhou" e médico ou secretária com delegação pode reenviar.
  Pendentes podem ser canceladas.
- **Despachante**: roda no próprio banco a cada 10 minutos (pg_cron), enfileira lembretes e processa
  a fila.
- **Telas**: `/comunicacao` (caixa de saída com filtros e modelos, para médico e secretária),
  `/avisos` (avisos da pessoa, com contador no menu), aba Mensagens na cirurgia, preferências em
  `/conta#avisos` e "Lembretes à equipe" em Configurações.
- **Quem vê**: a pessoa vê os próprios avisos; mensagens de uma cirurgia, quem acessa a cirurgia.

## Ajuste do checklist (incluído aqui)

Itens de GO combinados em 25/11 que faltavam no modelo: exames pré-operatórios prontos (5 dias),
risco cirúrgico avaliado (médico, 5), termo de consentimento assinado (médico, 2) e reserva de
sangue quando indicada (2). "Documentos e exames reunidos" virou "Documentos reunidos (pedido, guia,
laudos)". Entram no modelo de todas as organizações; cirurgias já agendadas recebem pelo botão
"Trazer itens novos do modelo".

## Para a médica validar

1. Horários dos lembretes (8h, 8h e 6h) e o padrão de 7 dias antes.
2. Opt-out só para lembretes, não para avisos de cancelamento e convites.
3. Os 4 itens de GO acrescentados ao checklist, prazos e responsáveis.
4. Escolha do provedor de e-mail e de WhatsApp (questão aberta do PRD §14).

## Fica para depois

- Envio real (provedor oficial, modelos WhatsApp aprovados pela Meta).
- Mensagens à paciente (pré-cirurgia, pós-alta): fatia H / MVP 2.

## Testes

- `tests/db/rls-fatia-g.test.ts`: fila, lembretes com horário simulado, sem dado da paciente,
  modelo inválido, opt-out, falha com backoff e reenvio, eventos, checklist, permissões.
- `tests/unit/communication.test.ts`: textos, máscara de destinatário e links.

## Deploy

Colar `fatia-g-migracao-colar-no-supabase.sql` no SQL Editor. Ele cria a extensão pg_cron e agenda
o despachante. Se o editor perguntar sobre RLS, escolher "Run without RLS" (as tabelas novas já
ativam RLS dentro do próprio script).

## Conferência manual

- Agendar uma cirurgia com equipe confirmada: aba Mensagens mostra lembretes na fila.
- Recusar um convite: médico vê aviso em `/avisos` com contador no menu.
- Cancelar a cirurgia: lembretes pendentes ficam "Cancelado".
- Em `/conta#avisos`, desligar lembretes por e-mail: próximos lembretes ficam "Bloqueado (opt-out)".
