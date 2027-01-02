# Registro de mudanças

## Janeiro de 2027: movimentos de "Palavras em movimento"

- "Palavras em movimento" ganhou seis movimentos de câmera e agora tem vinte e dois. No cubo, cada palavra fica numa face. Na hélice, as palavras descem em caracol. Na órbita, as que já foram cantadas passam por trás. No dominó, a palavra cantada tomba e mostra a próxima. No ponteiro, elas saem de um centro como raios. Na sanfona, a dobra da vez se abre e as outras se fecham.
- Como o sorteio tem mais opções, uma música pode sair com movimentos diferentes dos que tinha antes.
- No bloco, a palavra cantada não sai mais cortada na borda da tela. Na torre e no voo, isso ficou raro.
- No carrossel e no tambor, a palavra que vira de lado some antes de virar um risco fino.
- No canto rápido, o dominó, a sanfona, a órbita, a esquina e o carrossel se mexem com mais calma. No dominó, a palavra desce sem parar no meio do caminho.
- Quando um verso emenda no outro, a letra que sai e a que entra andam juntas. Antes, a nova aparecia por cima da antiga.

## Janeiro de 2027: revisão para o lançamento

Para quem usa:

- A exportação também sai em M4A, com cerca de 8 MB para dez minutos. O formato aparece nos navegadores que codificam AAC; nos outros, a exportação continua em WAV.
- Um arquivo movido ou apagado durante a música não deixa mais o player parado sem aviso. Se ele está na Biblioteca, o som continua da cópia guardada, no mesmo ponto. Se não está, o app pausa e diz o que houve.
- O app avisa antes de abrir um áudio com horas de duração, que poderia fechar a página por falta de memória.
- Fechar a página durante uma exportação, um vídeo ou uma gravação na Biblioteca pede confirmação. A posição da música é guardada também ao trocar de aplicativo no celular.
- Os erros de importação por link estão em português e dizem o que fazer, inclusive quando o YouTube limita os acessos ou quando o yt-dlp está desatualizado.
- Em outro aparelho da rede, um link que pede login explica que a conta fica no computador do VARISPEED, sem oferecer um botão que não funciona.
- No celular, a tela inicial cabe em 360 px, o mapa da Biblioteca mostra todos os nomes inteiros e o controle de velocidade tem área de toque de 44 px.
- Uma opção escolhida continua legível quando recebe foco ou o ponteiro passa por cima.
- As fotos do cabeçalho pesam menos, e a página carrega mais rápido.
- Configurações, Sistema mostra a versão instalada.

No servidor:

- A conta conectada vale mais que o arquivo de `VARISPEED_COOKIES_FILE`, e um arquivo que não existe mais não impede links públicos.
- A análise de um link tem fila própria, limite de 50 MB e de dois minutos, e para quando a página é fechada.
- O FFmpeg não baixa mais áudio por conta própria, porque não passava pela trava de rede local. O áudio em partes (HLS) é baixado pelo próprio yt-dlp.
- Um acesso que chega por proxy ou túnel não conta como este computador.
- Os perfis temporários do login são apagados mesmo quando o navegador demora a fechar, e também ao desligar o app.
- O yt-dlp não se atualiza durante um login nem durante um download.

No pacote:

- O Windows ganhou `VARISPEED.cmd`, que não depende do VBScript. O atalho da Área de Trabalho abre direto com o Python do pacote.
- O Python do pacote ignora bibliotecas instaladas em outro Python da mesma conta.
- `THIRD-PARTY.txt` lista cada pacote com versão, licença e origem.

## Dezembro de 2026: variações do desfecho

- Em "Palavras em movimento", o desfecho muda de uma música para outra. São oito jeitos de as letras chegarem, quatro arranjos da frase, oito caminhos da luz e quatro brilhos, sorteados pela letra. A mesma música repete sempre o seu, na tela e no vídeo.
- As palavras viajam inteiras até a frase, e as letras delas não se amontoam mais no caminho.
- Voltar a música durante o desfecho não faz mais uma palavra pular de lugar.
- O brilho do desfecho ficou mais leve: sem placa de vídeo, em Full HD, a maioria dos quadros sai a 60 por segundo. Antes saía a 30.

## Dezembro de 2026: desfecho das palavras em movimento

- Quando a voz acaba, as letras da última frase saem devagar de onde estão e formam a frase inteira no meio da tela. Antes, conforme o movimento da câmera, parte dela ficava fora do quadro.
- Com a frase pronta, a luz do desfecho passa por ela até a música acabar, como nas outras formas de ver. O vídeo tem o mesmo final.
- As letras não perdem mais a nitidez no meio da música. O app diminuía a imagem pela metade por causa de poucos quadros atrasados e não voltava. Agora ele só diminui num computador que não acompanha, até 75%, e volta quando dá.
- Sombra e brilho ficaram mais leves para computadores sem placa de vídeo.

## Dezembro de 2026: letra mais junto da voz

- Quando a letra escolhida na busca não tem o tempo das palavras, o app usa o de outra cópia da mesma letra, se os versos e os tempos baterem. Mais músicas passam a acompanhar palavra por palavra. Nas letras já guardadas, é preciso buscar e escolher de novo.
- Em "Palavras em movimento", a letra linha por linha segue o ritmo de canto de cada parte da música. Antes, a palavra ficava para trás quando a voz acabava cedo, e a animação corria no verso seguinte.
- Um verso que passa do começo do próximo não atrasa mais o próximo, e marcas de palavra todas no mesmo instante são ignoradas nessa forma de ver.
- As palavras em movimento têm agora dezesseis movimentos de câmera e dezoito entradas, em ordem sorteada pela letra. Um movimento só volta depois de outros dez, e uma entrada, depois de outras seis.
- O vídeo não termina mais num quadro vazio quando o corte cai no meio de um trecho, e o bloco de linhas leva em conta a altura da tela.

