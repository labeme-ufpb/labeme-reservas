# LABEME — Sistema de Reservas

Agendamento de equipamentos, espaços e estoque de materiais do Laboratório de Ensaios de Materiais e Estruturas (LABEME), Centro de Tecnologia, UFPB.

- **Site:** https://labeme-reservas.web.app
- **Perfis:** usuário (alunos e professores), equipe técnica e coordenação
- **Instalável no celular:** no navegador, menu → "Adicionar à tela inicial"

## Como funciona

| Parte | Onde |
| --- | --- |
| Páginas do sistema | `public/` → Firebase Hosting |
| Login e senhas | Firebase Authentication (e-mail e senha) |
| Dados (reservas, usuários, estoque, mensagens) | Cloud Firestore, região southamerica-east1 (São Paulo) |
| Fotos | Coleção `photos` do Firestore (referência `photo:<id>`; cache no aparelho) |
| Contatos (e-mail, telefone) | Coleção `contacts` — só o próprio usuário e a equipe leem (LGPD) |
| Regras de acesso | `firestore.rules` |

`public/js/db.js` mantém um espelho em memória (`window.db`) sincronizado em tempo real; `saveDB()` grava só os documentos que mudaram e envia fotos ao Storage.

## Publicação

- Todo envio para a branch `main` publica o site, as regras do Firestore e as regras do Storage (GitHub Actions → `.github/workflows/firebase-hosting-merge.yml`).
- A autenticação do GitHub no Google é sem chave secreta (Workload Identity Federation), configurada uma vez por `scripts/setup-github-deploy.sh` no Cloud Shell. Só este repositório pode publicar.
- Para voltar a uma versão anterior: console do Firebase → Hosting → histórico de versões → Reverter.

## Primeiro acesso

A coordenação é definida pelo campo `role: "admin"` do documento `users/{uid}` no Firestore. No primeiro acesso da coordenação, o inventário (91 equipamentos de `public/js/catalog.js`) e as configurações padrão são gravados automaticamente.

## Histórico

### v11.37 (22/12/2026) — fotos mais leves (miniaturas)
- Problema: as fotos originais (estoque ~250 KB, equipamentos ~165 KB; ~16 MB no total) eram guardadas no localStorage, que no celular enche com ~30 fotos. Daí em diante cada visita baixava tudo de novo e as imagens demoravam ou ficavam em branco.
- Agora listas, cartões, avatares e o Painel usam miniaturas (`thumbs/{pid}`, até 400 px, JPEG ~25 KB — de 15,2 MB para 2,3 MB nas fotos atuais), guardadas no aparelho (`localStorage "t:<pid>"`). A original só é baixada nas telas de detalhe e ao ampliar (mostra a miniatura na hora e troca pela original), e fica só na memória. O cache antigo de originais (`ph:`) é apagado uma vez por aparelho.
- Foto nova já grava a miniatura junto. Se faltar miniatura, o aparelho gera a partir da original; equipe ou dono da foto gravam no servidor (`firestore.rules`: `thumbs` criadas por equipe ou pelo dono da original). `buildMissingThumbs()` (console, coordenação) gera as que faltam.

### v11.36 (21/12/2026) — foto de perfil: lembrete a cada 12 h e bloqueio após 3 adiamentos
- O lembrete aparece no máximo uma vez a cada 12 horas, também para quem deixa a aba aberta (checagem a cada 5 min e ao voltar para a aba).
- Cada "Mais tarde" é contado no banco (`users.photoSnoozes`, vale em qualquer aparelho; as regras só deixam o número subir) e o lembrete mostra quantos adiamentos restam.
- Depois de 3 adiamentos, uma tela de bloqueio ("Foto de perfil obrigatória", essencial para a identificação no laboratório) só libera o sistema quando a foto é salva; a única outra opção é Sair. A coordenação não é bloqueada.

