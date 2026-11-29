/* mysamsung (TV) — mostra os links enviados pelo "mysamsung Manager" do PC e reproduz os vídeos.
 * O PC é a fonte da lista (GET /api/links); a TV guarda uma cópia para mostrar mesmo com o PC desligado.
 * Escrito em JS simples (sem dependências) para o motor web do Tizen 4 (TV de 2018). */
(function () {
  'use strict';

  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 10009, RED: 403,
              PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, FF: 417, RW: 412 };
  var COLS = 4;
  var POLL_MS = 3000;

  var $ = function (id) { return document.getElementById(id); };
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
  };

  // ---------- endereço do PC ----------
  // 1) dados de arranque (o PC abre a app com o seu endereço), 2) último conhecido, 3) o gravado na instalação.
  var server = store.get('server', null) || window.MYSAMSUNG_SERVER || null;

  function readLaunchData() {
    try {
      var ac = tizen.application.getCurrentApplication().getRequestedAppControl();
      var data = (ac && ac.appControl && ac.appControl.data) || [];
      for (var i = 0; i < data.length; i++) {
        var v = data[i].value && data[i].value[0];
        if (!v) continue;
        try { var j = JSON.parse(v); if (j && j.values) v = j.values; } catch (e) { }
        if (typeof v === 'string' && /^https?:\/\//.test(v)) { setServer(v); return; }
      }
    } catch (e) { }
  }
  function setServer(url) {
    server = url.replace(/\/+$/, '');
    store.set('server', server);
  }

  // ---------- estado ----------
  var links = store.get('links', []);           // cópia local da lista
  var pendingDeletes = store.get('pendingDeletes', []); // apagados com o PC desligado
  var lastJson = '';
  var focus = { index: 0, part: 'tile' };       // part: 'tile' | 'del'
  var mode = 'grid';                            // 'grid' | 'confirm' | 'player'
  var confirmChoice = 0;                        // 0 = Apagar, 1 = Cancelar
  var confirmId = null;
  var online = false;

  // ---------- rede ----------
  function request(method, path, cb) {
    if (!server) { cb(false); return; }
    var x = new XMLHttpRequest();
    x.open(method, server + path, true);
    x.timeout = 4000;
    x.onload = function () { cb(x.status >= 200 && x.status < 300, x.responseText); };
    x.onerror = x.ontimeout = function () { cb(false); };
    try { x.send(); } catch (e) { cb(false); }
  }

  function poll() {
    request('GET', '/api/links', function (ok, text) {
      setOnline(ok);
      if (ok) {
        flushDeletes();
        var data = null;
        try { data = JSON.parse(text); } catch (e) { }
        if (data) {
          // só redesenha se a lista mudou (o resto da resposta, como o "play", muda a cada pedido)
          var listJson = JSON.stringify(data.links || []);
          if (listJson !== lastJson) {
            lastJson = listJson;
            links = (data.links || []).filter(function (l) { return pendingDeletes.indexOf(l.id) < 0; });
            store.set('links', links);
            onListChanged();
          }
          handlePlayRequest(data.play);
        }
      }
      setTimeout(poll, POLL_MS);
    });
  }

  // A lista mudou no PC (vídeo enviado ou apagado): redesenha; se o vídeo aberto / a apagar já não existe, fecha-o.
  function exists(id) { for (var i = 0; i < links.length; i++) if (links[i].id === id) return true; return false; }
  function onListChanged() {
    if (mode === 'player' && player && !exists(player.id)) { closePlayer(); toast('Este vídeo foi apagado no PC.'); }
    if (mode === 'confirm' && confirmId && !exists(confirmId)) closeConfirm(false);
    render();
  }

  // ---------- espaço livre na TV ----------
  // Os vídeos não são gravados na TV (streaming); isto mostra o armazenamento interno, para decidir se dá para guardar vídeos.
  function gb(b) { return (b / 1073741824).toFixed(1).replace('.', ',') + ' GB'; }
  function readStorage() {
    try {
      tizen.systeminfo.getPropertyValue('STORAGE', function (s) {
        var total = 0, free = 0, units = s.units || [];
        for (var i = 0; i < units.length; i++) {
          if (units[i].type === 'INTERNAL') { total += units[i].capacity; free += units[i].availableCapacity; }
        }
        if (!total && units.length) { total = units[0].capacity; free = units[0].availableCapacity; }
        if (!total) return;
        $('storageText').textContent = gb(free) + ' livres de ' + gb(total);
        $('storage').className = 'status storage';
        request('GET', '/api/tvinfo?total=' + Math.round(total) + '&free=' + Math.round(free), function () { });
      }, function () { });
    } catch (e) { }
  }

  // Play pedido no PC (botão ▶ de um tile): abre esse vídeo, uma só vez por pedido e só se for recente.
  var lastPlaySeq = store.get('lastPlaySeq', 0);
  function handlePlayRequest(p) {
    if (!p || p.seq === lastPlaySeq) return;
    lastPlaySeq = p.seq;
    store.set('lastPlaySeq', lastPlaySeq);
    if (p.ageSec > 60) return; // pedido antigo (ex.: a app abriu muito depois)
    var l = null;
    for (var i = 0; i < links.length; i++) if (links[i].id === p.id) { l = links[i]; focus.index = i; focus.part = 'tile'; }
    if (!l) return;
    if (mode === 'confirm') closeConfirm(false);
    if (mode === 'player') closePlayer();
    render();
    openLink(l);
  }

  function flushDeletes() {
    pendingDeletes.slice().forEach(function (id) {
      request('POST', '/api/links/' + id + '/delete', function (ok) {
        if (ok || ok === false) { /* 404 = já não existe: também serve */ }
        pendingDeletes = pendingDeletes.filter(function (x) { return x !== id; });
        store.set('pendingDeletes', pendingDeletes);
      });
    });
  }

  function setOnline(ok) {
    online = ok;
    var s = $('status');
    s.className = 'status ' + (ok ? 'ok' : 'off');
    $('statusText').textContent = !server ? 'Sem endereço do PC — envia um link a partir do PC'
      : ok ? 'Ligado ao PC' : 'PC desligado — a mostrar a última lista';
  }

  // ---------- grelha ----------
  function esc(s) { return String(s || '').replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function badge(l) { return l.kind === 'youTube' ? '▶ YouTube' : l.kind === 'video' ? '▶ Vídeo' : '↗ Web'; }
  function hint(l) { return l.kind === 'web' ? 'OK ▶ abre no browser' : l.convert ? 'OK ▶ ver (convertido pelo PC)' : 'OK ▶ ver na app'; }

  function render() {
    var keepId = links[focus.index] && links[focus.index].id;
    var html = '';
    for (var i = 0; i < links.length; i++) {
      var l = links[i];
      var bg = l.thumbnail ? ' style="background-image:url(\'' + esc(l.thumbnail) + '\')"' : '';
      html += '<div class="tile" id="t' + i + '">' +
                '<div class="thumb"' + bg + '>' + (l.thumbnail ? '' : '<div class="ph">▶</div>') +
                  '<div class="badge">' + badge(l) + '</div><div class="play">▶</div></div>' +
                '<div class="info"><div class="title">' + esc(l.title) + '</div>' +
                  '<div class="source">' + esc(l.source) + '</div>' +
                  '<div class="actions"><span class="hint">' + hint(l) + '</span><span class="del" id="d' + i + '" title="Apagar">' + TRASH_SVG + '</span></div>' +
                '</div></div>';
    }
    $('grid').innerHTML = html;
    $('empty').className = links.length ? 'empty hidden' : 'empty';
    $('hints').className = links.length ? '' : 'hidden';
    // mantém o foco no mesmo vídeo depois de atualizar
    var idx = 0;
    for (var j = 0; j < links.length; j++) if (links[j].id === keepId) idx = j;
    focus.index = Math.min(idx, Math.max(0, links.length - 1));
    if (!links.length) focus.part = 'tile';
    paintFocus();
  }

  function paintFocus() {
    var tiles = document.querySelectorAll('.tile, .del');
    for (var i = 0; i < tiles.length; i++) tiles[i].classList.remove('focus');
    if (!links.length) return;
    var el = $((focus.part === 'del' ? 'd' : 't') + focus.index);
    if (el) el.classList.add('focus');
    if (focus.part === 'del') $('t' + focus.index).classList.add('focus');
    // deslocar a grelha para a linha do foco ficar visível
    var row = Math.floor(focus.index / COLS);
    var rowH = 412; // altura do tile + margem
    var visibleRows = 2;
    var top = Math.max(0, row - (visibleRows - 1)) * rowH;
    $('grid').style.transform = 'translateY(' + (-top) + 'px)';
  }

  function moveFocus(key) {
    if (!links.length) return;
    var i = focus.index;
    if (key === KEY.LEFT && i % COLS > 0) i--;
    else if (key === KEY.RIGHT && i % COLS < COLS - 1 && i + 1 < links.length) i++;
    else if (key === KEY.DOWN) {
      if (focus.part === 'tile') { focus.part = 'del'; paintFocus(); return; }
      if (i + COLS < links.length) { i += COLS; focus.part = 'tile'; }
      else if (Math.floor(i / COLS) < Math.floor((links.length - 1) / COLS)) { i = links.length - 1; focus.part = 'tile'; }
    } else if (key === KEY.UP) {
      if (focus.part === 'del') { focus.part = 'tile'; paintFocus(); return; }
      if (i - COLS >= 0) { i -= COLS; focus.part = 'del'; }
    }
    focus.index = i;
    paintFocus();
  }

  // ---------- apagar ----------
  function askDelete() {
    var l = links[focus.index];
    if (!l) return;
    mode = 'confirm';
    confirmChoice = 1; // por segurança, começa em "Cancelar"
    confirmId = l.id;
    $('confirmTitle').textContent = l.title;
    $('confirm').className = 'modal';
    paintConfirm();
  }
  function paintConfirm() {
    $('confirmYes').className = 'btn danger' + (confirmChoice === 0 ? ' focus' : '');
    $('confirmNo').className = 'btn' + (confirmChoice === 1 ? ' focus' : '');
  }
  function closeConfirm(doDelete) {
    $('confirm').className = 'modal hidden';
    mode = 'grid';
    if (!doDelete) return;
    // apaga o vídeo da confirmação (a lista pode ter mudado entretanto)
    var idx = -1;
    for (var i = 0; i < links.length; i++) if (links[i].id === confirmId) idx = i;
    if (idx < 0) return;
    var l = links[idx];
    links.splice(idx, 1);
    store.set('links', links);
    focus.part = 'tile';
    render();
    request('POST', '/api/links/' + l.id + '/delete', function (ok) {
      if (!ok) { pendingDeletes.push(l.id); store.set('pendingDeletes', pendingDeletes); }
    });
    toast('Apagado: ' + l.title);
  }

  // ---------- leitor ----------
  var player = null; // { kind, el, time, dur, playing, title, url }
  var fadeTimer = null;

  function openLink(l) {
    if (l.kind === 'web') { openInBrowser(l.url); return; }
    if (l.kind === 'youTube' && !server) { toast('Liga a app no PC para ver vídeos do YouTube.'); return; }
    if (l.convert && !online) { toast('Este vídeo é convertido pelo PC — abre o mysamsung Manager no PC.'); return; }

    mode = 'player';
    player = { kind: l.kind, id: l.id, time: 0, dur: 0, playing: false, title: l.title, url: l.url, ready: false };
    $('player').className = 'player';
    $('playerMsg').className = 'player-msg hidden';
    $('spinner').className = 'spinner';
    $('ctlTitle').textContent = l.title;
    updateControls();
    showControls();

    var stage = $('stage');
    if (l.kind === 'youTube') {
      // A página do leitor vem do PC: o YouTube precisa de uma origem http "normal" para aceitar o vídeo.
      var f = document.createElement('iframe');
      f.src = server + '/player/youtube?v=' + encodeURIComponent(l.videoId);
      f.setAttribute('allow', 'autoplay; encrypted-media');
      stage.innerHTML = '';
      stage.appendChild(f);
      player.el = f;
    } else {
      var v = document.createElement('video');
      // Formatos que a TV não lê (ex.: AV1): o PC converte em tempo real; o stream começa no instante pedido (?t=)
      player.convert = !!l.convert;
      player.id = l.id;
      player.offset = 0;
      player.fixedDur = l.durationSec || 0;
      v.src = l.convert ? streamUrl(l.id, 0) : l.url;
      v.autoplay = true;
      v.addEventListener('timeupdate', function () {
        if (!player || player.seekPending) return;
        player.time = player.offset + v.currentTime;
        player.dur = player.fixedDur || (isFinite(v.duration) ? v.duration : 0);
        updateControls();
      });
      v.addEventListener('playing', function () { if (player) { player.playing = true; player.ready = true; $('spinner').className = 'spinner hidden'; updateControls(); } });
      v.addEventListener('pause', function () { if (player) { player.playing = false; updateControls(); showControls(); } });
      v.addEventListener('waiting', function () { $('spinner').className = 'spinner'; });
      v.addEventListener('ended', function () { closePlayer(); });
      v.addEventListener('error', function () {
        playerError(player && player.convert
          ? 'O PC não conseguiu converter este vídeo (o link pode ter expirado).<br><b>Voltar</b> sai'
          : 'A TV não conseguiu reproduzir este vídeo.<br><b>OK</b> abre-o no browser · <b>Voltar</b> sai');
      });
      stage.innerHTML = '';
      stage.appendChild(v);
      player.el = v;
    }
  }

  window.addEventListener('message', function (e) {
    var m = e.data || {};
    if (m.src !== 'mysamsung-yt' || !player) return;
    if (m.type === 'time') { player.time = m.data.t; player.dur = m.data.d; updateControls(); }
    else if (m.type === 'state') {
      // 1 = a reproduzir, 2 = pausa, 3 = a carregar, 0 = fim
      player.playing = m.data === 1;
      if (m.data === 1) { player.ready = true; $('spinner').className = 'spinner hidden'; }
      if (m.data === 3) $('spinner').className = 'spinner';
      if (m.data === 2) showControls();
      if (m.data === 0) closePlayer();
      updateControls();
    } else if (m.type === 'error') {
      playerError(m.data === 101 || m.data === 150
        ? 'O dono deste vídeo não permite vê-lo fora do YouTube.<br><b>OK</b> abre-o no browser · <b>Voltar</b> sai'
        : 'O YouTube não conseguiu reproduzir este vídeo (erro ' + m.data + ').<br><b>OK</b> abre-o no browser · <b>Voltar</b> sai');
    }
  });

  function playerError(msg) {
    if (!player) return;
    player.error = true;
    $('spinner').className = 'spinner hidden';
    $('playerMsg').innerHTML = msg;
    $('playerMsg').className = 'player-msg';
  }

  function ytCmd(cmd, t) { try { player.el.contentWindow.postMessage({ cmd: cmd, t: t }, '*'); } catch (e) { } }

  function togglePlay() {
    if (!player) return;
    if (player.kind === 'youTube') ytCmd('toggle');
    else if (player.el.paused) player.el.play(); else player.el.pause();
    showControls();
  }
  // HLS convertido pelo PC; "s" identifica esta sessão de conversão (cada "ver"/salto é uma nova)
  function streamUrl(id, t) { return server + '/stream/' + id + '.m3u8?t=' + Math.round(t) + '&s=' + new Date().getTime(); }

  // ícone "apagar" (o mesmo desenho do botão da app do PC)
  var TRASH_SVG = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M4 6h16"/><path d="M9 6V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V6"/>' +
    '<path d="M6 6l1 13.2A2 2 0 0 0 9 21h6a2 2 0 0 0 2-1.8L18 6"/><path d="M10 10.5v6"/><path d="M14 10.5v6"/></svg>';

  var seekTimer = null;
  function seek(delta) {
    if (!player || !player.dur) return;
    var t = Math.max(0, Math.min(player.dur - 1, player.time + delta));
    player.time = t;
    if (player.kind === 'youTube') ytCmd('seek', t);
    else if (player.convert) {
      // vídeo convertido: junta saltos seguidos e recomeça a conversão no instante final
      player.seekPending = true;
      clearTimeout(seekTimer);
      seekTimer = setTimeout(function () {
        if (!player) return;
        player.offset = player.time;
        player.seekPending = false;
        $('spinner').className = 'spinner';
        player.el.src = streamUrl(player.id, player.offset);
        player.el.play();
      }, 650);
    }
    else player.el.currentTime = t;
    updateControls();
    showControls();
  }

  function closePlayer() {
    if (!player) return;
    try { if (player.kind !== 'youTube') player.el.pause(); } catch (e) { }
    $('stage').innerHTML = '';
    $('player').className = 'player hidden';
    player = null;
    mode = 'grid';
    paintFocus();
  }

  function fmt(s) {
    s = Math.max(0, Math.floor(s || 0));
    var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
  }
  function updateControls() {
    if (!player) return;
    var p = player.dur ? Math.min(1, player.time / player.dur) : 0;
    $('ctlFill').style.width = (p * 100) + '%';
    $('ctlKnob').style.left = (p * 100) + '%';
    $('ctlTime').textContent = fmt(player.time);
    $('ctlDur').textContent = fmt(player.dur);
    $('ctlPlay').textContent = player.playing ? '❚❚' : '▶';
  }
  // Controlos do leitor (padrão das TVs): aparecem com qualquer tecla; desaparecem após 4 s sem teclas
  // enquanto o vídeo está a tocar; ficam visíveis em pausa, a carregar, ou com erro.
  var controlsVisible = true;
  var HIDE_MS = 4000;
  function showControls() {
    controlsVisible = true;
    $('controls').className = 'controls';
    $('player').style.cursor = '';
    scheduleHide();
  }
  function scheduleHide() {
    clearTimeout(fadeTimer);
    fadeTimer = setTimeout(function () {
      if (!player) return;
      if (player.playing && !player.seekPending && !player.error) hideControls();
      else scheduleHide(); // ainda em pausa / a carregar: volta a verificar
    }, HIDE_MS);
  }
  function hideControls() {
    controlsVisible = false;
    $('controls').className = 'controls faded';
    $('player').style.cursor = 'none';
  }

  function openInBrowser(url) {
    try {
      var ctl = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/view', url, null, null, null);
      tizen.application.launchAppControl(ctl, 'org.tizen.browser',
        function () { }, function () { window.open(url); });
    } catch (e) { window.open(url); }
  }

  // ---------- teclas ----------
  document.addEventListener('keydown', function (e) {
    var k = e.keyCode;
    if (mode === 'player') {
      if (k === KEY.BACK || k === KEY.STOP) closePlayer();
      else if (player && player.error) { if (k === KEY.ENTER) { var u = player.url; closePlayer(); openInBrowser(u); } }
      else if (!controlsVisible && (k === KEY.ENTER || k === KEY.UP || k === KEY.DOWN)) showControls();
      else if (k === KEY.ENTER || k === KEY.PLAYPAUSE) togglePlay();
      else if (k === KEY.PLAY) { player.kind === 'youTube' ? ytCmd('play') : player.el.play(); showControls(); }
      else if (k === KEY.PAUSE) { player.kind === 'youTube' ? ytCmd('pause') : player.el.pause(); showControls(); }
      else if (k === KEY.LEFT) seek(-10);
      else if (k === KEY.RIGHT) seek(10);
      else if (k === KEY.RW) seek(-30);
      else if (k === KEY.FF) seek(30);
      else showControls();
      e.preventDefault();
      return;
    }
    if (mode === 'confirm') {
      if (k === KEY.LEFT || k === KEY.RIGHT) { confirmChoice = 1 - confirmChoice; paintConfirm(); }
      else if (k === KEY.ENTER) closeConfirm(confirmChoice === 0);
      else if (k === KEY.BACK) closeConfirm(false);
      e.preventDefault();
      return;
    }
    // grelha
    if (k === KEY.LEFT || k === KEY.RIGHT || k === KEY.UP || k === KEY.DOWN) moveFocus(k);
    else if (k === KEY.ENTER) { if (focus.part === 'del') askDelete(); else if (links[focus.index]) openLink(links[focus.index]); }
    else if (k === KEY.RED) askDelete();
    else if (k === KEY.BACK) { try { tizen.application.getCurrentApplication().exit(); } catch (x) { } }
    else return;
    e.preventDefault();
  });

  // rato / ponteiro do comando
  document.addEventListener('click', function (e) {
    if (mode !== 'grid') return;
    var t = e.target;
    while (t && t !== document.body) {
      if (t.id && /^d\d+$/.test(t.id)) { focus.index = +t.id.slice(1); focus.part = 'del'; paintFocus(); askDelete(); return; }
      if (t.id && /^t\d+$/.test(t.id)) { focus.index = +t.id.slice(1); focus.part = 'tile'; paintFocus(); openLink(links[focus.index]); return; }
      t = t.parentNode;
    }
  });

  var toastTimer = null;
  function toast(text) {
    $('toast').textContent = text;
    $('toast').className = 'toast';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { $('toast').className = 'toast hidden'; }, 3500);
  }

  // ---------- arranque ----------
  try {
    tizen.tvinputdevice.registerKeyBatch(['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop',
      'MediaFastForward', 'MediaRewind', 'ColorF0Red']);
  } catch (e) { }
  // a app pode ser reaberta pelo PC já a correr: lê de novo o endereço
  window.addEventListener('appcontrol', function () { readLaunchData(); });

  readLaunchData();
  readStorage();
  setInterval(readStorage, 60000);
  render();
  setOnline(false);
  poll();
})();