## Dezembro de 2026: palavras em movimento

- Uma quarta forma de ver a letra: cada palavra entra do seu jeito quando é cantada, e a câmera muda de movimento a cada trecho. `V` ou Configurações → Visual → Letra da música.
- São nove movimentos de câmera e dez entradas de palavra. A mesma música sai sempre igual, e outra letra começa por outro movimento.
- "Criar vídeo" tem a mesma animação no botão "Em movimento".

## Dezembro de 2026: navegador que abria sozinho

- Com a conta do YouTube conectada, colar um link não abre mais um navegador a cada vez. Ele só abre se o YouTube reconhecer a conta e recusar o áudio, e, se for fechado ou falhar, não volta até o app reiniciar.
- O navegador auxiliar abre sem extensões, que mostravam páginas de outros programas.
- Se a conta está valendo e o vídeo não foi liberado, a mensagem diz isso, sem pedir outro login.

## Dezembro de 2026: atalho sem script

- O atalho da Área de Trabalho agora é criado em Configurações → Sistema.
- O arquivo `Create VARISPEED shortcut.vbs` saiu. O antivírus do Windows o marcava por engano como trojan e bloqueava o download do ZIP.

## Dezembro de 2026: menu de Configurações

- Uma busca no alto do painel acha qualquer ajuste, atalho ou seção, e o ajuste pode ser mudado no próprio resultado.
- A aba Áudio virou Editor e recebeu os ajustes da timeline. A letra da música ganhou uma seção própria em Visual.
- Tema, densidade, passo e outras escolhas curtas ficam lado a lado, a um clique.
- Um ajuste mudado mostra uma seta para voltar só ele ao padrão.
- A visualização de áudio lista só os ajustes do desenho escolhido, e a ajuda explica esse desenho.
- Os atalhos estão separados por assunto.
- Cada aba lembra onde a rolagem parou.

## Dezembro de 2026: revisão de fluidez

Animações:

- Com zoom, a onda desliza junto com a música em vez de pular de tela em tela, e o marcador fica parado perto do meio, sem tremer.
- Trocar de música enquanto outra toca não estala mais: a primeira some em menos de dois décimos de segundo.
- Abrir um diálogo com música tocando não trava mais a tela. O fundo escurece, sem desfoque.
- Passar da coluna para uma linha por vez troca a letra com uma transição, e fechar a letra não faz mais as linhas saltarem.
- A prévia do vídeo anda lisa e, parada, não gasta processamento. Mudar o tempo da letra não a refaz inteira.
- O lago não anda mais aos trancos, e o rastro do vectorscope dura o mesmo em monitores de 60 e de 144 Hz.
- Quem escolhe animações completas nas Configurações recebe todas, mesmo com as animações do Windows desligadas.
- A barra da abertura enche até o fim.

Som:

- O reverb soa igual em arquivos de 44,1, 48 e 96 kHz.
- Um arquivo mono exportado com reverb ou 8D sai em estéreo, como se ouve no editor.
- O WAV não distorce mais quando a mudança de velocidade passa do volume máximo.

Biblioteca e editor:

- Listas longas respondem mais rápido, porque as linhas são reaproveitadas.
- Abrir um arquivo ou link que já está na Biblioteca usa a música salva, com a velocidade e os efeitos dela, e não baixa de novo.
- Atalhos e colar não agem mais atrás de um diálogo aberto.
- A velocidade mínima das Configurações não passa mais abaixo de 10%.
- Ao soltar vários arquivos de uma vez, o app avisa qual foi aberto.

Links e servidor:

- A conta do YouTube conectada vale mais que um arquivo de cookies antigo.
- Fechar a janela de login antes da hora não aparece mais como sucesso.
- Atualizar o yt-dlp ou mudar o acesso pela rede espera a importação em andamento.
- Uma instalação interrompida se conserta sozinha na abertura seguinte.
- Mais erros de link aparecem em português: estreia que ainda não aconteceu, disco cheio, conexão que caiu e data do computador errada.
- No Linux e no macOS, o modo automático encontra os perfis dos navegadores, inclusive o Chromium.

## Dezembro de 2026: pausa suave, areia, disco e escuta na Biblioteca

Novidades no som:

- A pausa desce até o silêncio: velocidade e volume caem juntos, e o eco do reverb termina sozinho. Ao voltar, a música pega velocidade de novo. A duração fica em Configurações → Velocidade.
- Dois efeitos novos ao lado do reverb: Graves e 8D, em que o som dá voltas entre os ouvidos (use fones). Os dois vão para o WAV e ficam salvos com a música.
- Estilos prontos num clique: Original, Slowed, Nightcore e 8D.

Novidades na visualização:

