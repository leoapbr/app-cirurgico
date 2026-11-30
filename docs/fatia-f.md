# Fatia F — Convênios (relatório do item 13.1 do PRD)

Autorização do convênio com TUSS solicitado e autorizado, protocolos e status manual,
documentos em área privada, operadoras reais e a tabela TUSS completa da ANS com a
conferência dos códigos pela médica.

Migração: `supabase/migrations/20261201000100_fatia_f_convenios.sql` (roda depois da
`20261130000100`, que anonimiza cirurgias na exclusão LGPD).

## Regras implementadas

- **Operadoras**: Bradesco Saúde (ANS 005711), Care Plus (379956) e Omint (359661) entram no
  catálogo global, com o registro conferido na lista pública da ANS. As quatro operadoras
  fictícias ficam inativas: convênios já cadastrados com elas continuam, mas não entram em
  cadastros novos. Cada operadora real vem com um plano "Plano não especificado"; a organização
  cadastra os planos exatos (e operadoras que faltarem), que só ela vê.
- **Quem vê e mexe na autorização e nos documentos**: as mesmas pessoas da cirurgia (médico
  responsável e secretária delegada; alterar exige delegação "operar"). Equipe convidada, admin
  e outras organizações não veem. Regra no banco (RLS), com testes negativos.
- **Uma autorização ativa por cirurgia** (S7). "Nova solicitação" arquiva a anterior, que vira
  histórico e não se edita.
- **Status**: os 8 do PRD módulo 06 (não solicitada, solicitada, em análise, pendente, aprovada em
  parte, aprovada, negada, cancelada). Registro manual. Sair de "não solicitada" preenche a data
  de solicitação; aprovada/negada/em parte preenchem o retorno. Datas no futuro são recusadas.
- **Itens**: ao iniciar, cada procedimento da cirurgia vira um item com código e quantidade
  solicitados. Ao lado, código e quantidade autorizados (0 = negado). Enquanto não foi
  solicitada, os itens acompanham os procedimentos; depois, remover um procedimento mantém o item
  (é o que foi pedido). A tela sugere "aprovada", "negada" ou "aprovada em parte" pelos itens, mas
  quem grava é a pessoa.
- **Histórico da cirurgia** registra início, mudanças de status, protocolo, datas, itens e
  documentos. A senha e as observações aparecem só como "alterada", sem o conteúdo.
- **Documentos**: bucket privado `documentos`, caminho `<organização>/<cirurgia>/<arquivo>`. PDF,
  JPG ou PNG até 10 MB, com o tipo conferido pelo conteúdo do arquivo. Abrir gera uma URL
  assinada que vale 60 segundos. Tipos: pedido médico, laudo, guia, outro; podem ficar ligados
  à autorização.
- **Exclusão LGPD**: na cirurgia realizada que fica anonimizada, os documentos saem (podem ter
  dados da paciente) e a autorização perde senha e observações; operadora, protocolo, datas,
  status e itens ficam para faturamento.
- **Subestado de autorização** calculado no banco (`authorization_status`): "particular" quando a
  cirurgia não tem convênio, senão o status da autorização ativa.

## TUSS

- Fonte: consulta pública da ANS em https://consulta-ocl.apps.sa-1a.mendixcloud.com/p/ocl,
  tabela `tuss-22` (procedimentos e eventos em saúde), baixada em 30/11/2026: **5.969 códigos**,
  o mesmo total que a própria API informa. Dois têm fim de vigência em 31/12/2026.
- `scripts/tuss_ocl.py baixar <pasta>` baixa as páginas; `scripts/tuss_ocl.py sql <pasta> <versão>
  <data>` gera o SQL que preenche uma tabela temporária e chama `app_private.apply_tuss_import`.
  A função atualiza por código e encerra a vigência do que saiu da tabela (nunca apaga). Só o
  papel postgres importa; o app não consegue.
- Versão gravada: `2026-11` (rótulo nos procedimentos da cirurgia: "TUSS 2026-11").
- Na cirurgia, a busca TUSS é por código ou palavras, sem acento, só entre códigos vigentes.
- **Conferência pela médica** (`/catalogos/tuss`): para cada item da amostra de Ginecologia, a
  tela sugere códigos da tabela e o médico da organização confirma ("É este"), escolhe outro pela
  busca ou desfaz. O código conferido aparece primeiro na escolha de procedimentos e o item da
  amostra sai da lista. Secretária e admin só consultam.