### v11.35 (19/12/2026) — notificações pelo Firebase Cloud Messaging + Google Apps Script
- Motivo: o GitHub rodava a tarefa agendada só a cada 2–3 horas (não a cada 5 min), então os avisos chegavam muito atrasados.
- Agora o site gera um token do **Firebase Cloud Messaging** (grátis) com a chave "Certificados push da Web" do console (`FCM_VAPID_KEY` em `public/js/push.js`) e grava em `pushSubs/{hash}` = { userId, token, device, updatedAt }.
- Quem envia é um **Google Apps Script** na conta labeme.ufpb@gmail.com (`apps-script/notificacoes.gs` + `apps-script/appsscript.json`), com gatilho a cada minuto. Ele lê só o que é novo (marcador em Propriedades do script), usa `x-goog-user-project: labeme-reservas` nas chamadas e remove tokens que não existem mais. Funções: `instalar`, `testar`, `parar`.
- Removidos `.github/workflows/notificacoes.yml` e `scripts/notificacoes.js` (Web Push próprio da v11.34). Quem tinha ativado na v11.34 precisa ativar de novo (o site renova sozinho ao entrar, se a permissão já foi dada).

### v11.34 (19/12/2026) — notificações no celular e no computador
- Perfil → **Notificações**: cada pessoa ativa neste aparelho (Ativar / Testar / Desativar). Depois de entrar, quem ainda não decidiu vê um convite discreto ("Agora não" esconde por 14 dias). Sair da conta desliga os avisos daquela conta no aparelho.
- O que chega: mensagens do sistema e conversas ainda não lidas (aprovada, recusada, cancelada, foto recusada…); lembrete na véspera (entre 17h e 21h); devolução atrasada (uma vez por dia, de manhã); para a equipe, nova solicitação aguardando análise e foto de devolução para conferir. Tocar na notificação abre a tela certa (e a reserva, quando houver).
- Como funciona, sem custo: Web Push padrão. O site (`public/js/push.js` + `public/sw.js`) assina com a chave pública de `config/push` e grava `pushSubs/{hash}`; o GitHub Actions (`.github/workflows/notificacoes.yml` → `scripts/notificacoes.js`) roda a cada ~5 min, envia e registra em `pushLog` para não repetir. Chaves VAPID criadas na 1ª execução em `private/vapid` (só o Admin SDK lê).
- iPhone/iPad: só com o site adicionado à Tela de Início (iOS 16.4+); o Perfil explica o passo a passo.
- Atenção: o GitHub desliga tarefas agendadas de repositórios sem nenhuma alteração por 60 dias; se isso acontecer, reative em Actions → Notificações.

### v11.33 (19/12/2026) — recusar ou trocar a foto de devolução
- Equipe (técnicos e coordenação): novo botão "Recusar foto" na ficha da reserva e na lista de Devoluções. Pede o motivo, descarta a foto, a reserva volta para "em uso" e o solicitante recebe uma mensagem para enviar uma nova foto. "Pendência" continua existindo para problemas no item.
- Solicitante: enquanto a devolução aguarda conferência, aparece "Trocar foto" (mostra a foto e as observações enviadas; dá para trocar só a foto, só as observações ou as duas). Depois de uma recusa, a ficha mostra o motivo e o botão "Enviar foto de devolução".
- Histórico da reserva registra "Foto de devolução recusada" e "Foto de devolução trocada". Regras do Firestore: o dono pode trocar a foto enquanto a reserva está "aguardando conferência".

### v11.32 (10/12/2026) — topo do calendário mais compacto
- Resumo pessoal virou etiquetas ("3 futuras", "0 pendentes", devolução atrasada em vermelho) e a próxima reserva em duas linhas: data e turno em cima, nome do equipamento inteiro embaixo.
- Barra do calendário: ‹ período › Hoje numa linha, Mês/Semana/Agenda na outra; filtro de equipamento e "Só minhas" lado a lado dentro do mesmo cartão.
- No celular: some a frase do topo da Agenda e a faixa do "Modo usuário comum" fica numa linha ("Voltar" em telas estreitas). O calendário começa ~300 px mais acima.

### v11.31 (10/12/2026) — nova ordem das informações nos cartões de reserva
- Cada cartão de reserva mostra, nesta ordem: item; quantidade (quando o recurso tem mais de uma unidade ou a reserva é de mais de uma); data, horário e número de dias (ex.: "qua., 09/12 a sex., 11/12 · 3 dias" ou "qui., 10/12 · Tarde (13:00–16:00)"); nome de quem reservou (até 3 nomes); descrição em até 2 linhas. O local saiu do cartão (continua na ficha da reserva).

