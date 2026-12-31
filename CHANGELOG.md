# Changelog

## 2026-12-31 - WhatsApp: resposta mais rápida, lembretes e cardápio novo

- O bot espera 6 segundos, e não 15, antes de responder (`BATCH_QUIET_MS`). Se o cliente escreve mais enquanto o modelo pensa, sai uma resposta só, com tudo.
- Pix ou link enviado e não pago: lembrete em 10 minutos, até as 22h. Pedido começado e parado: 15 minutos.
- Pedido pronto: lembrete 15 minutos depois do aviso, com endereço, horário e o que falta pagar. Não vai para quem já respondeu nem para entrega sem valor em aberto (`pedido-pronto.ts`).
- Cardápio com o preço do cento primeiro e só os sabores disponíveis, com a quantidade quando há estoque contado. O que acabou só é citado se o cliente pedir.
- Preço respondido na medida da pergunta ("O cento é 100 reais!"), calculado pelo código (`agent/preco.ts`). Valor inventado escrito como "90 reais" também é barrado.
- Reiniciar o bot não perde mais mensagem de cliente: ao conectar, responde o que ficou sem resposta nos últimos 10 minutos.

## 2026-12-30 - Aviso automático de vagas ao salvar o estoque

- Uma lista de clientes que ouviram "encerrado" fica esperando. Ao salvar uma nova contagem, o bot avisa um por vez, a cada 2 minutos, com os salgados livres naquele momento.
- Não recebe quem já tem pedido ou já voltou a falar. Espera se a Vizinha está na conversa, se o dia está fechado ou fora das 8h às 22h. Dá para cancelar na tela do estoque.

## 2026-12-30 - Site explica por que a data não pode ser escolhida

- Ao escolher um dia fechado, o site mostra o motivo cadastrado na data especial e o próximo dia com atendimento. Antes, voltava sozinho para outra data.
- Também explica folga da semana, loja pausada hoje, antecedência e dia sem horário. Os próximos dias aparecem mesmo depois de um recesso de um mês.

## 2026-12-30 - Estoque: só o que falta

- A coluna "Encomendado" virou "Falta fazer" e não soma mais o que já ficou pronto ou foi entregue.
- "Tem agora" baixa sozinho quando o pedido fica pronto. Vale até a próxima contagem digitada.

## 2026-12-30 - Pix automático da provisão

- Análise > Provisão envia os 10% por Pix, todo dia no horário escolhido, para a chave cadastrada, e registra sozinha o que saiu.
- Desligado até cadastrar a chave Pix e um Pix de teste de R$ 1,00 chegar. Senha própria (`PROVISAO_PASSWORD`), limite por dia, histórico e aviso no WhatsApp da loja.
- Um envio por vez. Sem certeza de que o Pix saiu, nada é reenviado: o painel pede para conferir o extrato.
- Segunda metade paga depois da transferência não faz a primeira voltar a contar. Pedido cancelado sai da provisão.
- Servidor do site: `MP_PAYOUTS_PRIVATE_KEY` (Ed25519, com a chave pública cadastrada pelo Mercado Pago) e `PROVISAO_PASSWORD`. Banco: aplicar `20261230160000_pix_provisao` antes de publicar.

## 2026-12-30 - Painel: valores sem a taxa do Mercado Pago

- Recebido, falta receber, valores do pedido e provisão aparecem sem a taxa da forma de pagamento, que não é faturamento da loja. Nada muda no que o cliente paga.
- A provisão mostrada é 10% do valor sem taxa, também para pagamentos antigos ainda não transferidos.
- O pedido aberto mostra, em letra pequena, o valor que está no comprovante do cliente.
- Ao editar o pedido, "quanto o cliente já pagou" é sem a taxa.

## 2026-12-30 - WhatsApp: Vizinha Bot e encomenda só com pagamento

- O bot se apresenta como Vizinha Bot (atendimento automático) antes da primeira resposta de cada conversa, e avisa que a encomenda só é confirmada com o pagamento.
- Quem diz que vai pagar depois é avisado de que a data não fica reservada (`agent/unpaid-order.ts`).
- Cliente que volta para pagar um dia já encerrado é avisado na hora; o bot não diz mais que a encomenda "está anotada" sem pagamento.
- Data especial com "encerradas" no motivo aparece como encomendas encerradas, não como loja fechada. Pedido já pago continua valendo.

## 2026-12-29 - WhatsApp: bot reconhece pedido já feito

