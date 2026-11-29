# Fatia E — Equipe e agenda (relatório do item 13.1 do PRD)

Escopo entregue: equipe da cirurgia com convites por e-mail, aceite e recusa pelo link sem conta, visão reduzida
para quem participa, subestado da equipe, conflitos de agenda entre organizações, avisos idempotentes e
conexão com o Google Agenda com sincronização idempotente.

Base: "MVP 1 — Modelo de dados e mapa de telas" (telas 4, 15, aba Equipe da 9 e conexão Google da 16; tabelas
`surgery_team`, `schedule_conflicts`, `notifications`, `calendar_connections`, `calendar_events` e a função
`busy_slots`) e "Matriz de permissões por papel – MVP 1" (S2, S4, S12, S13, S14, S15, P2, P3, P5, P7).

## Regras implementadas

| Ação | Quem pode | Onde é garantido |
|---|---|---|
| Montar a equipe, enviar, reenviar e prorrogar convites, substituir, remover | Médico responsável; secretária com delegação "operar" | Funções do banco (`add_team_member`, `issue_team_invite`…) + `can_access_surgery(…, true)` |
| Ver a equipe na cirurgia | Quem vê a cirurgia (inclui secretária "ver") | RLS `surgery_team_select` |
| Escrever direto na tabela da equipe | Ninguém (só pelas funções) | Sem GRANT de escrita |
| Aceitar ou recusar pelo link | Quem tem o link, com ou sem conta (P2/S15) | `respond_team_invite` (anon e autenticado) |
| Ver a prévia do link | Quem tem o link: organização, médico, função, data, hora e hospital. Nada da paciente (S4) | `get_team_invite` |
| Ver as próprias participações | A conta vinculada ao cadastro de profissional, em qualquer organização | `my_surgery_assignments` |
| Ver a cirurgia, a paciente ou a equipe pelas tabelas, sendo só participante | Ninguém | RLS (o convidado não ganha acesso às tabelas) |
| Ver dados da paciente sendo participante | Cirurgião principal e anestesista: nome e nascimento; demais funções: iniciais e idade (P3) | `my_surgery_assignments` |
| Ver conflitos de agenda | Quem vê a cirurgia; mostra só "ocupado das X às Y", sem paciente, código nem organização (S13) | `team_conflicts` |
| Ignorar conflito | Quem opera a cirurgia, com motivo (5+ caracteres, P5) | `ignore_team_conflict` |
| Ver "ocupado" de um médico fora desta agenda | O próprio médico e a secretária delegada dele | `busy_slots` |
| Conexão e eventos do Google | Só a própria pessoa | RLS `user_id = auth.uid()` |
| Configurar funções obrigatórias | Admin com MFA | RLS de `organizations` (fatia A) |

## Como a equipe funciona

- **Montar:** escolhe-se um profissional do diretório da organização e a função. O médico responsável entra com um
  clique como cirurgião principal, já confirmado. Se ele ainda não está no diretório e é quem está usando o app,
  entra nessa hora; a secretária não cria o cadastro do médico por ele.
- **Convites:** no rascunho, a equipe fica montada sem envio. Ao agendar, os convites saem por e-mail. Incluir alguém
  numa cirurgia já agendada envia na hora. O link vale 7 dias e nunca passa do início da cirurgia (S14); reenviar
  gera link novo e o anterior para de funcionar, com nova data limite opcional.
- **Sem e-mail:** o profissional aparece como "confirmar por telefone" e quem coordena registra a resposta, dizendo
  como ela chegou. Isso também serve para confirmações por WhatsApp ou telefone de quem tem e-mail.
- **Resposta:** aceitar ou recusar pelo link, sem conta. Quem já aceitou pode desistir antes da cirurgia, com motivo.
  Quem tem conta vinculada responde também em **Minhas participações**.
- **Substituir:** a pessoa antiga fica "substituída" com motivo e a nova entra na mesma função, já convidada.
- **Reagendar (data ou hospital):** quem tinha aceitado volta para "pendente" e recebe o pedido de reconfirmação. O
  médico responsável continua confirmado.
- **Cancelar:** o médico responsável (se não foi ele) e a equipe avisada recebem o aviso com a nota justificativa e
  a previsão de nova data, sem dado da paciente. O link do convite passa a dizer "cirurgia encerrada".

### Subestado da equipe (calculado, nunca gravado à mão)

| Situação | Regra |
|---|---|
| Sem equipe | Ninguém na equipe |
| Recusa na equipe | Alguém recusou e ainda não foi substituído (aparece primeiro no Início) |
| Aguardando equipe | Algum convite pendente |
| Falta função obrigatória | Todos responderam, mas falta confirmar uma função obrigatória |
| Equipe completa | Funções obrigatórias confirmadas e nenhum pendente ou recusa |