### v11.30 (10/12/2026) — vínculo "Funcionário terceirizado"
- Novo vínculo no cadastro (e no "Complete seu cadastro", na edição de usuário pela coordenação e no filtro/legenda de Usuários): Funcionário terceirizado, com cor própria (marrom). Não pede orientador nem instituição. Começa fora da aprovação automática (a coordenação pode incluí-lo em Configurações). Regras do Firestore atualizadas para aceitar o novo vínculo.

### v11.29 (09/12/2026) — "Ver como usuário comum"
- Botão "Ver como usuário comum" no topo do Painel da coordenação: o sistema passa a se apresentar, só neste aparelho, como para um usuário comum (menus, telas, calendário só com as próprias reservas, regras de reserva), sem trocar de conta e sem mudar o perfil no banco. Uma faixa dourada no rodapé avisa que o modo está ativo e tem o botão "Voltar à coordenação". O modo vale só nesta aba do navegador e termina ao sair da conta. O que for feito nesse modo (ex.: criar uma reserva) é real.

### v11.28 (09/12/2026) — fotos de equipamento ampliáveis
- Tocar na foto de um equipamento/espaço a amplia em tela cheia (como a foto do usuário): na ficha do equipamento (com uma lupa no canto da foto), na ficha da reserva, no resumo da nova reserva, nas miniaturas dos cartões de reserva (sem abrir a ficha), em Coordenação › Recursos e no Histórico de uso. No estoque, a foto da ficha do material também amplia. O botão "voltar" do celular fecha a foto ampliada.

### v11.27.1 (09/12/2026) — relógio próprio no estilo do Android
- A pedido da coordenação, o horário volta a ser escolhido num relógio (mostrador redondo: primeiro a hora — anel de fora 00–11, de dentro 12–23 —, depois os minutos de 5 em 5, com ajuste de ±1 min), agora feito pelo próprio sistema, com "Cancelar" e "Definir" sempre visíveis em qualquer tamanho de letra. O botão "voltar" do celular fecha o relógio.

### v11.27 (09/12/2026) — seletor de horário próprio
- Os campos de horário (nova reserva, horários fixos das salas e turnos nas Configurações) deixam de usar o relógio nativo do celular — no Android, com letra grande, o botão "Definir" ficava escondido. Agora são duas listas, hora e minutos (de 5 em 5), que abrem como qualquer lista do sistema.

### v11.26 (09/12/2026) — "Hoje" mostra só o que vem pela frente
- Reservas aprovadas cujo horário já terminou saem do "Hoje" (Coordenação e Painel técnico) e são concluídas automaticamente, entrando no Histórico de uso. Antes isso só acontecia no dia seguinte.
- Reservas em uso cujo horário terminou também são concluídas automaticamente — exceto as que exigem foto de devolução, que continuam no "Hoje" e passam a aparecer em Devoluções como atrasadas logo após o horário.
- A verificação roda ao entrar e a cada minuto (para técnicos e coordenação); as listas que dependem do horário se atualizam sozinhas, sem atrapalhar quem está digitando ou com uma janela aberta.
- Painel ao vivo (TV): concluídas contam como encerradas.

### v11.25 (09/12/2026) — Histórico de uso
- Nova aba "Histórico de uso" na Coordenação: escolha um equipamento/espaço (ou todos) e veja quem usou e quando, do mais recente ao mais antigo, agrupado por mês — pessoa com cor do vínculo, horário (ou dias), finalidade/projeto e o registro de início/conclusão/devolução (quem e quando). Totais de usos, horas, pessoas e último uso; filtros por pessoa/vínculo/orientador/projeto e período; exportação em CSV.
- Na aba Recursos, cada equipamento ganhou o botão "Histórico de uso", que abre o histórico já filtrado.

### v11.24 (09/12/2026) — QR Code do sistema no Painel técnico
- Botão "QR Code do sistema" no topo do Painel técnico: mostra o QR que leva a https://labeme-reservas.web.app/, com "Enviar link pelo WhatsApp" (abre o WhatsApp com a mensagem e o link), "Compartilhar imagem do QR" (no celular abre a folha de compartilhamento, onde se escolhe o WhatsApp; no computador baixa a imagem), "Baixar imagem" (PNG 1080×1350 com o logo do LABEME, o QR e o endereço) e "Copiar link".