- O bot busca pelo telefone os pedidos de hoje em diante, feitos no site, no painel ou no WhatsApp (`customer-order-repository.ts`).
- Mudança em pedido pronto vai para a Vizinha, com o pedido no aviso; o bot não recomeça a venda (`agent/customer-orders.ts`).
- A mensagem que o cliente cita ao responder chega ao bot (`quoted-message.ts`).

## 2026-12-29 - Bairros de entrega no painel

- **Painel > Configurações > Bairros e preços**: a Vizinha adiciona, tira e muda o preço de cada bairro. Site e bot usam a mesma lista (`StoreSettings.deliveryAreas`; vazio = padrão de `lib/delivery.ts`).
- Entraram Santa Catarina, Monte Castelo, Formosa, Jardim Brasília e Areia Dourada (R$ 5).
- Editar um pedido sem trocar o bairro mantém a taxa da venda.
- Migração: `20261229150000_bairros_de_entrega` (aplicar antes de publicar).

## 2026-12-29 - WhatsApp: sabor só o que o cliente pediu

- "Empadinha" é empada, e os apelidos do catálogo de salgados ("Pastel de carne" = Pastel frito) valem no WhatsApp.
- Sabor que o cliente não pediu nem aceitou não entra no pedido; o bot pergunta (`agent/flavor-check.ts`).
- Um sabor não reconhecido não apaga mais os outros da lista.

## 2026-12-24 - Controle de estoque

- **Painel > Salgados > Como limitar as vendas**: "Manual" (só a chave Tem/Acabou) ou "Por estoque" (quantidade contada de cada salgado).
- Livre = contado − encomendas a fazer − o que ficou pronto depois da contagem − Pix em aberto (`lib/estoque.ts`). Cancelar devolve sozinho.
- Encomendas já feitas para depois da data escolhida não descontam; toda venda nova desconta, para qualquer dia.
- Salgado sem quantidade fica fora do site. O checkout reserva dentro da transação, um cliente por vez (`lib/estoque-service.ts`).
- Com o estoque ligado, o Pix vale 2 horas e o bot só anota até o que está livre.
- "Entregue" agora guarda a hora em que o pedido ficou pronto (antes apagava).
- **Lembretes do WhatsApp**: retomar o bot libera o lembrete (conta a partir da retomada); retirada ou entrega em menos de 2 horas lembra em 10 minutos.
- **WhatsApp com estoque disputado**: quem confirma primeiro leva. O outro cliente é avisado em cerca de 1 minuto, com o que ainda tem, e um "sim" atrasado não fecha pedido.
- **Pix da segunda metade**: o link devolvia o Pix da primeira, já pago. O cliente via "aprovado" sem pagar, o pedido pronto voltava para "Para preparar" e a provisão contava de novo. Agora gera um Pix próprio (`lib/saldo-pix.ts`).
- **Endereço só o que o cliente escreveu**: rua, número ou bairro que ninguém disse na conversa não é anotado, e o bot pergunta (`agent/address-check.ts`).
- **Alarme de pedido novo**: toque alto que repete até alguém ver o pedido (no máximo 10 minutos), também com o painel em segundo plano (`lib/painel/alarme.ts`).
- O bot não consegue mais escrever chave Pix por conta própria: o código sai só pelo sistema.
- Cliente que já tem o pedido criado pode trocar de cartão para Pix pelo WhatsApp: o bot troca de verdade e manda o código na hora.
- Mensagens do bot sem asteriscos sobrando, e "cartão, sim" vale como confirmação quando o resumo já é no cartão.
- **"Um cento" é sempre 100** (e "meio cento" 50) no WhatsApp. O bot usava o lote do cadastro e anotava 50. Também não deixa mais de fora sabor que o cliente pediu.
- **"Sim" com mudança** ("sim, pode ser às 17h?") não fecha mais o pedido antigo: o bot ajusta e manda o resumo de novo.
- **Banco**: aplicar `20261224130000_controle_estoque` antes de publicar. Sem ela, tudo segue no manual.

## 2026-12-24 - WhatsApp com agenda única, lembretes e segunda metade paga

- **Datas do bot**: a data especial vale sempre mais que o horário da semana, com ou sem hora na pergunta. A agenda real vai junto de cada
  mensagem que cita um dia, e uma resposta que contradiz a agenda é barrada antes de sair (`services/whatsapp-bot/src/agent/calendar.ts`).
- **Pedido mais fácil**: nome vem do perfil do WhatsApp, telefone e e-mail não são perguntados, o que falta é pedido de uma vez
  e o resumo sai sozinho quando o pedido fica completo.
- **Lembretes** (`src/order-reminders.ts`): quem parou no meio do pedido ou não pagou é lembrado após 30 minutos e mais uma vez 4 horas depois,
  só das 8h às 20h. Não vai para quem desistiu, mandou comprovante ou está falando com a Vizinha. `ORDER_REMINDERS=off` desliga.
  Tabela `wa_order_reminder`: o próprio bot cria ao iniciar.