- Areia: grãos se juntam nas figuras de uma placa vibrando, e cada tom tem a sua.
- Disco em relevo: os últimos segundos da música viram o sulco de um disco, que desacelera junto com a pausa.
- Cordilheira: cada instante do som vira uma linha de montanhas, que se afasta até o horizonte.
- Ferrofluido: uma gota cria espinhos e salta nas batidas.
- Lago: cada batida é uma pedra na água, e os anéis se cruzam.
- Revoada: um bando se dobra no ar, abre com o volume e se assusta com as batidas.
- `V` passa para a próxima visualização, `Shift` + `V` volta e `F` abre o modo foco, que ganhou volume e uma lista para escolher o desenho.

Novidades na Biblioteca:

- Volume, anterior e próxima na barra de baixo, com `P`, `N` e as teclas de mídia. Quando uma música termina, a seguinte da lista começa. Dá para desligar em Configurações → Biblioteca.
- Clicar no nome da música na barra leva até ela na lista.
- Na busca, `Enter` toca o primeiro resultado e a seta para baixo entra na lista. Sem resultado na categoria, um botão mostra o que existe no resto da Biblioteca.
- `Espaço` numa linha toca aquela música.
- Soltar um arquivo com a Biblioteca aberta salva a música.
- A ordem escolhida para a lista fica guardada.
- Mudar a categoria de uma música não tira você da lista em que está.

Outras melhorias:

- Colar um link com `Ctrl+V`, ou arrastar um do navegador para a janela, abre a barra já analisando. O link pode vir no meio de um texto.
- Clique duplo em velocidade, volume ou efeito volta ao valor inicial.
- Os erros mais comuns de links aparecem em português, com o que fazer.
- Os detalhes da música mostram os efeitos salvos, e o resumo da exportação mostra a duração do trecho.
- Em janelas estreitas no computador, o botão de silenciar continua na barra.
- `↑` e `↓` mudam o volume, e a roda do mouse funciona sobre ele.
- O zoom com a roda mantém parado o ponto sob o cursor.
- Ouvir o original troca na hora e, com a música pausada, volta ao ponto de partida.
- Com um trecho marcado, Parar volta ao início do trecho.

Correções:

- Marcar o fim do trecho com a música pausada, ou pausar perto do fim dele, não faz mais a repetição se perder.
- Pausar no fim do arquivo com um trecho marcado não faz mais a música voltar a tocar sozinha.
- Os atalhos funcionam no modo foco e logo depois de um clique na lista da Biblioteca.
- Baixar o volume ou silenciar não encolhe mais o desenho da visualização.
- Mudar o tamanho da janela com a música pausada não apaga nem corta o desenho do modo foco.
- Áudio mono aparece centralizado no vectorscope.
- Trocar de aba no meio de uma mudança de velocidade não deixa mais a música presa numa velocidade intermediária.
- Arrastar a posição até o fim e voltar não para mais a música.
- Uma música salva perto do fim abre do começo.
- Abrir a Biblioteca não cancela mais um download de link em andamento.
- O yt-dlp se atualiza ao abrir quando já se sabe que há versão nova. Antes, abrir o app todo dia adiava a atualização sem fim.
- Links que pedem login em outros sites não mandam mais entrar no YouTube.
- Uma falha no meio do download interrompe a importação. Antes, a música podia entrar com um pedaço faltando.
- Um link de playlist é recusado logo, sem consultar todos os vídeos.
- Um arquivo acima do limite de tamanho diz isso, e a falta de memória não aparece mais como formato não suportado.
- Um nome de arquivo muito longo no link não impede mais o download.
- Escolher outra música na Biblioteca desiste do download da anterior.
- A sessão escolhida para links com login continua valendo depois que o servidor reinicia.
- Se o desligamento falhar, a página continua com som.
- O VARISPEED abre mesmo numa pasta sem permissão de escrita.
- O mapa da Biblioteca para de verdade quando você volta ao editor, e deixa de gastar processamento.

## Dezembro de 2026: trecho, reverb e revisão geral

Novidades no editor:

- Trecho A-B: marque com `A` e `B`, ou com `⇧` e arrastar na onda. A repetição e a exportação usam só o trecho, e `X` remove.
- Reverb ajustável, salvo com a música e incluído no WAV, com a cauda completa no fim.
- Botão para segurar e ouvir o original, no mesmo ponto da música. A tecla `O` faz o mesmo.
- Ao pausar, o som desacelera como uma fita parando. Dá para desligar em Configurações → Velocidade.
- O slider de velocidade tem 100% no meio e mais espaço perto dele, onde estão os ajustes mais usados. Antes, o caminho de 25% a 100% ocupava um quinto do slider.
- Novos presets padrão: 75, 80, 85, 90, 100, 115, 125 e 150. As teclas `1` a `8` escolhem um deles. Quem já tinha mudado a lista continua com a sua.
- Novos atalhos: `L` repete, `M` silencia, `E` exporta e `?` mostra a lista completa.
- As durações e a mudança de tom ficam junto da velocidade.
- O título da música aparece na aba do navegador, no modo foco e nos controles de mídia do sistema.
- No modo foco, o desenho cresce quando a música é baixa ou quase mono.
- No celular, Exportar fica sempre visível.

Letra da música:

- O botão do microfone ou `T` abre a letra em tela cheia, com a capa e as cores dela escorrendo no fundo.
- A letra acompanha a música em qualquer velocidade, com movimento suave, e um clique numa linha leva até ela.
- Nas músicas com o tempo de cada palavra, a letra acende palavra por palavra junto com a voz, também no vídeo.
- Quando a voz segura uma palavra, as letras dela sobem e brilham uma depois da outra, e voltam ao lugar aos poucos.
- Também dá para ver uma linha por vez, sozinha no centro da tela, com a animação de texto do VARISPEED.
- "Uma linha com profundidade" é outra forma de ver: a linha chega de longe, as palavras vêm para a frente quando são cantadas e a câmera balança devagar. `V` passa pela coluna, pela linha e por essa. O vídeo sai plano ou com profundidade, à sua escolha.
- Uma nova opção de movimento com profundidade, "Cada palavra do seu jeito": as palavras também balançam dentro da linha, e a que está sendo cantada se mexe mais. Vale para a tela e para o vídeo.
- Com profundidade, cada linha da frase se mexe do seu jeito, e as vizinhas viram para lados opostos. O tipo e a força do movimento ficam em Configurações → Visual → Interface e valem também para o vídeo. A força vai até 45° e começa em 32°.
- Dá para mudar o tamanho da letra, de 70% a 150%, nas Configurações ou com `+` e `-` na tela da letra. Nas formas com uma linha por vez, ela já vem maior.
- Nos trechos sem voz, linhas finas giram em volta dos três pontos e aceleram nas batidas da música.
- Quando a voz termina e a música continua, a última linha fica acesa na tela, com uma luz passando por ela.
- "Criar vídeo" corta um trecho e gera um MP4 em pé com a música, a capa e a letra animada, pronto para o status do WhatsApp.
- O corte do vídeo tem uma barra ampliada, com a onda do trecho e a letra embaixo dela. A roda do mouse aproxima, e cada ponta diz em que linha cai. Dá para digitar o tempo, andar de linha em linha ou marcar o começo e o fim com `A` e `B` enquanto a música toca.
- Enquanto o vídeo é gerado, a tela mostra a porcentagem e quanto falta.
- A busca no LRCLIB só acontece quando você pede. Também dá para abrir ou arrastar um arquivo `.lrc`.
- A lista de letras encontradas junta as repetidas, mostra primeiro as que têm a duração da sua música e traz o primeiro verso de cada uma. Se o título do vídeo veio com música e artista trocados, a busca corrige.
- Se a letra estiver adiantada ou atrasada, os botões de tempo corrigem, e o ajuste fica guardado.

Novidades na Biblioteca:

- `Ouvir aqui` e o clique na capa tocam a música sem sair da Biblioteca.
- O mapa abre inteiro em telas menores, com os nomes no tamanho normal.
- A Biblioteca vazia oferece um botão para importar.

Correções:

- O WAV sai na taxa de amostragem do arquivo original. Antes, um arquivo de 96 kHz podia sair em 48 kHz.
- Acelerar uma música não cria mais ruído agudo no WAV exportado.
- `Espaço` pausa a música logo depois de sair do modo foco. Antes, reabria o modo.
- Uma mudança nas Configurações numa aba não é mais desfeita por outra aba aberta.
- Com a porta 8765 ocupada por outro programa, o VARISPEED não responde mais no lugar dele: abre na próxima porta livre e guarda o número.
- Cancelar uma importação interrompe o download no servidor. Antes, algumas importações canceladas travavam as seguintes.
- Links de rádio não enchem mais o disco: o download para no limite de tamanho ou em 10 minutos.
- Outros aparelhos da rede não usam mais o seu arquivo de cookies.
- Um site aberto no navegador não consegue mais falar com o VARISPEED fingindo ser o endereço dele.
- Clicar duas vezes no atalho não abre mais duas instalações ao mesmo tempo.
- O VARISPEED abre em computadores com proxy configurado.
- A tela de inicialização tem um botão para copiar o erro e avisa quando o inicializador fecha.

## Novembro de 2026: sem atualizações automáticas do Dependabot

- Atualizações automáticas do Dependabot desligadas; dependências atualizadas à mão e alertas de segurança do GitHub mantidos.

## Novembro de 2026: correções da revisão

- Abrir o VARISPEED pelo atalho com uma versão anterior ainda rodando agora reinicia o servidor, em vez de reaproveitá-lo. Antes, depois de atualizar o app, arquivos novos davam 404 até alguém derrubar o servidor. O servidor informa a própria versão em `/api/health` (`build`) e o launcher compara com a do disco.
- Arquivos opcionais que não existem, como as fotos do criador num clone novo, respondem 404 em vez de 500.
- O botão de atualizar o yt-dlp não fica mais preso em "Reiniciando o servidor..." quando o servidor não volta.
- Exportações maiores que o limite do navegador (cerca de 2 GB) são recusadas antes de renderizar, com uma mensagem que diz o tamanho e o que fazer. Falta de memória não repete mais o trabalho na thread principal, que travava a aba.
- Abrir um áudio não copia mais o arquivo inteiro antes de decodificar, o que dobrava a memória usada. Arquivos acima de 1 GB são recusados com uma mensagem clara.
- Seta ↓ ou ↑ no botão Importar volta a abrir a importação, já na primeira ou na última opção.
- Durante a saída da lista para o mapa, o teclado também fica bloqueado na lista.
- Ao selecionar outra música com o resumo aberto, o painel fica parado e só o conteúdo entra de novo: as letras em onda, o fundo borrado e a capa saindo do desfoque. Clicar de novo na mesma música não repete.
- A onda da lista da Biblioteca anima as músicas que estão na tela, a partir da primeira visível. Antes, ela animava sempre as 14 primeiras da lista: com a lista rolada, as visíveis ficavam paradas e algumas apareciam no meio da animação.