### v11.23 (07/12/2026) — Recursos da Coordenação sem arrastar para o lado
- No celular, a tabela de Coordenação › Recursos vira uma lista de cartões: foto à esquerda; nome, modelo/patrimônio e local; na última linha situação, quantidade e o que o recurso exige (técnico/foto); botões Editar e Excluir sempre visíveis à direita. No computador, a tabela continua igual.

### v11.22.1 (07/12/2026) — correção do botão voltar no Android
- Com a foto ampliada sobre a ficha da reserva, o 2º "voltar" fechava o app. Causa: o Chrome do Android pula, no "voltar", as entradas de histórico criadas sem toque da pessoa, e a entrada da ficha era recriada automaticamente depois do 1º voltar. Agora cada camada (ficha, foto, recorte, menu) cria a sua entrada no próprio toque que a abre, e nada é recriado depois. Trocas de tela automáticas (ao abrir o app, após entrar) também passam a substituir a entrada atual em vez de criar outra.

### v11.22 (07/12/2026) — botão voltar fecha janelas
- No celular, o botão "voltar" agora fecha a janela aberta (reserva, usuário, formulários, confirmações), a foto ampliada, o recorte de foto e o menu lateral, em vez de sair do aplicativo. Com várias camadas (ex.: foto ampliada sobre a ficha), cada "voltar" fecha a de cima. Sem nada aberto, o "voltar" continua levando à tela anterior.

### v11.21 (07/12/2026) — cores por vínculo
- Cada vínculo tem uma cor: Graduação (azul), Graduação com vínculo (verde-água), Mestrado (roxo), Doutorado (vinho), Professor do Depto (azul-marinho cheio), Professor externo (cinza-azulado), Técnico-Adm. (verde), Externo à UFPB (laranja).
- Coordenação › Usuários: etiqueta colorida do vínculo em cada pessoa (também no celular), anel da foto na mesma cor e uma legenda no topo com a quantidade de cada vínculo, que também filtra a lista ao tocar.
- Ficha da reserva: o vínculo do solicitante aparece com a mesma cor.

### v11.20 (07/12/2026) — cartões de reserva mais aproveitados
- Nos cartões de reserva (Agenda, Minhas reservas, Painel técnico, Coordenação, lista de espera), a data ganhou destaque (bloco azul-marinho com dia da semana, dia e mês; dourado quando é hoje) e a miniatura do equipamento/espaço fica logo abaixo dela no celular (lado a lado no computador). As informações ocupam toda a largura restante, e o status e os botões ficam embaixo do texto. A miniatura, antes escondida no celular, agora aparece.

### v11.19 (29/11/2026) — mês com colunas fixas e hoje em destaque
- Visão Mês: as 7 colunas têm sempre a mesma largura (antes encolhiam ou esticavam conforme o texto das reservas, e o cabeçalho ficava desalinhado); nomes longos terminam em "…".
- O quadrado de hoje fica colorido (fundo azul-claro com contorno azul-marinho) e com a etiqueta "Hoje" (no celular, só a cor e o número).

### v11.18.1 (29/11/2026) — blocos contínuos na visão Semana
- Na visão Semana, a reserva/aula ocupa a altura da linha e, quando é o único item da célula, emenda com as horas seguintes formando um bloco contínuo (08:00–10:00 = um bloco de duas linhas). Reservas que começam/terminam na meia hora ocupam a fração correspondente. Quando há mais de um item no horário, continua a faixa "até HH:MM".

### v11.18 (29/11/2026) — horários corretos na visão Semana
- A visão Semana do calendário passa a usar linhas de 1 hora alinhadas ao relógio (07:00–08:00, 08:00–09:00…), em vez de blocos de 2 h a partir do início do turno — uma aula das 08:00–10:00 aparecia nas linhas "07:00–09:00" e "09:00–11:00".
- Cada reserva/horário fixo aparece como cartão na hora em que começa, com o horário escrito (ex.: 09:00–12:00 · nome), e como faixa fina "até HH:MM" nas horas seguintes. Até 3 itens por célula; "+N" abre a lista daquele horário.