As funções obrigatórias ficam em Configurações → Equipe obrigatória (padrão: cirurgião principal e anestesista, P7).

### Conflito de agenda

Para o médico responsável e cada pessoa da equipe com conta, o banco procura outras cirurgias agendadas que se
sobrepõem, **em qualquer organização**, contando onde a pessoa é responsável ou está na equipe (convite enviado ou
aceito). A tela mostra só o horário ocupado. Ignorar exige motivo e vale para aquele horário: se a data mudar, o
conflito volta. Na agenda em semana, aparecem blocos "Ocupado" do médico em outras agendas.

## Google Agenda

- Cada pessoa conecta a própria conta em **Minha conta → Google Agenda** (OAuth com escopo só de eventos).
- O que vai para o Google: as cirurgias agendadas em que a pessoa é responsável, as que aceitou como equipe e,
  para a secretária, as dos médicos que delegaram a ela (S12).
- O evento leva código, função, horário, hospital, organização e médico responsável. **Nunca** o nome da paciente
  nem o procedimento (o Google é um terceiro).
- **Idempotente:** o id do evento no Google é fixo por cirurgia (`cir` + uuid); cada evento guarda o hash do
  conteúdo. Rodar de novo não duplica nem reenvia o que não mudou. Cirurgia cancelada, realizada ou recusada sai do
  Google. Desconectar remove os eventos criados pelo app e revoga a permissão.
- **Quando sincroniza:** ao conectar; quando a pessoa agenda, reagenda, cancela, registra realização ou responde a
  convite; e ao abrir Agenda ou Minhas participações (no máximo a cada 10 minutos). Botão "Sincronizar agora".
- O refresh token é cifrado no servidor (AES-256-GCM) com `GOOGLE_TOKEN_KEY` antes de ir ao banco.

## Correções do teste de 29/11

1. **Realização antes do horário:** o banco agora só aceita registrar realização depois do horário marcado, e a data
   efetiva não pode ser anterior ao dia agendado. A tela só mostra o formulário depois do horário.
2. **Histórico de permissões sem tradução** ("criou hospitals"): hospitais, procedimentos e perfis agora aparecem
   traduzidos em Configurações.

## Decisões para validar com a médica (negócio)

1. **Quem vê o quê da paciente.** A matriz definiu anestesista (nome e nascimento) e auxiliar/instrumentador
   (iniciais e idade). Coloquei **cirurgião principal** (quando não é o responsável) com nome e nascimento, e
   **neonatologista** e "outra função" com iniciais e idade.
2. **Convites só saem ao agendar.** No rascunho a equipe é montada, mas ninguém é avisado. Assim ninguém recebe
   convite de cirurgia que talvez não aconteça.
3. **Reagendar pede reconfirmação de todos que aceitaram**, inclusive se só o hospital mudou.
4. **Recusa sem conta não exige motivo**; desistir depois de aceitar exige.
5. **O e-mail do convite não leva o procedimento**, só data, hora, hospital, função e médico. O procedimento aparece
   depois do login, em Minhas participações.

## Decisões técnicas

| Decisão | Por quê |
|---|---|
| Escrita na equipe só por funções do banco (sem GRANT de insert/update) | Cada transição (enviar, responder, substituir) tem regras e histórico; assim ninguém pula etapa pela API. |
| O convidado não ganha leitura nas tabelas de cirurgia, paciente ou equipe | A visão reduzida (S2/P3) sai pronta da função `my_surgery_assignments`; ampliar o RLS exporia a linha inteira. |
| Subestados `team_status` e `conflict_status` como funções (colunas calculadas da API), não como colunas gravadas | Nunca ficam desatualizados; a agenda pede `select=…,team_status,conflict_status`. |
| Link do convite guarda só o hash (SHA-256), como nos convites das fatias A e B | Quem lê o banco não consegue usar o link. |
| `notifications` com `idempotency_key` única | Clique duplo ou nova tentativa não manda o mesmo e-mail duas vezes; falha pode ser tentada até 3 vezes. |
| Sincronização do Google com a sessão de cada pessoa (sem service role) | Mantém a regra "sem service role no app". Consequência: mudanças feitas por outra pessoa chegam ao Google na próxima visita ou ação dela (risco 1). |
| `calendar_events.surgery_id` sem chave estrangeira | Se a cirurgia for apagada (rascunho ou exclusão LGPD), a linha continua para o app remover o evento no Google. |
| Checagem do Google free/busy ficou de fora | A checagem interna entre organizações já cobre as cirurgias do app; free/busy do Google pede ler a agenda inteira da pessoa (escopo maior). |

## Arquivos