## Novembro de 2026: segurança da importação por link

- O acesso de outros aparelhos da rede ficou desligado por padrão: só o próprio computador abre o VARISPEED. Para usar no celular, ligue "Permitir acesso de outros aparelhos da rede" em Configurações → Sistema. O servidor reinicia sozinho e o endereço da rede aparece logo abaixo.

- O download por link agora recusa transmissões ao vivo, mídias acima do limite de duração (`VARISPEED_MAX_DURATION_SECONDS`) e arquivos acima de 1 GB (`VARISPEED_MAX_FILESIZE_MB`, 0 desliga) antes de começar a baixar. Antes, uma live mandada direto para o download gravava até encher o disco.
- Enquanto o yt-dlp extrai ou baixa, toda conexão para um endereço da rede local é recusada, inclusive depois de um redirecionamento ou de um domínio que troca de IP. Antes, só o primeiro endereço era conferido. O próprio computador continua permitido, porque o PO Token usa um navegador local.
- A tela de inicialização só aceita "tentar de novo" vinda dela mesma.
- A janela separada do visualizador e a janela principal só trocam mensagens entre si (mesma origem). Antes, qualquer janela com referência ao app podia receber o áudio analisado e o nome da música.

## Novembro de 2026: Biblioteca sem perda de músicas

- Se o navegador não conseguir gravar a lista da Biblioteca (armazenamento cheio, modo privado), as músicas não são mais apagadas. Antes, na abertura seguinte, o áudio dessas músicas era apagado de vez. Agora a música volta, com os dados guardados junto do áudio, e um aviso diz que a lista não pôde ser salva.
- Com o app aberto em duas abas, uma não apaga mais as músicas salvas na outra: ao gravar, cada aba mantém as músicas que a outra salvou. Só some da lista o que foi removido de propósito.
- Quando o áudio de uma música não pode ser guardado, um aviso diz que ela fica na Biblioteca só até fechar o app.

## Novembro de 2026: transições na Biblioteca e no carregamento

- Editor ↔ Biblioteca: a área que chega sobe de leve e aparece, com o cabeçalho primeiro e o conteúdo logo depois.
- Na lista da Biblioteca, ao abrir uma categoria ou buscar, as músicas entram em onda.
- Ao clicar numa bolinha do mapa, o painel da lista desliza de leve da direita e aparece. Na seta de voltar ao mapa, ele sai pelo mesmo caminho antes de o mapa ocupar o espaço. Reabrir a mesma categoria repete a onda, e reabrir ou buscar no meio da saída mantém a lista aberta.
- O resumo da música desliza de leve, o conteúdo vem em onda e a capa sai de um desfoque até o foco.
- Ao carregar uma música, a forma de onda é revelada da esquerda para a direita, com as barras crescendo e acendendo.
- Configurações abrem na curva nova e as seções entram em onda ao abrir ou trocar de aba. Na barra de link, o campo aparece de cima e a prévia entra em onda.
- Com "reduzir movimento", tudo aparece direto.

## Novembro de 2026: botões no mesmo padrão

- O X do modo foco voltou a funcionar. A visualização tinha ficado por cima dele e recebia o clique.
- Ao sair do modo foco com Esc, a visualização do cabeçalho não fica mais com o destaque de selecionada. O mesmo vale ao fechar modais, Configurações, a barra de link e a Biblioteca: o foco volta para o botão que os abriu, sem o destaque.
- Os botões do cabeçalho (Biblioteca, Salvar na Biblioteca, Importar e Configurações) agora têm a mesma aparência: borda, texto e respiro iguais. Antes, Biblioteca não tinha borda e Importar tinha um estilo só dele.
- "Editor" na barra da Biblioteca e o + de nova categoria no resumo seguem o mesmo padrão, sem borda e cor feitas sob medida.

## Novembro de 2026: transições cinematográficas

- Base nova de movimento: uma curva de cauda longa e durações diferentes para opacidade, posição e foco, para o fim das transições não se perceber, e uma mola em `motion.js` para os voos, que pode ser interrompida no meio.
- Modo foco: a visualização do cabeçalho cresce até a tela cheia enquanto o fundo escurece; ao sair, encolhe de volta para o lugar dela. A interface por trás só some quando a visualização chega, e a barra e o X aparecem depois, em onda. Clicar de novo no meio do caminho inverte a partir de onde está.
- Modais: o fundo escurece e desfoca de leve, o quadro sobe e entra em foco e o conteúdo vem em onda. A saída ficou curta, e reabrir no meio da saída volta de onde está.
- Com "reduzir movimento", tudo continua sendo troca imediata.

## Novembro de 2026: importar em modal

- O botão Importar abre um modal ("De onde vem o áudio?") em vez da listinha embaixo do botão. São duas opções grandes, Arquivo local e Link, cada uma com uma frase dizendo o que aceita. O modal tem a mesma animação dos outros, começa com o foco em Arquivo local, troca de opção com as setas e fecha com o X, clique fora ou Escape.
- A setinha ao lado de "Importar" saiu, porque o botão não abre mais uma lista.

## Novembro de 2026: atualização do yt-dlp com etapas

- Ao atualizar o yt-dlp, o botão mostra a etapa e o tempo passando ("Instalando 2026.11.02... (12 s)", "Reiniciando o servidor...", "Conferindo a versão..."), com uma varredura na base. A linha de baixo explica cada etapa (1 de 3, 2 de 3, 3 de 3).
- No fim, o botão mostra um check e "Atualizado para …" por alguns segundos. Ao só verificar, mostra "Você já tem a mais recente".