### v11.17 (27/11/2026) — lembrete da foto a cada entrada
- Quem está sem foto de perfil vê o lembrete "Adicione uma foto de perfil" a cada entrada no sistema (uma vez por sessão: abrir o site/app de novo ou entrar depois de "Sair"). Deixa de aparecer quando a foto é salva.

### v11.16 (27/11/2026) — Reservas futuras
- Novo botão "Reservas futuras" (próximos 60 dias, agrupado por dia, com contador por dia) na Coordenação (caixa no topo + menu lateral, a partir de amanhã) e no Painel técnico (aba, a partir de hoje). Aprovar/iniciar/concluir na própria linha.

### v11.15 (26/11/2026) — caixas da Coordenação clicáveis
- As caixas do topo da aba Coordenação abrem a lista correspondente logo abaixo, com rolagem automática e a caixa escolhida destacada: Pendentes (aprovar/recusar na própria linha), Hoje, Próximos 7 dias (nova, agrupada por dia), Devoluções e Em manutenção (agora abre a aba Manutenção).
- Novas abas laterais "Hoje" e "Próximos 7 dias" na Coordenação, com as mesmas ações rápidas do Painel técnico.

### v11.14 (24/11/2026) — solicitante em destaque, fotos ampliáveis, recorte da foto de perfil
- Ficha da reserva: bloco "Solicitante" no topo, com nome em destaque, miniatura da foto, vínculo, instituição e orientador(a).
- Toda miniatura com foto (ficha da reserva, lista de usuários, edição de usuário, mensagens, perfil) amplia ao clicar (`viewAvatar` / `openImageViewer`); o clique não abre a linha ou o cartão onde a miniatura está. A miniatura da barra superior continua sendo o atalho para o perfil.
- Foto de perfil (cadastro, Meu perfil e lembrete de foto): passa pelo mesmo ajuste de enquadramento dos equipamentos, com guia redonda; gravada em 640 × 640 (antes 320).
- "Externo à UFPB" agora informa orientador(a) (cadastro, perfil, tela de completar cadastro, Cadastrar usuário). Externos já cadastrados sem orientador são pedidos a informar no próximo acesso. Professor externo não precisa.

### v11.13 (23/11/2026) — excluir usuário apaga também a conta de acesso
- Ao excluir um usuário (Coordenação → Usuários → Excluir), o sistema apaga o perfil, o contato (e-mail/WhatsApp) e registra um pedido em `authDeletions/{uid}`.
- O workflow **Excluir contas de acesso** (`.github/workflows/excluir-contas.yml`, a cada 10 min, grátis) apaga a conta no Firebase Authentication com o Admin SDK (`scripts/excluir-contas.js`), usando a mesma conta de serviço da publicação. Só apaga se o perfil não existir mais. Depois disso o e-mail pode ser cadastrado de novo, com qualquer senha.
- Modos manuais (Actions → Excluir contas de acesso → Run workflow): `orfas-listar` / `orfas-apagar` (contas de acesso sem perfil, sem uso há 2+ dias), `autoteste`. Os registros do Actions são públicos: o script só imprime números.
- Atenção: o GitHub pausa tarefas agendadas de repositórios públicos sem atividade por 60 dias (avisa por e-mail; reativar em Actions).

### v11.12 (23/11/2026) — "e-mail já cadastrado" para quem foi cadastrado pela coordenação
- **Causa:** quando a coordenação usa "Cadastrar usuário", a conta de acesso (Firebase Authentication) já é criada. Se a pessoa depois tentava "Criar conta" com o mesmo e-mail, o Firebase recusava e o sistema só dizia "E-mail já cadastrado".
- **Criar conta com e-mail que já tem conta:** o sistema tenta entrar com a senha digitada; se der certo, entra e completa o perfil com o que foi preenchido (só campos vazios — nada que a coordenação definiu é trocado). Se a senha não confere, explica que a conta já existe e oferece "Entrar" ou "Enviar link para criar senha". Também recria o perfil completo quando a conta de acesso existe mas o perfil foi excluído.
- **Cadastrar usuário (coordenação):** por padrão a pessoa recebe um e-mail para criar a própria senha (o sistema gera uma senha aleatória provisória); continua possível definir a senha inicial. Ao final, aviso para orientar a pessoa a usar "Entrar", não "Criar conta". Mensagem clara quando o e-mail já tem conta de acesso (ex.: perfil excluído antes).
- Tela "Complete seu cadastro": pede o aceite das normas quando a conta ainda não tem (ex.: contas criadas pela coordenação).
- Aba "Criar conta": lembrete "Já tem conta, ou a coordenação já cadastrou você? Entrar".

