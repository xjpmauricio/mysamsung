# mysamsung

App para TVs Samsung (Tizen, web app `.wgt`) instalada a partir do PC. Mostra os links de vídeo enviados pelo
[mysamsung Manager](https://github.com/xjpmauricio/mysamsung-manager) (app do PC) e reproduz-os:

- **YouTube** e **ficheiros de vídeo** (`.mp4`, `.m3u8`…) num leitor dentro da app (controlos que se escondem; OK, ◀ ▶ 10 s, ⏪ ⏩ 30 s);
- **formatos que a TV não lê** (ex.: AV1) convertidos pelo PC em tempo real (HLS H.264);
- **outros sites** no browser da TV.

Tiles com pré-visualização; ⬇ ou o botão vermelho apagam (com confirmação), também no PC. Mostra o espaço livre da TV.
O endereço do PC é gravado na app pelo `Instalar.ps1` (`config.js`).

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