## Novembro de 2026: Biblioteca sem linha entre resumo e lista

- Com o resumo da música aberto ao lado da lista, a linha entre os dois saiu. Eram duas bordas coladas, que pareciam uma linha mais grossa. A separação agora vem só do fundo: o brilho da capa no resumo e o preto da lista. Sem o resumo aberto, a linha entre o mapa e a lista continua.

## Novembro de 2026: vectorscope sem borda

- As partículas do vectorscope vão até o fim da tela. Antes elas paravam numa linha nas laterais e se acumulavam ali, como uma parede.
- Com música alta ou ganho alto não aparece mais o contorno de um octógono. Acima de um certo nível, as partículas passam a se espalhar mais devagar, e os picos mais altos saem pela borda em vez de se empilhar nela.
- No modo foco, o vectorscope ocupa a tela inteira, sem margem, e a barra fica por cima com um degradê. A forma de onda continua com a margem de antes.

## Novembro de 2026: barra do modo foco

- A barra do modo foco ficou mais limpa: sem a linha em cima, com mais espaço entre os controles, a parte já tocada clara na linha de posição e a velocidade um pouco maior.
- Os botões de reproduzir e de velocidade do modo foco voltaram a ser quadrados. Antes eles encolhiam na largura e ficavam retangulares.
- Enquanto a música toca, a barra, o X e o cursor somem depois de 2,5 s parados e voltam ao mexer o mouse ou apertar uma tecla.

## Novembro de 2026: visualizador em tela cheia

- A janela separada do visualizador de áudio não congela mais em tela cheia. Antes, quando ela cobria a janela principal, o navegador pausava a janela coberta e os quadros paravam de chegar. Agora cada quadro é enviado assim que o visualizador pede.

## Novembro de 2026: modais do app

- Remover uma música, excluir uma categoria e desligar o VARISPEED não abrem mais a janela de confirmação do navegador. A pergunta aparece num modal do próprio app, no mesmo desenho do modal de categoria, e o foco começa em Cancelar.
- Os modais ganharam animação: ao abrir, o fundo escurece e o quadro sobe um pouco enquanto aparece; ao fechar, o contrário, mais rápido. Com "reduzir movimento" não há animação.

## Novembro de 2026: textos sem ponto médio

- Os textos do app não usam mais "·" como separador. Viraram frases normais: "36 músicas em 4 categorias", "Carregado: musica.mp3", "Link analisado. Confirme a importação.", "WAV, MP3, FLAC, OGG e M4A".
- Os títulos das janelas ficaram mais simples: "VARISPEED", "Inicializando o VARISPEED" e "Visualização de áudio do VARISPEED".
- Nos créditos, o separador entre o GitHub e o logo do yt-dlp saiu; os dois ficaram só com espaço entre eles.

## Novembro de 2026: pontos em rotação dupla

- Nova variação do indicador de pontos: os três pontos giram na horizontal e na vertical ao mesmo tempo. Ela aparece quando o app espera uma resposta de fora: ao analisar um link e ao abrir e aguardar o login do YouTube. Baixar e decodificar continuam com os três pontos de antes.
- Os indicadores de pontos ficaram maiores: 20 px no app (antes 14 px) e 24 px na tela de inicialização (antes 16 px).
- O campo de link ganhou 8 px de respiro acima e abaixo. Antes ele quase encostava na linha do cabeçalho.

## Outubro de 2026: indicador de espera

- No painel do editor, Arquivo original subiu para logo abaixo de Velocidade, e Resultado desceu para perto da exportação.
- O brilho borrado da capa (Arquivo original, detalhes e faixas da Biblioteca) agora entra e sai numa curva suave. Antes dava para ver uma risca onde ele acabava, e as laterais escureciam.
- Enquanto o app trabalha, um indicador pequeno de pontos aparece antes do texto de status no rodapé. Três pontos girando aparecem ao abrir ou decodificar um áudio. Uma grade de quatro pontos, em que os cantos trocam de lugar, aparece ao exportar.
- Na importação por link, os três pontos aparecem ao lado da etapa enquanto ainda não há porcentagem.
- A tela de inicialização mostra a grade ao lado de "INICIALIZANDO...".
- Com "reduzir movimento" os pontos ficam parados.

## Outubro de 2026: Configurações e botões

- Configurações: o menu de seções virou quatro abas no topo (Áudio, Biblioteca, Visual e Sistema). Cada aba mostra as suas seções em sequência; antes eram 13 telas separadas.
- Os títulos das seções ficaram menores, como subtítulos, e o título repetido saiu.
- Diagnóstico ficou recolhido no fim de Sistema, marcado como avançado.
- O rodapé virou uma linha só: Restaurar, a mensagem do momento e um menu Preset com Carregar e Salvar. A frase fixa "Alterações salvas automaticamente" saiu; "Salvo" aparece por um instante depois de cada mudança.
- Todo slider mostra o mínimo e o máximo embaixo, e o switch desligado ficou mais legível.
- Botões seguem uma regra única. Principal é preenchido e conclui a tarefa. Secundário tem borda. Discreto não tem borda nem fundo e serve para navegar, fechar e cancelar. O fundo cinza ficou só para Parar e Repetir. O botão de Configurações do cabeçalho ganhou borda, igual ao Importar.

## Outubro de 2026: identidade da interface