- **Segunda metade paga** (Pix direto, dinheiro): botão no detalhe e no menu do pedido, com desfazer. Marcado, o aviso de pronto não cobra mais.
- Em 24/12/2026, os 37 pedidos entregues com valor em aberto foram marcados como pagos no banco (backup em `backups/`). A provisão deles não mudou.
- **Para publicar**: primeiro o site, depois o bot no Railway.

## 2026-12-23 - Painel novo, nomes padronizados, produção por horário e rota do motoboy

- **Painel refeito** com menu lateral (shadcn): Início, Pedidos, Produção, Entregas, Produtos, Salgados, Cupons, Análise, Mensagens,
  WhatsApp e bot, Configurações. Código em `components/painel`, regras em `lib/painel`, páginas em `app/manhia/(painel)`.
- **Configurações em um lugar só**: loja aberta, antecedência, horário da semana, datas especiais, motoboy, tema, destaque e som.
- **Pedidos**: quadro que cabe no celular, detalhe com todos os sabores, etapa muda na hora (arrastando, pelo botão ou no detalhe) e com
  "Desfazer". O aviso de pronto sai 8 segundos depois e não sai se a etapa for desfeita.
- **Catálogo de salgados** (tabela `Sabor`): um nome oficial e os apelidos que contam como ele. Vale para pedidos, produção, site e bot.
- **Produção** por dia, com o total de cada salgado e a quantidade em cada horário.
- **Entregas**: manda todas as entregas pagas do dia para o WhatsApp do motoboy (`POST /api/manhia/entregas`, tabela `RotaMotoboy`).
- **Excluir produto** apaga de verdade; os pedidos continuam com nome, preço e sabores (`productId`/`produtoId` agora aceitam nulo).
- Cento de salgados: a partir de 50, 2 tipos no meio cento e 4 no cento. No site, botões "Meio cento", "1 cento" e "2 centos".
- **Fotos reais de 10 salgados** na página inicial (`public/fotos`). Faltam empada de queijo, pastel de forno de queijo e pão delícia.
- **Para publicar, nesta ordem**: 1) atualizar o banco (feito em 23/12/2026), 2) publicar o código,
  3) `npx tsx scripts/padronizar-dados.ts` (mostra) e `--aplicar` (grava, com backup em `backups/`).
- O banco de produção não tem histórico de migrações (`_prisma_migrations`): **não rode `migrate deploy`**, ele tentaria refazer tudo.
  Aplique só o arquivo novo com `npx prisma db execute --schema prisma/schema.prisma --file <migration.sql>`.

## 2026-12-10 - Grade de sabores, datas especiais, teclado no celular e bot sem invenção

- **Aba "Hoje" no painel** (primeira aba): botão grande de receber/pausar pedidos, horário de hoje (mudar só hoje ou fechar hoje)
  e a **grade de sabores**: um toque marca "Acabou", outro toque volta para "Tem". "Tudo disponível" zera a grade (com "Desfazer").
- Sabor que acabou some do cardápio, da página do produto e do carrinho; o checkout recusa o pedido (site e WhatsApp);
  combo com item esgotado fica indisponível. Nova coluna `StoreSettings.unavailableFlavors` (migration `20261210120000_add_unavailable_flavors`)
  e rota `PATCH /api/manhia/sabores`.
- **Datas especiais** (Operação): feriado, folga ou horário diferente em um dia só. Vale no lugar do horário da semana no site,
  no checkout e no bot, e some sozinha depois que a data passa (`overrides` dentro de `operationSchedule`, sem migration).
- **Datas especiais com intervalo**: em Operação, "Vários dias" cadastra de um dia até outro de uma vez (até 60 dias, ex.: férias de 24/12 a 02/01). A lista junta dias seguidos iguais ("De qui, 24/12 a dom, 27/12") e o bot fala o intervalo inteiro.
- **Bot**: não anota nem oferece sabor que acabou; bloqueia respostas que inventam promoção, desconto, brinde, oferta, feriado ou
  "horário especial" que não estejam cadastrados (`findInventedClaims`); o prompt tem a seção PROMOÇÕES com o que realmente existe.
- **Celular (iOS e Android)**: o carrinho acompanha a área visível acima do teclado e o campo em foco rola para a vista
  (`ViewportSync`); campos com 16px, sem cinza no toque, `viewport-fit=cover` e `interactive-widget=resizes-content`.