### v11.11.1 (19/11/2026)
- Painel ao vivo: mostra o nome completo de quem reservou.

### v11.11 (19/11/2026) — horários fixos nas salas e painel ao vivo
- **Horários fixos (aulas):** em Coordenação → Recursos → Editar, recursos do tipo "Espaço" ganham a seção "Horários fixos". Marque os dias da semana, início, término, descrição (ex.: "Aula — Materiais II") e o período de validade (ex.: o semestre). Esses horários ficam bloqueados: aparecem na agenda (listrados, com cadeado), na ficha do espaço e na disponibilidade da nova reserva, e ninguém consegue reservar por cima. Ao salvar, se já houver reservas nesses horários, o sistema lista e pergunta se deve cancelá-las e avisar os usuários. Guardado em `resources.fixedBlocks` (até 40 por espaço).
- **Painel ao vivo "Hoje no LABEME"** (`…/#painel`), para TV ou monitor: relógio, o que está em uso agora, próximos usos do dia, salas livres/ocupadas, equipamentos em manutenção, avisos da coordenação e QR code do sistema. Atualiza sozinho em tempo real, mantém a tela acesa quando o navegador permite e recarrega de madrugada para pegar versões novas. Mostra o nome completo de quem reservou (v11.11.1). Botão "Painel ao vivo (TV)" no Painel técnico. Funciona com qualquer conta ativa — recomendado criar uma conta só para a TV.
- Link direto para uma tela (ex.: `#painel`) abre essa tela depois do login.
- Correção: dados novos chegando de outro aparelho não atualizavam a tela logo após o login (o campo de senha escondido continuava "em foco").

### v11.10 (17/11/2026) — cadastro com foto corrigido e dados obrigatórios
- **Correção:** no cadastro com foto de perfil, a foto era gravada antes do perfil e as regras a recusavam (só aceitam fotos de quem já tem perfil). O cadastro inteiro se perdia e, no acesso seguinte, a conta era criada vazia — sem vínculo, orientador, instituição, WhatsApp nem aceite das normas. Agora o perfil é gravado primeiro e a foto em seguida.
- WhatsApp obrigatório no cadastro e no perfil (DDD + número; aceita +55 e números estrangeiros).
- Tela obrigatória "Complete seu cadastro" ao entrar, para usuários comuns com dados faltando (nome e sobrenome, WhatsApp, vínculo, orientador para estudantes, instituição para externos). Não fecha com Esc nem clicando fora; só "Salvar e continuar" ou "Sair". Reservas ficam bloqueadas até completar. Coordenação e equipe técnica não passam por ela.
- Regras: o próprio usuário só escolhe o vínculo se a conta ainda não tiver um (nunca "Graduação com vínculo"); depois disso, só a coordenação altera.
- Coordenação → Usuários: etiqueta "Cadastro incompleto", com o que falta ao passar o mouse.

### v11.9 (12/11/2026) — vídeos explicativos e normas formatadas
- Ficha do equipamento (e página aberta pelo QR code) ganhou o espaço "Vídeo: como usar": miniatura do YouTube; ao tocar, o vídeo toca ali mesmo (youtube-nocookie) ou abre no YouTube. Sem vídeo, aparece "em preparação".
- Coordenação → Configurações → "Vídeos explicativos dos equipamentos": colar o link de cada equipamento, com miniatura na hora; também em Recursos → Editar. Guarda só o ID do vídeo (`resources.videoId`, validado nas regras). CSP liberada para i.ytimg.com e youtube-nocookie.com.
- Normas de uso no cadastro respeitam as quebras de linha; linhas com "-" viram tópicos. Prévia ao editar em Configurações.