- Fontes próprias, embutidas no app: Space Grotesk para a interface e os números grandes, JetBrains Mono para os valores técnicos. Antes, o app usava as fontes do sistema, que mudavam de um computador para outro.
- A forma de onda virou barras finas. A parte já tocada fica clara e o resto fica apagado. Quando a música tem capa, um brilho borrado da capa aparece por trás.
- Ao lado do transporte, dois carretéis de fita giram enquanto a música toca, mais rápido quando a velocidade sobe. A fita passa de um carretel para o outro conforme a música avança.
- Pequenas respostas ao uso:
  - ao arrastar, o slider de velocidade encaixa no 100% quando passa perto, e a marca do original pisca (pelo teclado não encaixa);
  - ao terminar a exportação, o botão mostra um check e "Exportado" por alguns segundos;
  - o gato espia mais alto quando uma música carrega e quando a exportação termina;
  - o editor vazio mostra uma forma de onda apagada que respira atrás da frase.

  Tudo isso fica parado com "reduzir movimento".
- No mapa da Biblioteca, cada categoria com capas mostra um mosaico de até quatro capas das músicas mais recentes. Categorias sem capa continuam como um círculo vazio.
- No celular, o visualizador do cabeçalho mostra "Sem áudio" inteiro. Em telas de 900 px de altura, o painel do editor cabe inteiro acima do botão de exportar. Quando não cabe, o conteúdo some num degradê em vez de ser cortado.

## Outubro de 2026: painéis de Velocidade, Resultado e Arquivo original

- O `%` fica junto do número, e uma linha embaixo diz o efeito: "Mais lento e mais grave", "Original" ou "Mais rápido e mais agudo".
- O − e o + viraram dois botões com borda, à direita do número. A linha fixa abaixo do número saiu; o sublinhado só aparece ao editar o valor.
- O slider marca o 100% e pinta a distância entre o original e a velocidade atual.
- Os presets viraram uma fileira de botões com borda, sempre em ordem crescente, como o slider. O ativo fica invertido.
- Resultado: a diferença de duração aparece embaixo da duração de saída, no mesmo formato de tempo ("+0:44.19 mais longo"), e o tom diz o efeito ("−3.86 st, mais grave"). A linha Frequência saiu, porque repetia a velocidade.
- Arquivo original: o nome aparece sem a extensão e com a `/` que o yt-dlp troca por `⧸`. Formato e tamanho ficam numa linha pequena embaixo do nome. A duração saiu, porque já está em Resultado; amostragem e canais aparecem como "48 kHz" e "Estéreo".

## Outubro de 2026: login de um botão

- Conteúdo restrito virou **Conta do YouTube**, com um botão só: Entrar no YouTube. O menu de oito opções saiu; navegador específico e arquivo de cookies ficaram em Opções avançadas.
- Quando um vídeo pede login, a barra de link mostra Entrar no YouTube. Ao terminar o login, o app tenta o mesmo link de novo sozinho.
- O app percebe sozinho quando o login termina; não existe mais o passo Concluir.
- A janela de login usa o primeiro navegador compatível instalado (Edge, Chrome, Chromium, Brave ou Vivaldi), no Windows e no Linux. Antes, exigia o Edge.
- Sessão que o YouTube deixou de aceitar aparece como "Sessão expirada", com Entrar de novo, em vez de um erro genérico.
- O arquivo de cookies pode ser escolhido pela interface, sem variável de ambiente.

## Outubro de 2026: download pronto

- O VARISPEED ganhou um download para Windows (`.zip`) e Linux (`.tar.gz`) que abre sem instalar nada: Python portátil com as dependências e Node.js LTS vêm na pasta `runtime/`.
- O GitHub Actions monta os dois pacotes a cada tag `v*`, testa cada um fora da pasta em que foi montado e os anexa a um rascunho de release.
- `VARISPEED.vbs` usa o Python do pacote quando ele existe. No Linux, `VARISPEED.sh` abre o mesmo launcher gráfico do Windows e `criar-atalho.sh` coloca o app no menu.

## Outubro de 2026: atualização do yt-dlp

- Configurações → Sistema mostra a versão do yt-dlp e a mais recente, com um botão para atualizar. Depois da instalação o servidor se reinicia sozinho e a página confirma quando ele volta com a versão nova.
- O launcher atualiza o yt-dlp ao abrir, no máximo uma vez por dia. Sem internet ou com erro, o app abre com a versão instalada. A opção pode ser desligada.
- O canal Nightly instala as pré-versões, que costumam corrigir o YouTube antes da estável.
- Só o computador em que o VARISPEED roda pode atualizar; um celular na rede local só vê a versão.

## Outubro de 2026: padronização da interface

Medidas, estados e ícones agora seguem as regras de [docs/PADRAO_UI.md](docs/PADRAO_UI.md). A troca de ícones está documentada em [docs/REVISAO_ICONES.md](docs/REVISAO_ICONES.md).

### Editor

- O editor vazio mostra uma ação de importação no centro. Com áudio carregado, mostra a duração original ao lado da duração de saída e o efeito da velocidade no tom.
- Velocidade, Resultado e Arquivo original perderam a numeração. Os passos de velocidade ficam lado a lado e os presets deixaram de usar uma faixa preenchida.
- Arquivo original virou uma seção sempre visível. A capa ocupa a largura do painel em 16:9, com a thumbnail desfocada atrás do bloco (50% com bloom no tema escuro, 12% sem bloom no claro). O nome do arquivo quebra linha em vez de ser cortado.
- O painel não comprime mais os blocos na vertical. Quando o conteúdo passa da altura, o painel rola.
- Uma velocidade inválida mostra o erro junto ao campo, mantém o texto para edição e conserva o último ajuste válido no áudio.
- A exportação mostra nome, formato, profundidade e normalização junto ao botão e usa os ajustes confirmados no início da operação.

