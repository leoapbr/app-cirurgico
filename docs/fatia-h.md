# Fatia H: Pós-alta (PRD módulos 09 e 10)

Data de alta, pesquisa pós-alta à paciente por link seguro, alertas com responsável, tarefas e o
painel de acompanhamento. O envio à paciente usa a fila da fatia G, ainda em **sandbox**: enquanto
o provedor oficial não está ligado, a secretária copia o link e manda à mão.

## Regras implementadas

- **Chave de envio** (topo de `/configuracoes/pesquisa`, desde 2026-12-24): o envio do questionário
  começa **desativado** em toda organização. Desativado, a alta é registrada normalmente, mas a
  pesquisa não é agendada, as já agendadas são canceladas e "Enviar agora" é recusado; pesquisas já
  enviadas continuam valendo. Quem liga e desliga: médico ou admin com verificação em duas etapas.

- **Alta** (aba Pós-alta da cirurgia): só em cirurgia realizada, nunca no futuro nem antes da
  cirurgia. Pode ser corrigida; o histórico registra a alta e cada correção. Quem registra: médico
  responsável ou secretária com delegação "operar".
- **Sem alta, sem pesquisa**: a pesquisa só é agendada quando a alta é registrada. Cirurgias
  realizadas sem alta aparecem no painel ("realizadas sem alta").
- **Disparo**: no dia seguinte à data efetiva da alta, às 9h de São Paulo (alta registrada tarde:
  sai na próxima rodada do despachante, a cada 10 minutos). Canal: e-mail da paciente; sem e-mail,
  WhatsApp (que ainda não tem modelo aprovado, então a fila mostra a falha); sem contato, a pesquisa
  fica "Paciente sem contato" até alguém completar o cadastro e clicar "Enviar de novo".
- **Link seguro**: 256 bits, vale 7 dias, uma resposta só. O banco guarda só o hash; o link em
  claro fica fora da API, para o envio e para quem opera a cirurgia copiar. A página da paciente
  não mostra nada da cirurgia nem dela, e orienta procurar urgência (192) em emergência.
- **Conteúdo da fila**: só o nome da organização e o prazo. Nada da paciente nem o link.
- **Opt-out da paciente**: "Paciente não quer receber a pesquisa" na aba Pós-alta. A pesquisa fica
  "bloqueada".
- **Questionário** (`/configuracoes/pesquisa`): as 6 perguntas do PRD, editáveis por médico ou admin
  com verificação em duas etapas (como o checklist). Cada pesquisa guarda a cópia das perguntas do
  envio, então mudar o questionário não altera respostas antigas.
- **Critérios de alerta** (sugestão, a validar pela médica):
  - "Como você está se sentindo?" = "Não estou me sentindo bem" → sintoma
  - "Está sentindo dor?" = "Intensa" → sintoma
  - "Consegue seguir as orientações?" = "Não" → pedido de contato
  - "Dificuldade ou desconforto?" = "Sim" → sintoma
  - Dúvida (texto) preenchida → dúvida
  - "Gostaria de contato da equipe?" = "Sim" → pedido de contato
- **Alerta e tarefa**: uma resposta com critério abre um alerta (sintoma = prioridade alta;
  contato = média; dúvida = baixa) e uma tarefa: sintoma vai para o médico, com prazo no mesmo dia;
  contato e dúvida vão para a secretária "operar" (ou o médico), com prazo no dia seguinte. Médico e
  secretárias recebem aviso no app. O alerta registra quem viu e quem resolveu, com a nota do que foi
  feito.
- **Tarefas**: manuais também, com responsável (médico ou secretária ativa), prioridade e prazo.
  Não se apagam: concluem ou cancelam.
- **Painel** (`/acompanhamento`): pesquisas enviadas, taxa de resposta, pedidos de contato, alertas
  em aberto e tempo médio até resolver, tarefas abertas e atrasadas, realizadas sem alta, sem
  contato, expiradas e opt-out. Filtros por período (data da alta), médico e hospital.
- **Quem vê**: as mesmas pessoas da cirurgia. Admin (com MFA) vê só os números da organização,
  sem pacientes (LGPD). Equipe convidada não vê o pós-alta.
- **Exclusão da paciente (LGPD)**: a cirurgia realizada anonimizada perde a pesquisa e o alerta;
  a tarefa fica, sem vínculo nem nota.

## Para a médica validar

1. As 6 perguntas e as opções de resposta.
2. Os critérios de alerta acima e as prioridades.
3. Quem recebe cada tarefa e o prazo (sintoma: médico, no dia; contato e dúvida: secretária, no dia
   seguinte).
4. O horário do envio (9h do dia seguinte à alta) e a validade do link (7 dias).
5. O texto de emergência da página da paciente.

## Fica para depois

- Envio real (provedor oficial) e lembrete à paciente que não respondeu.
- Orientações pré-operatórias aprovadas para a paciente (mensagem pré-cirurgia).
- Validação de identidade da paciente além do link (PRD: "validar identidade e canal").

## Testes

- `tests/db/rls-fatia-h.test.ts` (14): questionário e permissões, sem alta não dispara, alta só em
  realizada e nunca no futuro, horário do disparo, conteúdo da fila sem dado da paciente, link fora
  da API, sem contato e reenvio, opt-out, resposta sem conta, validação, resposta única, alerta e
  tarefa por tipo, quem viu e quem resolveu, expiração, tarefas manuais, painel e isolamento entre
  organizações, exclusão da paciente.
- `tests/unit/followup.test.ts`: validação do questionário, alta e tarefa, critérios e avisos.

## Deploy

Colar `fatia-h-migracao-colar-no-supabase.sql` no SQL Editor. Ele cria as tabelas, as 6 perguntas
para cada organização existente e troca o ciclo do despachante (que passa a enviar e expirar
pesquisas). Se o editor perguntar sobre RLS, escolher "Run without RLS" (as tabelas já ativam RLS
no próprio script).

## Conferência manual

- Marcar uma cirurgia como realizada: a aba Pós-alta pede a alta; o painel mostra "realizadas sem alta".
- Registrar a alta com data de ontem: em até 10 minutos a pesquisa fica "Aguardando resposta".
- "Mostrar link da pesquisa", abrir numa janela anônima e responder com dor "Intensa": o alerta e
  a tarefa aparecem na aba e no painel; o médico recebe aviso em Avisos.
- Resolver o alerta com uma nota: o histórico da cirurgia registra.