- **Correção: pedido pago sendo cancelado sozinho.** Quando o PIX de uma tentativa antiga expirava (ou um cartão era recusado), o Mercado Pago avisava "cancelado" e o sistema derrubava também pedidos que já estavam pagos/aceitos. Agora um pedido pago só é cancelado por estorno do próprio pagamento (`lib/order-payment-transition.ts`, usado em `applyCartOrderPayment` e em `handleMercadoPagoPaymentUpdate`); a rota de pagamento não gera mais PIX novo para pedido já pago; a página de confirmação prefere o pagamento aprovado ao mais recente.
- **Formulário do pedido no celular redesenhado**: os passos "Seus dados" e "Entrega e horário" agora mostram **uma pergunta por tela** (nome, WhatsApp, e-mail; como receber, endereço, referência, dia, horário), com o campo grande logo abaixo da pergunta, foco automático, Enter avança e o cabeçalho encolhe quando o teclado abre. O horário vira botões grandes (ou a roda nativa do celular quando há muitos). No computador continua tudo numa tela só.
- **Visual do painel** na paleta da Vizinha (tokens `brand`, `ink`, `cream`, `open`, `closed`, `notice`): cabeçalho fixo, abas roláveis
  com alvo de toque de 48px, sem sombras verdes nem cores soltas. A aba "Salgados" agora se chama "Produção".

## 2026-06-21 - Refatoração de tipos, carrinho, checkout e dashboard

- Adicionado `ProductType` ao Prisma, com tipos padrão: Cento, Meio Cento, Porção e Avulso.
- Adicionado vínculo `productTypeId` em `Produto`, preservando a categoria legada para compatibilidade com checkout antigo, bot, impressão e relatórios.
- Adicionados modelos `Cart`, `CartItem`, `Order`, `OrderItem` e enum `OrderStatus`.
- Criada migration incremental `20260621120000_refactor_types_and_cart` com criação de tabelas, seed SQL e migração dos produtos existentes.
- Criado seed `prisma/seed.ts` para reforçar tipos padrão e preencher produtos sem tipo.
- Criadas APIs de carrinho:
  - `POST /api/cart/add`
  - `GET /api/cart`
  - `PATCH /api/cart/item/[id]`
  - `DELETE /api/cart/item/[id]`
  - `DELETE /api/cart`
- Criado checkout de carrinho em `POST /api/checkout/cart`, com criação de `Order` antes do redirecionamento ao Mercado Pago.
- Adicionada preferência Mercado Pago multi-item para carrinho.
- Atualizado webhook Mercado Pago para marcar `Order` do carrinho como `PAID`/`CANCELLED` e limpar o carrinho pago.
- Criada página `/pedido/confirmacao` com resumo do pedido do carrinho.
- Adicionados componentes públicos de carrinho:
  - seletor de quantidade e botão `Adicionar`
  - carrinho flutuante com badge
  - drawer/modal com itens, edição de quantidade, remoção, limpeza e finalização
- Atualizado cardápio público para exibir tipo dinâmico de produto e manter link para o fluxo antigo de montagem detalhada.
- Adicionadas APIs administrativas para tipos de produto:
  - `GET /api/manhia/product-types`
  - `POST /api/manhia/product-types`
  - `PATCH /api/manhia/product-types/[id]`
  - `DELETE /api/manhia/product-types/[id]`
- Atualizado dashboard `/manhia`:
  - nova aba `Tipos`
  - cadastro, edição e exclusão de tipos
  - aviso/bloqueio para exclusão de tipos com produtos vinculados
  - select dinâmico de tipo no cadastro/edição de produto
  - listagem dos pedidos recentes do novo carrinho
- Adicionado tema `São João` ao sistema de temas:
  - nome interno `SAO_JOAO`
  - opção ativável no dashboard
  - cores amarelo, vermelho, verde, laranja e acento terroso
  - bandeirinhas CSS no topo da vitrine
  - textura xadrez leve
  - fonte Lobster em títulos da campanha
  - emojis temáticos visíveis

## Observações de migração

- `npx.cmd prisma migrate dev --name refactor_types_and_cart` foi executado, mas o Prisma detectou drift no banco Neon e pediu reset do schema. O reset não foi executado para preservar os dados.
- A migration incremental foi aplicada sem perda de dados com:
  `npx.cmd prisma db execute --file prisma\migrations\20260621120000_refactor_types_and_cart\migration.sql --schema prisma\schema.prisma`
- `npx.cmd prisma db seed` foi executado com sucesso.
- Verificação pós-seed confirmou `productsWithoutType: 0`.

## Validação

- `npx.cmd prisma generate`
- `npm.cmd run build`
- `npm.cmd run lint`