### Ícones

- Play, pause e stop passaram a usar os desenhos do Lucide, preenchidos. Agora todos os ícones de interface são Lucide.
- O traço tem 1,5 px na tela em todos os tamanhos. Antes ia de 1,1 px nos ícones de 12 px a 3 px no de 32 px.
- A importação por link sem capa mostra o ícone de onda, como a Biblioteca, em vez do texto ÁUDIO. A pausa sobre a capa da linha usa o mesmo ícone do transporte.

### Biblioteca

- O cabeçalho reúne Explorar, Ordenar, busca e Nova categoria. Voltar ao editor ficou separado. As faixas exclusivas de categoria e de ordenação foram removidas, assim como as instruções de teclado abaixo da lista. Os atalhos continuam funcionando.
- A busca começa como uma lupa e abre até 240 px em 220 ms. Ctrl/Cmd+F abre a busca, e Escape fecha, limpa o filtro e devolve o foco à lupa. Uma busca com texto continua aberta.
- O detalhe da faixa foi reorganizado: origem e fechar no topo, capa 16:9, título de 20 px, duração e velocidade sem caixas e categoria abaixo de uma única divisória. As ações ficam fixas no rodapé.
- A thumbnail desfocada aparece atrás de cada linha da lista e do painel de detalhes. Na lista, a cor some nos últimos 160 px para não atrapalhar duração e velocidade, e cada linha recorta o próprio blur.
- O blur atrás das linhas, do painel de detalhes e de Arquivo original ficou mais claro e ganhou bloom no tema escuro. Título e artista ganharam uma sombra curta para continuarem legíveis.
- Os botões de zoom e centralização do grafo foram removidos (`showControls: false`).
- A câmera do grafo não deixa mais o mapa sumir. Se ele cabe na tela, volta inteiro; se é maior, volta cobrindo 75% da área. Além do limite, o arrasto tem resistência e a câmera volta com uma mola.
- O zoom pela roda fica preso no ponto sob o cursor, mesmo com vários giros seguidos.
- No celular, dois dedos dão zoom. No touchpad, a pinça dá zoom e a rolagem com dois dedos move o mapa.
- Soltar o arrasto em movimento deixa uma inércia curta, que não aparece com movimento reduzido.
- Ao abrir uma categoria, o mapa encolhe sem que a bolinha suma atrás da lista; a câmera só anima o zoom até ela.
- O enquadramento conta o raio e o nome de cada nó, então nomes e contagens não ficam colados na borda.

### Configurações

- O painel mostra uma seção por vez, escolhida num seletor. Sistema, Atalhos e Diagnóstico continuam disponíveis, e há uma seção nova, Sobre o VARISPEED, com os créditos. Ao terminar a medição do grafo, o painel abre em Diagnóstico.
- Os switches têm tamanho fixo de 36 × 20 px, com área de clique de 36 × 28 px no desktop e 44 × 44 px no toque.
- Cada ajuda abre num painel com título e botão de fechar. Só uma fica aberta por vez, e fechar devolve o foco ao botão de ajuda.

### Controles e ícones

- Campos, selects, dropdowns e botões usam cantos retos (`--radius: 0`).
- O foco de teclado reforça a borda que o controle já tem, sem outline e sem mudar a espessura. Os botões ganham borda de 1 px no hover; ela já ocupa espaço no estado normal, então nada se desloca.
- A variante `.btn--outline` marca ações independentes: Nova categoria, Analisar link, Salvar preset, Copiar endereço e Copiar relatório.
- Várias molduras e divisórias repetidas foram tiradas de botões, presets, Biblioteca, detalhe da faixa, editor e Configurações. Campos, switches, menus, modal e painel lateral mantêm as bordas.
- Os ícones feitos à mão foram trocados por uma seleção local do Lucide, sem dependência nova. Os botões de transporte continuam preenchidos.
- As barras de rolagem usam o mesmo estilo fino em todo o app, inclusive na tela de inicialização.
- Saíram algumas frases de orientação: "Selecione um ponto para explorar", os resumos de efeito da velocidade ("Mais lento e mais grave...") e a sequência de passos da importação por link.

### Testes

- `tests/ui-controls.test.js` e `tests/ui-export.test.js` cobrem velocidade, exportação, navegação das Configurações, switches e ajudas.
- `tests/ui-policy.test.js` passou a exigir foco sem outline e reconhece `.btn--outline:focus-visible` como nome de classe.
- `python3 tests/run-ui-browser.py` testa 18 interações por largura no Firefox, com backend simulado e perfil temporário.

Na validação local passaram os 86 testes JavaScript, os 46 testes Python, o Ruff e a validação HTML. Também foram conferidos no Chromium, com o backend real, os dois temas entre 320 e 1840 px. Um WAV de 2 s exportado a 125% saiu com 1,6 s, e importar e exportar arquivos locais não fez nenhuma requisição aos endpoints de mídia do backend. Não foram testados downloads de plataformas externas, autenticação real nem leitores de tela.