### v11.8.1 (08/11/2026) — enquadramento também no estoque
- Fotos do Estoque de materiais passam pelo mesmo ajuste (arrastar, aproximar, girar, foto inteira), em formato quadrado 1000×1000 — o mesmo das miniaturas do estoque. Botão "Ajustar enquadramento" no cadastro. A área de ajuste limita a altura a ~55% da tela.

### v11.8 (07/11/2026) — enquadramento das fotos dos equipamentos
- Ao escolher a foto de um equipamento abre o ajuste de enquadramento (arrastar, aproximar com controle/roda/pinça, girar 90°, "foto inteira" com fundo branco). Resultado em JPG 1200×800 (3:2), o mesmo formato do cartão do catálogo, que agora tem proporção fixa 3:2. Botão "Ajustar enquadramento" para reenquadrar fotos já cadastradas. Código em `js/cropper.js`.

### v11.7 (07/11/2026) — manutenção e calibração, QR code e lista de espera
- **Manutenção e calibração**: ficha de cada equipamento com problemas relatados, manutenções e calibrações (empresa, nº do certificado, próxima data). Qualquer usuário relata problema (com foto opcional); equipe técnica e coordenação registram, resolvem (quem relatou é avisado) e colocam/retiram o equipamento de manutenção. Periodicidade e próxima calibração no cadastro do recurso; alertas de calibração vencida/a vencer (30 dias). Nova aba Coordenação → Manutenção e Painel técnico → Manutenção. Coleção `maintenance`.
- **QR code**: link direto `#equip/<id>` abre a ficha do equipamento (agenda, reservar, relatar problema); sem login, entra e depois abre a ficha. Etiquetas para impressão A4 (12 ou 4 por folha) em Recursos → Etiquetas QR, e QR individual na ficha. Biblioteca `js/vendor/qrcode.js` (qrcode-generator 1.4.4, MIT).
- **Lista de espera**: quando o período está ocupado, o usuário entra na fila pelo próprio formulário. Ao cancelamento/recusa, o 1º da fila recebe a janela "Vaga liberada" e reserva com um clique; após 2 h sem resposta, o próximo também é avisado. Aba "Lista de espera" em Minhas reservas. Coleção `waitlist` (entradas antigas limpas automaticamente).

### v11.6 (06/11/2026) — avisos gerais da coordenação
- Nova aba **Coordenação → Avisos**: título, mensagem, tipo (informativo ou importante) e data final opcional.
- Cada usuário vê o aviso em uma janela ao entrar no sistema (ou na hora, se já estiver conectado) até clicar em "Entendi"; o "visto" fica no perfil (`users.seenAnnouncements`) e vale em qualquer aparelho.
- A coordenação acompanha quantos já viram, pode encerrar ou excluir. Avisos ativos ficam listados no topo de Mensagens.
- Nova coleção `announcements` (leitura: usuários ativos; escrita: só coordenação).

### v11.5 (06/11/2026) — LGPD e plano gratuito
- E-mail e telefone saem de `users` (lido por todos os logados) e vão para `contacts/{uid}` (só o dono e a equipe). Migração automática no primeiro acesso da coordenação.
- Fotos deixam o Cloud Storage (que exige plano pago) e passam para a coleção `photos`, carregadas sob demanda e guardadas em cache no aparelho. Migração automática das fotos antigas.
- Projeto volta ao plano Spark (gratuito) em 06/11/2026; Cloud Storage não é mais usado.

### v11.4 (06/11/2026) — revisão de segurança
- Regras do Firestore validam IDs, formatos e tamanhos de todos os campos; reservas de usuários respeitam equipamento ativo, quantidade, data, vários dias e aprovação; o dono de uma reserva só pode cancelar ou enviar a devolução; avisos automáticos só pela equipe; coleções desconhecidas bloqueadas.
- Storage aceita só JPG/PNG/WebP até 5 MB em caminhos válidos.
- Navegador descarta documentos adulterados (`sanitizeDoc` em db.js), escapa horários e quantidades, protege CSV contra injeção de fórmulas.
- Cabeçalhos de segurança (CSP, anti-iframe, nosniff); script externo do EmailJS removido (não estava configurado).