- **Robótica**: a TUSS não tem código próprio para histerectomia nem endometriose por via
  robótica (os únicos robóticos são linfadenectomia pélvica e prostatovesiculectomia radical,
  desde 04/2026). Para os dois itens robóticos a tela sugere os códigos laparoscópicos; a médica
  decide. Confirmar com ela como a operadora quer o faturamento da robótica.

## Decisões para validar com a médica (negócio)

1. Sugestões TUSS da amostra (em `src/lib/authorizations.ts`), em especial os robóticos.
2. Senha da autorização visível para quem vê a cirurgia (médico e secretária), mas fora do
   histórico. Alternativa: mostrar só para quem altera.
3. Quem pode conferir TUSS: só médico. Alternativa: secretária delegada também.
4. Alerta do painel de autorizações: cirurgia em até 7 dias sem aprovação, e senha que vence antes
   da cirurgia.

## Decisões técnicas

- `authorizations` só nasce por `start_authorization` (arquiva a anterior e copia os itens).
  Atualização direta só nas colunas do formulário (grants por coluna), nunca apagar.
- Documentos: o arquivo é enviado pela sessão da pessoa (sem service role); as políticas do
  Storage chamam `can_access_document_path`, que confere organização e cirurgia no caminho.
- Arquivos órfãos (rascunho descartado, paciente excluída): o app apaga do Storage quando
  consegue; o que sobra fica em `app_private.storage_purge_queue` para limpeza pela plataforma.
- `procedures.search_text` (gerada, sem acento) para buscar na TUSS sem extensão nova.
- Planos da organização: `payers` e `payer_plans` ganharam `organization_id` (nulo = global).

## Arquivos

- Banco: migração acima; `tests/db/rls-fatia-f.test.ts` (15 testes); shim do Storage em
  `tests/db/supabase-shim.sql`; testes C e D ajustados para usar operadoras ativas.
- Regras e textos: `src/lib/authorizations.ts`, `src/lib/payers.ts`, rótulos do histórico em
  `src/lib/surgeries.ts`.
- Telas: abas "Convênio e TUSS" e "Documentos" (`cirurgias/authorization-panel.tsx`), ações
  (`authorization-actions.ts`, `document-actions.ts`), rota de abertura
  `cirurgias/[id]/documentos/[docId]`, painel `/autorizacoes` (tela 14, novo item no menu),
  busca TUSS na etapa de procedimentos, operadoras e planos em `/catalogos`, conferência em
  `/catalogos/tuss`.
- `next.config.ts`: limite de 11 MB para o envio de documentos.
- `scripts/tuss_ocl.py`.

## Testes executados

- Banco (Postgres 16 local com RLS): 178 passando, 15 novos da fatia F.
- Unitários: 54 passando (8 novos).
- typecheck, lint, build e check:secrets sem erro.
- Importação completa da TUSS testada no banco local: 5.969 códigos; repetir a importação não
  muda nada.
- Telas logadas não foram abertas contra o Supabase real (o banco de produção ainda não tem a
  migração).

## Riscos conhecidos

- Arquivos que ficam na fila de limpeza não são apagados automaticamente ainda (precisa de uma
  rotina com chave de serviço). Hoje só há dados fictícios.
- Sem antivírus no envio: o tipo é conferido pelo conteúdo e o arquivo nunca é servido pelo
  domínio do app, só por URL assinada do Storage.
- A consulta pública da ANS não informa versão da tabela; usamos a data da consulta.

## Variáveis (nomes apenas)

Nenhuma nova.

## Deploy

1. Colar `fatia-f-migracao-colar-no-supabase.sql` no SQL Editor do Supabase e rodar.
2. Importar a TUSS (`tuss-2026-11-importacao.sql`, ~520 KB) no SQL Editor, ou pelo conector.
3. Merge do PR (a Vercel publica).

## Checklist manual (produção, após o merge)

- Cadastrar convênio Bradesco Saúde numa paciente fictícia; as fictícias não aparecem mais.
- Criar cirurgia com esse convênio, iniciar a autorização, mudar para "solicitada" e conferir
  a data e o histórico.
- Registrar quantidade autorizada menor que a pedida e ver a sugestão "aprovada em parte".
- Enviar um PDF, abrir e baixar; remover.
- Ver a cirurgia em `/autorizacoes`.
- Conferir um código TUSS em `/catalogos/tuss` e ver que ele aparece primeiro na escolha de
  procedimentos.
