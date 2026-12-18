# mysamsung

App para TVs Samsung (Tizen, web app `.wgt`) instalada a partir do PC. Mostra os vídeos enviados pelo
[mysamsung Manager](https://github.com/xjpmauricio/mysamsung-manager) (app do PC), **guardados na pen USB da TV**
— depois vêem-se sem o PC.

- O PC prepara um MP4 que a TV lê (copia ou converte, ex.: AV1 → H.264); a TV descarrega-o para a pen
  (`/opt/media/USBDriveA1/mysamsung`), com barra de progresso no tile; a imagem do tile também fica na pen.
- **Pasta Movies:** num disco ou pen ligado à TV, os vídeos da pasta `Movies` (na raiz, com subpastas) aparecem na grelha
  a seguir aos do PC, com os `.srt` ao lado (`Filme.srt`, `Filme.pt.srt`…; língua pelo nome ou pelo texto). As faixas de
  áudio e de legendas de dentro do `.mkv` vêm da TV. A app só os lê: nunca os apaga.
- O leitor é igual ao do TV Player (mesmos ícones, barra, botões, menus LEGENDAS / ÁUDIO / RÁCIO DA IMAGEM e avisos).
- Vídeos com mais de 2 GB chegam em partes (`id.p00.mkv`, `id.p01.mkv`…): o gestor de downloads desta TV (Tizen 4)
  pára sempre aos 2 GB e a app também não consegue escrever ficheiros maiores. O leitor junta as partes num só filme
  (tempo, barra e saltos contam o filme todo; passa sozinho à parte seguinte, com uma pausa de ~1 s).
- Tiles com imagem, tamanho e estado; espaço da pen no canto inferior direito.
- **Pastas** (botão *Nova pasta*): com ou sem **PIN de 4 dígitos** (escolher + confirmar; números do comando ou teclado no
  ecrã; 5 erros → espera 30 s). Uma pasta com PIN parece uma pasta normal (sem cadeado nem aviso, e sem contagem de
  vídeos) e pede o PIN
  **sempre** que se entra (sair, ou a app ir para segundo plano, volta a trancá-la). Dentro da pasta: espaço que ocupa e
  duração total (a dos filmes do disco é lida do cabeçalho MKV/MP4). Cada vídeo de uma pasta tem *Remover da pasta*
  (ou verde), que o devolve ao início. Mudar o nome, mudar/tirar o PIN e apagar a pasta em *Opções da pasta*.
- **Seleção:** ☐ no cartão (ou amarelo), *Selecionar todos* / *Retirar seleção*; com seleção: *Reproduzir em loop*,
  *Juntar a playlist*, *Mover para pasta*.
- **Playlists** (quantas se quiser): *Reproduzir em loop* com vídeos selecionados cria "Playlist N" e dá-a em loop;
  *Nova playlist* escolhe nome e vídeos. Cada playlist só aparece onde foi criada (início ou a sua pasta) e só tem vídeos
  desse sítio. OK numa playlist abre as opções (reproduzir em loop, escolher os vídeos, mudar o nome, apagar).
  No leitor: OK pausa, ■ termina o loop.
- **Comando a partir do PC:** com o leitor aberto, a app manda o estado dele ao Manager de ~0,5 em 0,5 s
  (`POST /api/player`: tempo, faixas, volume, rácio) e faz os botões carregados no leitor do PC (`Player.command`).
- **Imagens dos filmes da pasta Movies:** esta TV não consegue copiar um frame de vídeo, por isso é o Manager do PC
  que as faz: pede à TV só uns bocados do ficheiro (cabeçalho + ~24 MB a meio no MKV; o índice e um keyframe no MP4),
  tira um keyframe a ~12% do filme com o ffmpeg, e a TV guarda a imagem na pen (`mysamsung/<id>.jpg`) — depois vê-se
  sem o PC. Só acontece com o Manager aberto; um filme que esteja a dar é deixado para mais tarde.
- Pastas e playlists ficam **na pen** (`mysamsung/library.json`, vão com a pen; PIN guardado só como hash) e são
  sincronizadas com o Manager do PC (separador *Como na TV*): a TV manda o estado (`POST /api/library`) e aplica as
  mudanças pedidas no PC (`ops` no `/api/links`).
- Leitor (`app/player.js`, AVPlay da Samsung: MP4 e MKV) com o desenho do TV Player do PC: barra de tempo, ⟲10 · ▶ · 10⟳ · ■,
  título e informação ("Termina às…"), menus **Legendas** (Desligadas · encontradas para este filme · dentro do ficheiro ·
  tamanho · atraso), **Áudio** e **Rácio da imagem** (Original, 16:9, 4:3, 21:9, Preencher, Esticar).
  Legendas e áudio escolhidos pela língua preferida (a última escolhida; legendas em português por omissão) e lembrados por vídeo.
  Comando: OK pausa, ◀ ▶ 10 s (acelera se ficar carregada), ⏪ ⏩ 30 s, verde = áudio, amarelo = legendas, azul = rácio,
  vermelho = do início, Voltar sai. Continua onde parou ("Continuar em mm:ss" / "Ver do início").
- Separadores **Vídeos · Downloads** no topo (▲ a partir da barra). Os links mandados pelo separador *Downloads* do
  Manager são descarregados **pela TV** (`tizen.download`, 2 ao mesmo tempo) para `Movies/<pasta>` no disco USB, com tudo
  o que está a meio nessa pasta (`Filme.mkv.download`, `Filme.mysamsung-download.json`). Retomam sozinhos depois de a TV
  desligar ou de faltar a rede (a parte em curso recomeça); sem espaço, o download pára e avisa.
  O filme só aparece na pasta no fim, depois de verificado (tamanho, cabeçalho MKV/MP4 e duração).
  No ecrã Downloads (sem pôr links): barra, tamanho, %, velocidade, tempo que falta; OK nos botões, ▶ pausa/retoma,
  vermelho apaga (com confirmação), Voltar regressa aos vídeos. O estado e os comandos sincronizam com o PC
  (`POST /api/downloads`).
- Os downloads que o Manager faz **no PC** também aparecem neste ecrã ("Descarregado pelo PC"), com o mesmo estado e
  botões (pausar, retomar, apagar — vão para o PC); com o Manager fechado ficam com o último estado. Quando o PC acaba,
  a TV copia o filme do PC para a pasta escolhida (um ficheiro até 2 GB, partes acima disso) e verifica-o como os seus.
- MKV com mais de 2 GB descarregados pela TV: cada parte é um bocado do link (pedido com Range) a que a TV escreve por
  cima um cabeçalho novo e junta o índice; as partes (`Filme.pt01.mkv`…) e `Filme.mysamsung-parts.json` aparecem como um
  só filme (um cartão, o mesmo leitor, legendas `Filme.pt.srt`; apagar apaga todas as partes). Os tempos dentro de cada
  parte são os do filme, e as legendas e o áudio escolhidos mantêm-se ao passar de parte.
- Apagar (⬇ ou vermelho, com confirmação) tira o vídeo da pen e do PC.
- **Todos os filmes ficam na pasta Movies do disco.** Um vídeo enviado pelo Manager é recebido em `mysamsung/` (nomes
  do PC) e, no fim, passa para `Movies/` com o nome do filme (`Filme.mkv`, ou `Filme.pt01.mkv`… +
  `Filme.mysamsung-parts.json` com `"rel": true` — tempos de cada parte a partir de 0 — e `Filme.pt.srt`). Daí em diante
  é um filme do disco (envio de .srt, duração, apagar no cartão); pastas, playlists e posição passam para ele
  (`diskIdMap`). O vídeo do PC fica marcado (`files[id].moved`, também em `mysamsung/videos.json`) para não voltar a
  ser recebido; apagá-lo no PC já não apaga o filme da TV. Os que já estavam em `mysamsung/` passam um de cada vez.
- O endereço do PC é gravado na app pelo `Instalar.ps1` (`config.js`).
- `app/config.xml`: nome `mysamsung`, ID `MySmsngTv1.mysamsung`, perfil `tv-samsung`
- `app/index.html`, `app/style.css`, `app/app.js`: o ecrã (1920×1080), tiles, leitor e navegação com o comando
- `app/icon.png`: ícone 512×512, gerado por `tools/make-icon.ps1`

## Instalar na TV a partir do PC

TV de teste: Samsung UE55NU7026 (2018, Tizen 4.0) em `192.168.1.230`; PC em `192.168.1.246`.

1. **Modo programador na TV** (uma vez, com o comando):
   Apps → carregar `1 2 3 4 5` → **Developer mode: On** → Host PC IP `192.168.1.246` → OK → desligar e voltar a ligar a TV.
2. **Tizen Studio** (CLI + extensão TV) instalado no PC, a partir do site de programadores da Samsung.
3. **Certificado:** primeiro tenta-se um certificado Tizen normal. Se a TV o recusar, é preciso um
   certificado Samsung (Certificate Manager + conta Samsung), que inclui o DUID da TV.
4. Empacotar e instalar:

```
sdb connect 192.168.1.230:26101
tizen package -t wgt -s <perfil> -- app
tizen install -n mysamsung.wgt -t <id-da-tv>
tizen run -p MySmsngTv1.mysamsung -t <id-da-tv>
```