- `supabase/migrations/20261129000100_fatia_e_equipe_agenda.sql` — tipos, 5 tabelas, RLS, funções de equipe,
  convite, resposta, visão reduzida, conflitos, `busy_slots`, subestados, avisos, feed do Google e a correção da
  realização.
- `src/lib/team.ts` — rótulos, situação de cada pessoa, texto do convite.
- `src/lib/notify.ts` — envio de aviso idempotente.
- `src/lib/google/*` — OAuth, Calendar API, cifra do token e plano de sincronização.
- `src/app/api/google/{conectar,retorno}` — conexão com o Google.
- `src/app/(app)/cirurgias/team-*.ts(x)` — aba Equipe, ações e envio de convites; `cirurgias/[id]/equipe` — etapa 4 do rascunho.
- `src/app/equipe/[token]` — tela 4 (pública).
- `src/app/(app)/minhas-participacoes` — tela 15.
- `src/app/(app)/conta/google-*` — conexão Google na tela 16.
- Agenda (selos de equipe/conflito e "ocupado" na semana), Início (equipe e conflitos, convites para você),
  Configurações (equipe obrigatória e traduções do histórico).
- `tests/db/rls-fatia-e.test.ts`, `tests/unit/team.test.ts`.

## Testes executados

- `npm run test:db`: **160 testes de RLS** passando (22 novos da fatia E).
- Conferência: liberei de propósito a leitura da equipe para todos, o nome completo da paciente para todas as
  funções e o `busy_slots` para qualquer um; 4 testes falharam como esperado.
- `npm run test:unit`: 46 passando (7 novos).
- `npm run lint`, `npm run typecheck`, `npm run build`, `npm run check:secrets`: sem erros.
- Tela pública do convite conferida no navegador (computador e celular) com dados simulados.

**Não testado ainda:** as telas logadas contra o Supabase real e o Google de verdade (a rede do container bloqueia
`*.supabase.co` e o Google).

## Riscos conhecidos

1. Mudança feita por outra pessoa (ex.: secretária reagenda) só chega ao Google do médico quando ele abrir o app
   ou agir. Para sincronizar sozinho seria preciso um job agendado com chave de serviço (Vercel Cron), que o app
   evita até agora.
2. A agenda calcula equipe e conflito por cirurgia na hora; com centenas de cirurgias no período, a página fica
   mais lenta. Há índice para a busca de horários ocupados.
3. Quem não tem conta no app não entra na checagem de conflito (o banco não sabe da agenda dela).
4. O aviso de recusa ainda não sai por e-mail para quem coordena; a recusa aparece no Início e na agenda.
5. O modo sandbox de e-mail continua: para testar o link, use "Reenviar convite" na aba Equipe e copie o link.

## Variáveis (nomes apenas)

`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKEN_KEY` (opcionais; sem elas o Google aparece como
"ainda não disponível").

## Deploy

1. Colar `codigo/fatia-e-migracao-colar-no-supabase.sql` no SQL Editor do Supabase e executar (uma transação).
2. Para o Google (opcional, pode ficar para depois): criar no Google Cloud um cliente OAuth "Aplicativo da Web" com a
   URI `https://app-cirurgico.vercel.app/api/google/retorno`, ativar a Google Calendar API, configurar a tela de
   consentimento (modo de teste, com os e-mails de teste) e cadastrar as três variáveis na Vercel.

## Checklist manual (produção, após o merge)

- [ ] Como médica: abrir uma cirurgia agendada → aba Equipe → "Incluir … como cirurgião principal" → aparece confirmado.
- [ ] Incluir uma anestesista do diretório → "Reenviar convite" → copiar o link (modo demonstração).
- [ ] Abrir o link numa janela anônima: vê data, hora, hospital e função, nada da paciente → aceitar.
- [ ] Voltar à aba Equipe: anestesista confirmada, selo "Equipe completa"; o Histórico mostra quem respondeu.
- [ ] Reagendar: a anestesista volta para "pendente" com pedido de reconfirmação; selo "Aguardando equipe".
- [ ] Incluir alguém sem e-mail e registrar "confirmou por telefone".
- [ ] Como a anestesista com conta vinculada: Minhas participações mostra a cirurgia com nome e nascimento da paciente;
      como instrumentador, só iniciais e idade.
- [ ] Criar outra cirurgia no mesmo horário em outra organização com a mesma anestesista: aparece o conflito
      "ocupado das X às Y"; ignorar com motivo.
- [ ] Cancelar uma cirurgia com equipe: o log (sandbox) mostra o aviso para a equipe.
- [ ] Tentar registrar realização antes do horário: o formulário não aparece.
- [ ] Configurações: o histórico mostra "criou hospital" (traduzido) e a seção "Equipe obrigatória" salva.