### v11.3 (06/11/2026)
- **Reservas de vários dias (de… até…):** a coordenação libera por equipamento (Coordenação → Recursos → "Permitir reserva de vários dias" + máximo de dias). Reservas com `mode: "days"`, `date` (início) e `endDate` (fim); o equipamento fica ocupado o dia todo em cada dia do período.
- **Categoria "Graduação com vínculo":** só a coordenação atribui (não aparece no cadastro); entra na aprovação automática. As regras do servidor impedem que o próprio aluno escolha essa categoria ou altere a sua categoria.
- Menu do perfil com até 3 nomes.

### v11.2 (03/11/2026)
Estoque: cadastro de tambor, armário ou prateleira como **local vazio** (botão "Local vazio" ou opção no cadastro), filtro "Locais vazios" e contagem. Ao guardar material num local vazio, a marcação sai sozinha.

### v11.1 (03/11/2026)
Coordenação: exclusão de contas de teste com as reservas; tabela de usuários sem rolagem lateral; erros do "Esqueci minha senha" visíveis.

### v11 (03/11/2026)
Migração para Firebase: login real, dados compartilhados em tempo real entre todos os aparelhos, fotos no Storage, regras de acesso por perfil no servidor, recuperação de senha por e-mail, publicação automática pelo GitHub e instalação como aplicativo no celular.

### v10.1 (02/11/2026)
Login obrigatório com página de boas-vindas (+ Instagram @labeme.ufpb); numeração interna removida das telas e exportações;
logo sem fundo na proporção original; fundo azulado destacando os cartões; filtros com rótulo e legíveis no modo escuro do celular;
estoque em cartões no celular; botão "+" só em Agenda, Equipamentos e Minhas reservas; envio de foto corrigido (perfil e materiais);
perfil rolando normalmente no celular; rodapé simplificado; coluna Quantidade sem quebra de linha.

### v10.2 (02/11/2026)
Página inicial com logos UFPB e CT pequenas ao lado do LABEME (removidas do restante do sistema); Instagram centralizado no celular;
filtro de equipamento em lista própria com busca e fotos; agenda dos usuários abre em "Só as minhas reservas" (pode desligar);
estoque com ícone do local (tambor, prateleira, armário/caixa); técnicos e coordenação podem reservar em nome de outro usuário
(reserva já aprovada e a pessoa é avisada); botões de foto tocáveis em qualquer celular (cadastro, perfil, materiais, devolução);
mensagens em tela cheia no celular; seções da coordenação em grade de botões no celular.

### v10.3 (02/11/2026)
Logos UFPB (em cima) e CT (embaixo) à direita da logo do LABEME, somando a mesma altura; exportação CSV do estoque só para a coordenação.

### v10.4 (02/11/2026)
Filtro de localização no estoque (por tipo — tambores, prateleiras, armários — ou por local exato); grupo do equipamento em lista
suspensa com opção "+ Novo grupo…"; fundo próprio no Painel técnico (verde-claro) e na Coordenação (azul-petróleo claro).

### v10.5 (02/11/2026)
Tema por perfil em TODAS as abas: coordenação em azul-marinho com detalhes dourados, selo "Coordenação" no topo e fundo areia
(mantido inclusive no Painel técnico); equipe técnica em verde forte com selo "Equipe técnica" e fundo verde; usuários comuns
seguem o tema padrão. Menu superior compactado para caber em notebooks (1280px+).

### v10.6 (02/11/2026)
Página inicial sem a faixa superior (a logo já aparece no conteúdo); a faixa com logo e menu só surge após o login.
No celular, logo fixa à esquerda e botão do menu à direita.

### v10.7 (02/11/2026)
Mensagens temporárias mais curtas: avisos comuns (boas-vindas, sessão encerrada, salvo…) somem em 1,6 s; erros e alertas em 3 s.
Tocar na mensagem fecha na hora.

### v10.8 (02/11/2026)
Removido o filtro "Situação" da aba Equipamentos (permanecem Buscar, Grupo e Local; itens em manutenção continuam sinalizados no cartão).
