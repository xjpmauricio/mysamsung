/* mysamsung (TV) — vídeos enviados pelo "mysamsung Manager" do PC, guardados na pen USB da TV.
 * Fluxo: o PC prepara um MP4 que a TV lê → a TV descarrega-o para a pen (com progresso no tile e no PC)
 * → depois vê-se sem o PC. A lista vem do PC (GET /api/links) e fica guardada na TV.
 * Escrito em JS simples (sem dependências) para o motor web do Tizen 4 (TV de 2018). */
(function () {
  'use strict';

  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 10009, RED: 403,
              PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, FF: 417, RW: 412 };
  var COLS = 4;
  var POLL_MS = 3000;
  var FOLDER = 'mysamsung';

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
        if (typeof v === 'string' && /^https?:\/\//.test(v)) { server = v.replace(/\/+$/, ''); store.set('server', server); return; }
      }
    } catch (e) { }
  }

  // ---------- estado ----------
  var links = store.get('links', []);                   // cópia local da lista
  var files = store.get('files', {});                   // vídeos na pen: id → { path, uri, size, done }
  var pendingDeletes = store.get('pendingDeletes', []); // apagados com o PC desligado
  var lastJson = '';
  var focus = { index: 0, part: 'tile' };               // part: 'tile' | 'del'
  var mode = 'grid';                                    // 'grid' | 'confirm' | 'player'
  var confirmChoice = 0, confirmId = null;
  var online = false;

  // ---------- rede ----------
  function request(method, path, cb) {
    if (!server) { cb(false); return; }
    var x = new XMLHttpRequest();
    x.open(method, server + path, true);
    x.timeout = 5000;
    x.onload = function () { cb(x.status >= 200 && x.status < 300, x.responseText); };
    x.onerror = x.ontimeout = function () { cb(false); };
    try { x.send(); } catch (e) { cb(false); }
  }
  // diagnóstico: mensagens da TV aparecem no log do PC
  function pcLog(m) { request('GET', '/api/log?m=' + encodeURIComponent(m), function () { }); }

  function poll() {
    request('GET', '/api/links', function (ok, text) {
      setOnline(ok);
      if (ok) {
        flushDeletes();
        var data = null;
        try { data = JSON.parse(text); } catch (e) { }
        if (data) {
          var listJson = JSON.stringify(data.links || []);
          if (listJson !== lastJson) {
            lastJson = listJson;
            links = (data.links || []).filter(function (l) { return pendingDeletes.indexOf(l.id) < 0; });
            store.set('links', links);
            onListChanged();
          }
          handlePlayRequest(data.play);
          pumpDownloads();
          pumpThumbs();
        }
      }
      setTimeout(poll, POLL_MS);
    });
  }

  function exists(id) { for (var i = 0; i < links.length; i++) if (links[i].id === id) return true; return false; }
  function find(id) { for (var i = 0; i < links.length; i++) if (links[i].id === id) return links[i]; return null; }

  // A lista mudou no PC: redesenha; o que o PC apagou sai também da pen.
  function onListChanged() {
    for (var id in files) if (files.hasOwnProperty(id) && !exists(id)) deleteLocal(id);
    if (downloading && !exists(downloading.id)) cancelDownload();
    if (mode === 'player' && player && !exists(player.id)) { closePlayer(); toast('Este vídeo foi apagado no PC.'); }
    if (mode === 'confirm' && confirmId && !exists(confirmId)) closeConfirm(false);
    render();
  }

  function flushDeletes() {
    pendingDeletes.slice().forEach(function (id) {
      request('POST', '/api/links/' + id + '/delete', function () {
        pendingDeletes = pendingDeletes.filter(function (x) { return x !== id; });
        store.set('pendingDeletes', pendingDeletes);
      });
    });
  }

  function setOnline(ok) {
    online = ok;
    $('status').className = 'status ' + (ok ? 'ok' : 'off');
    $('statusText').textContent = !server ? 'Sem endereço do PC' : ok ? 'Ligado ao PC' : 'PC desligado — vídeos na pen disponíveis';
  }

  // ---------- pen USB ----------
  var usb = null; // { label, total, free }
  var usbLogged = false, unitsLogged = false;
  function fmtSize(b) {
    if (!b) return '';
    return b >= 1073741824 ? (b / 1073741824).toFixed(1).replace('.', ',') + ' GB' : Math.round(b / 1048576) + ' MB';
  }

  function readUsb(cb) {
    try {
      tizen.filesystem.listStorages(function (list) {
        var st = null;
        for (var i = 0; i < list.length; i++) if (list[i].type === 'EXTERNAL' && list[i].state === 'MOUNTED') { st = list[i]; break; }
        if (!usbLogged) {
          usbLogged = true;
          pcLog('armazenamentos: ' + list.map(function (x) { return x.label + '/' + x.type + '/' + x.state; }).join(', '));
        }
        tizen.systeminfo.getPropertyValue('STORAGE', function (s) {
          var total = 0, free = 0, units = s.units || [];
          if (!unitsLogged) {
            unitsLogged = true;
            pcLog('unidades: ' + units.map(function (u) { return u.type + ' ' + Math.round(u.capacity / 1048576) + 'MB/' + Math.round(u.availableCapacity / 1048576) + 'MB livres'; }).join(', '));
          }
          // a pen é qualquer unidade que não seja a memória interna
          for (var j = 0; j < units.length; j++) if (units[j].type !== 'INTERNAL') { total += units[j].capacity; free += units[j].availableCapacity; }
          usb = st ? { label: st.label, total: total, free: free } : null;
          showUsb();
          if (cb) cb();
        }, function () { usb = st ? { label: st.label, total: 0, free: 0 } : null; showUsb(); if (cb) cb(); });
      }, function (e) { pcLog('listStorages: ' + (e && e.message)); usb = null; showUsb(); if (cb) cb(); });
    } catch (e) { pcLog('readUsb: ' + e.message); if (cb) cb(); }
  }

  // barra do canto inferior direito: espaço usado / total da pen
  function showUsb() {
    var box = $('usbBox'), fill = $('usbFill');
    if (!usb) {
      box.className = 'usb none';
      $('usbLabel').textContent = 'Sem pen USB';
      $('usbNums').textContent = 'liga uma pen à TV';
      fill.style.width = '0%';
      request('GET', '/api/tvinfo?usb=0', function () { });
      return;
    }
    box.className = 'usb';
    $('usbLabel').textContent = 'Pen USB';
    if (!usb.total) { $('usbNums').textContent = 'ligada'; fill.style.width = '0%'; return; }
    var used = usb.total - usb.free, frac = used / usb.total;
    $('usbNums').textContent = fmtSize(used) + ' de ' + fmtSize(usb.total) + ' · ' + fmtSize(usb.free) + ' livres';
    fill.style.width = Math.max(1, Math.round(frac * 100)) + '%';
    fill.className = 'usb-fill' + (frac > 0.9 ? ' full' : '');
    request('GET', '/api/tvinfo?usbTotal=' + Math.round(usb.total) + '&usbFree=' + Math.round(usb.free), function () { });
  }

  // pasta "mysamsung" na pen (criada se não existir)
  function withFolder(cb, fail) {
    if (!usb) { fail('sem pen USB'); return; }
    tizen.filesystem.resolve(usb.label, function (root) {
      var dir = null;
      try { dir = root.resolve(FOLDER); } catch (e) { try { dir = root.createDirectory(FOLDER); } catch (e2) { fail('criar pasta: ' + e2.message); return; } }
      cb(dir);
    }, function (e) { fail('abrir pen: ' + (e && e.message)); }, 'rw');
  }

  function deleteLocal(id) {
    var f = files[id];
    delete files[id];
    store.set('files', files);
    if (positions[id]) { delete positions[id]; store.set('positions', positions); }
    if (!f || !f.path) return;
    withFolder(function (dir) {
      try { dir.deleteFile(f.path, function () { readUsb(); }, function (e) { pcLog('apagar ficheiro: ' + (e && e.message)); }); }
      catch (e) { pcLog('apagar ficheiro: ' + e.message); }
      try { dir.deleteFile(dir.fullPath + '/' + id + '.jpg', function () { }, function () { }); }
      catch (e) { pcLog('apagar ficheiro: ' + e.message); }
    }, function () { });
  }

  // ---------- receber vídeos (download para a pen, um de cada vez) ----------
  var downloading = null; // { id, dlId, received, total }
  var lastReport = 0, retryAfter = {};

  function pumpDownloads() {
    if (downloading || !online || !usb) return;
    for (var i = 0; i < links.length; i++) {
      var l = links[i];
      if (l.status !== 'ready') continue;               // ainda a preparar no PC, ou já entregue
      if (files[l.id] && files[l.id].done) { report(l.id, { done: 1, size: files[l.id].size }); continue; }
      if (retryAfter[l.id] && Date.now() < retryAfter[l.id]) continue;
      if (usb.total && l.sizeBytes > usb.free) { report(l.id, { error: 'sem espaço na pen (' + fmtSize(usb.free) + ' livres)' }); retryAfter[l.id] = Date.now() + 60000; continue; }
      startDownload(l);
      return;
    }
  }

  function startDownload(l) {
    withFolder(function (dir) {
      // apaga restos de uma tentativa anterior
      try { dir.deleteFile(dir.fullPath + '/' + l.id + '.mp4', function () { }, function () { }); } catch (e) { }
      try {
        // destino = caminho real da pasta na pen (com o caminho "virtual", o gestor de downloads media o espaço da memória interna)
        var dest = (dir.fullPath && dir.fullPath.charAt(0) === '/') ? dir.fullPath : usb.label + '/' + FOLDER;
        pcLog('download ' + l.id + ' → ' + dest + ' (pasta: ' + dir.fullPath + ', uri: ' + (dir.toURI ? dir.toURI() : '?') + ')');
        var req = new tizen.DownloadRequest(server + '/files/' + l.id + '.mp4', dest, l.id + '.mp4');
        downloading = { id: l.id, received: 0, total: l.sizeBytes || 0 };
        files[l.id] = { done: false };
        store.set('files', files);
        downloading.dlId = tizen.download.start(req, {
          onprogress: function (did, received, total) {
            if (!downloading) return;
            downloading.received = received;
            // o "total" do gestor de downloads às vezes vem errado (= o que já recebeu): usa o tamanho exato que o PC indica
            if (!l.sizeIsEstimate && l.sizeBytes > 0) downloading.total = l.sizeBytes;
            else if (total > received) downloading.total = total;
            paintProgress(l.id);
            if (Date.now() - lastReport > 1500) { lastReport = Date.now(); report(l.id, { p: dlFraction() }); }
          },
          oncompleted: function (did, fullPath) {
            var size = downloading ? (downloading.total || downloading.received) : 0;
            downloading = null;
            var uri = /^\//.test(fullPath) ? 'file://' + fullPath : null;
            files[l.id] = { done: true, path: fullPath, uri: uri, size: size };
            store.set('files', files);
            if (!uri) resolveUri(l.id, fullPath);
            report(l.id, { done: 1, size: size });
            readUsb();
            render();
            toast('Na pen: ' + l.title);
            pumpDownloads();
          },
          onfailed: function (did, err) {
            var msg = (err && (err.message || err.name)) || 'erro';
            pcLog('download ' + l.id + ' falhou: ' + msg);
            downloading = null;
            delete files[l.id]; store.set('files', files);
            retryAfter[l.id] = Date.now() + 30000;
            report(l.id, { error: msg });
            render();
          },
          oncanceled: function () { downloading = null; }
        });
        render();
      } catch (e) {
        pcLog('download ' + l.id + ': ' + e.message);
        downloading = null;
        retryAfter[l.id] = Date.now() + 30000;
        report(l.id, { error: e.message });
      }
    }, function (msg) { pcLog('pasta: ' + msg); report(l.id, { error: msg }); retryAfter[l.id] = Date.now() + 30000; });
  }

  // ---------- imagens dos tiles (guardadas na pen ao lado do vídeo) ----------
  function thumbSrc(l) {
    var f = files[l.id];
    if (f && f.thumbUri) return f.thumbUri;
    if (l.thumbnail && server && online) return server + '/thumbs/' + l.id + '.jpg';
    return null;
  }

  var thumbBusy = false;
  function pumpThumbs() {
    if (thumbBusy || !online || !usb) return;
    for (var i = 0; i < links.length; i++) {
      var l = links[i], f = files[l.id];
      if (!f || !f.done || !l.thumbnail) continue;
      if (f.thumbUri && f.thumbAt === l.thumbAtSec) continue; // já tem a imagem certa
      saveThumb(l);
      return;
    }
  }

  function saveThumb(l) {
    thumbBusy = true;
    withFolder(function (dir) {
      try { dir.deleteFile(dir.fullPath + '/' + l.id + '.jpg', function () { }, function () { }); } catch (e) { }
      try {
        var req = new tizen.DownloadRequest(server + '/thumbs/' + l.id + '.jpg', dir.fullPath, l.id + '.jpg');
        tizen.download.start(req, {
          oncompleted: function (did, fullPath) {
            thumbBusy = false;
            if (files[l.id]) {
              files[l.id].thumbUri = 'file://' + fullPath + '?v=' + Date.now();
              files[l.id].thumbAt = l.thumbAtSec;
              store.set('files', files);
              render();
            }
            pumpThumbs();
          },
          onfailed: function (did, err) { thumbBusy = false; pcLog('imagem ' + l.id + ': ' + ((err && err.message) || 'falhou')); },
          oncanceled: function () { thumbBusy = false; }
        });
      } catch (e) { thumbBusy = false; pcLog('imagem ' + l.id + ': ' + e.message); }
    }, function () { thumbBusy = false; });
  }

  // fração recebida (nunca 100% antes de o ficheiro estar completo)
  function dlFraction() {
    if (!downloading || !downloading.total) return 0;
    return Math.min(0.99, downloading.received / downloading.total);
  }

  function resolveUri(id, path) {
    try { tizen.filesystem.resolve(path, function (f) { if (files[id]) { files[id].uri = f.toURI(); store.set('files', files); } }, function () { }, 'r'); } catch (e) { }
  }

  function cancelDownload() {
    if (!downloading) return;
    try { tizen.download.cancel(downloading.dlId); } catch (e) { }
    var id = downloading.id;
    downloading = null;
    deleteLocal(id);
  }

  function report(id, o) {
    var q = '/api/progress?id=' + id;
    for (var k in o) if (o.hasOwnProperty(k)) q += '&' + k + '=' + encodeURIComponent(o[k]);
    request('GET', q, function () { });
  }

  // ---------- estado de cada tile ----------
  // { text, progress (0–1 ou null), playable, cls }
  function tileState(l) {
    var f = files[l.id];
    if (f && f.done) {
      // na pen: tamanho em texto (sem barra); e onde ficou, se já foi começado
      var at = positions[l.id], size = fmtSize(f.size || l.sizeBytes);
      return { text: 'Na pen USB' + (size ? ' · ' + size : '') + (at ? ' · continuar em ' + fmt(at) : ''), progress: null, playable: true, cls: 'ok' };
    }
    if (downloading && downloading.id === l.id) {
      var p = dlFraction();
      return { text: 'A receber na pen · ' + Math.round(p * 100) + '%', progress: p, playable: false, cls: '' };
    }
    if (l.status === 'preparing') return { text: (l.convert ? 'A converter no PC' : 'A preparar no PC') + ' · ' + Math.round((l.progress || 0) * 100) + '%', progress: l.progress || 0, playable: false, cls: '' };
    if (l.status === 'failed') return { text: l.error || 'Falhou', progress: null, playable: false, cls: 'err' };
    if (l.status === 'ontv') return { text: 'Não está nesta pen', progress: null, playable: false, cls: 'err' };
    if (l.status === 'ready') {
      if (!online) return { text: 'PC desligado — envio em pausa', progress: 0, playable: false, cls: '' };
      if (!usb) return { text: 'Liga uma pen USB à TV', progress: 0, playable: false, cls: 'err' };
      return { text: l.error || 'Na fila para a pen', progress: 0, playable: false, cls: l.error ? 'err' : '' };
    }
    return { text: '', progress: null, playable: false, cls: '' };
  }

  // ---------- grelha ----------
  function esc(s) { return String(s || '').replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  var TRASH_SVG = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M4 6h16"/><path d="M9 6V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V6"/>' +
    '<path d="M6 6l1 13.2A2 2 0 0 0 9 21h6a2 2 0 0 0 2-1.8L18 6"/><path d="M10 10.5v6"/><path d="M14 10.5v6"/></svg>';

  function sizeOf(l) {
    var f = files[l.id];
    var b = (f && f.size) || l.sizeBytes;
    return b ? (l.sizeIsEstimate && !(f && f.done) ? '≈ ' : '') + fmtSize(b) : 'Vídeo';
  }

  function render() {
    var keepId = links[focus.index] && links[focus.index].id;
    var html = '';
    for (var i = 0; i < links.length; i++) {
      var l = links[i], st = tileState(l);
      html += '<div class="tile' + (st.playable ? '' : ' pending') + '" id="t' + i + '">' +
                '<div class="thumb">' + (l.thumbnail ? '<img class="thumb-img" id="i' + i + '" alt="">' : '<div class="ph">▶</div>') +
                  '<div class="badge">' + sizeOf(l) + '</div><div class="play">▶</div></div>' +
                '<div class="info"><div class="title">' + esc(l.title) + '</div>' +
                  '<div class="source">' + esc(l.source) + '</div>' +
                  '<div class="state ' + st.cls + '" id="s' + i + '">' + esc(st.text) + '</div>' +
                  (st.progress !== null ? '<div class="pbar"><div class="pfill" id="p' + i + '"></div></div>' : '') +
                  '<div class="actions"><span class="hint">' + (st.playable ? 'OK ▶ ver' : '') + '</span>' +
                  '<span class="del" id="d' + i + '" title="Apagar">' + TRASH_SVG + '</span></div>' +
                '</div></div>';
    }
    $('grid').innerHTML = html;
    // largura das barras definida em código (o "style" dentro do HTML não era aplicado nesta TV → barra cheia)
    for (var k = 0; k < links.length; k++) {
      var pb = $('p' + k);
      if (pb) pb.style.width = Math.round((tileState(links[k]).progress || 0) * 100) + '%';
      // imagem do tile também em código (styles escritos no HTML não eram aplicados nesta TV)
      var im = $('i' + k);
      // imagem do tile: a cópia na pen (funciona sem o PC); senão, a do PC por http. (Esta TV bloqueia imagens "data:".)
      var src = thumbSrc(links[k]);
      if (im && src) im.src = src;
      else if (im) im.style.display = 'none';
    }
    $('empty').className = links.length ? 'empty hidden' : 'empty';
    $('hints').className = links.length ? '' : 'hidden';
    var idx = 0;
    for (var j = 0; j < links.length; j++) if (links[j].id === keepId) idx = j;
    focus.index = Math.min(idx, Math.max(0, links.length - 1));
    if (!links.length) focus.part = 'tile';
    paintFocus();
  }

  // atualiza só a barra/texto do tile (o download avança muitas vezes por segundo)
  function paintProgress(id) {
    for (var i = 0; i < links.length; i++) if (links[i].id === id) {
      var st = tileState(links[i]), p = $('p' + i), s = $('s' + i);
      if (!p) { render(); return; }
      p.style.width = Math.round((st.progress || 0) * 100) + '%';
      if (s) s.textContent = st.text;
    }
  }

  function paintFocus() {
    var els = document.querySelectorAll('.tile, .del');
    for (var i = 0; i < els.length; i++) els[i].classList.remove('focus');
    if (!links.length) return;
    var el = $((focus.part === 'del' ? 'd' : 't') + focus.index);
    if (el) el.classList.add('focus');
    if (focus.part === 'del' && $('t' + focus.index)) $('t' + focus.index).classList.add('focus');
    var row = Math.floor(focus.index / COLS), rowH = 452, visibleRows = 2;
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
    $('confirmTitle').textContent = l.title + (files[l.id] && files[l.id].done ? ' — sai também da pen USB' : '');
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
    var idx = -1;
    for (var i = 0; i < links.length; i++) if (links[i].id === confirmId) idx = i;
    if (idx < 0) return;
    var l = links[idx];
    links.splice(idx, 1);
    store.set('links', links);
    if (downloading && downloading.id === l.id) cancelDownload(); else deleteLocal(l.id);
    focus.part = 'tile';
    render();
    request('POST', '/api/links/' + l.id + '/delete', function (ok) {
      if (!ok) { pendingDeletes.push(l.id); store.set('pendingDeletes', pendingDeletes); }
    });
    toast('Apagado: ' + l.title);
  }

  // Play pedido no PC: abre esse vídeo, uma só vez por pedido e só se for recente.
  var lastPlaySeq = store.get('lastPlaySeq', 0);
  function handlePlayRequest(p) {
    if (!p || p.seq === lastPlaySeq) return;
    lastPlaySeq = p.seq;
    store.set('lastPlaySeq', lastPlaySeq);
    if (p.ageSec > 60) return;
    for (var i = 0; i < links.length; i++) if (links[i].id === p.id) { focus.index = i; focus.part = 'tile'; }
    var l = find(p.id);
    if (!l) return;
    if (mode === 'confirm') closeConfirm(false);
    if (mode === 'resume') closeResume(false);
    if (mode === 'player') closePlayer();
    render();
    openLink(l);
  }

  // ---------- leitor (vídeo da pen USB) ----------
  var player = null;
  var fadeTimer = null;

  // Vídeo já começado: pergunta "Continuar em mm:ss" / "Ver do início" (padrão das apps de TV).
  var resumeLink = null, resumeChoice = 0;
  function askResume(l) {
    resumeLink = l;
    resumeChoice = 0;
    mode = 'resume';
    $('resumeTitle').textContent = l.title;
    $('resumeAt').textContent = fmt(positions[l.id]);
    $('resumeDlg').className = 'modal resume';
    paintResume();
  }
  function paintResume() {
    $('resumeYes').className = 'btn' + (resumeChoice === 0 ? ' focus' : '');
    $('resumeNo').className = 'btn' + (resumeChoice === 1 ? ' focus' : '');
  }
  function closeResume(play) {
    $('resumeDlg').className = 'modal resume hidden';
    mode = 'grid';
    var l = resumeLink;
    resumeLink = null;
    if (play && l) openLink(l, resumeChoice === 0 ? positions[l.id] : 0);
  }

  /// <param name="startAt">segundos; omitido = pergunta se já tinha começado</param>
  function openLink(l, startAt) {
    var f = files[l.id];
    if (!f || !f.done || !f.uri) { toast(tileState(l).text || 'Este vídeo ainda não está na pen.'); return; }
    if (startAt === undefined) {
      if (positions[l.id]) { askResume(l); return; }
      startAt = 0;
    }

    mode = 'player';
    player = { id: l.id, time: 0, dur: l.durationSec || 0, playing: false, title: l.title };
    $('player').className = 'player';
    $('playerMsg').className = 'player-msg hidden';
    $('spinner').className = 'spinner';
    $('ctlTitle').textContent = l.title;
    updateControls();
    showControls();

    var v = document.createElement('video');
    v.src = f.uri;
    v.autoplay = true;
    // continuar onde ficou (escolhido no diálogo)
    if (startAt > 0) {
      v.addEventListener('loadedmetadata', function () { try { v.currentTime = startAt; } catch (e) { } });
    }
    var lastSave = 0;
    v.addEventListener('timeupdate', function () {
      if (!player) return;
      player.time = v.currentTime;
      if (isFinite(v.duration) && v.duration > 0) player.dur = v.duration;
      updateControls();
      if (Date.now() - lastSave > 5000) { lastSave = Date.now(); savePosition(); } // também se a TV for desligada a meio
    });
    v.addEventListener('playing', function () { if (player) { player.playing = true; $('spinner').className = 'spinner hidden'; updateControls(); } });
    v.addEventListener('pause', function () { if (player) { player.playing = false; updateControls(); showControls(); } });
    v.addEventListener('waiting', function () { $('spinner').className = 'spinner'; });
    v.addEventListener('ended', function () { if (player) player.ended = true; closePlayer(); });
    v.addEventListener('error', function () {
      pcLog('leitor: erro ao abrir ' + f.uri);
      playerError('A TV não conseguiu abrir o vídeo da pen.<br>Confirma que a pen USB está ligada · <b>Voltar</b> sai');
    });
    $('stage').innerHTML = '';
    $('stage').appendChild(v);
    player.el = v;
  }

  function playerError(msg) {
    if (!player) return;
    player.error = true;
    $('spinner').className = 'spinner hidden';
    $('playerMsg').innerHTML = msg;
    $('playerMsg').className = 'player-msg';
    showControls();
  }

  function togglePlay() {
    if (!player) return;
    if (player.el.paused) player.el.play(); else player.el.pause();
    showControls();
  }

  function seek(delta) {
    if (!player || !player.dur) return;
    var t = Math.max(0, Math.min(player.dur - 1, player.time + delta));
    player.time = t;
    player.el.currentTime = t;
    updateControls();
    showControls();
  }

  // Posição de cada vídeo (id → segundos). Perto do fim (ou no fim) volta ao início na próxima vez.
  var positions = store.get('positions', {});
  function savePosition() {
    if (!player) return;
    var t = player.time || 0;
    if (player.ended || (player.dur && t > player.dur - 30) || t < 10) delete positions[player.id];
    else positions[player.id] = Math.floor(t);
    store.set('positions', positions);
  }

  function closePlayer() {
    if (!player) return;
    savePosition();
    try { player.el.pause(); player.el.removeAttribute('src'); player.el.load(); } catch (e) { }
    clearTimeout(fadeTimer);
    $('stage').innerHTML = '';
    $('player').className = 'player hidden';
    player = null;
    mode = 'grid';
    render();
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

  // Controlos (padrão das TVs): aparecem com qualquer tecla; desaparecem após 4 s sem teclas enquanto o vídeo
  // está a tocar; ficam visíveis em pausa, a carregar, ou com erro.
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
      if (player.playing && !player.error) hideControls(); else scheduleHide();
    }, HIDE_MS);
  }
  function hideControls() {
    controlsVisible = false;
    $('controls').className = 'controls faded';
    $('player').style.cursor = 'none';
  }

  // ---------- teclas ----------
  document.addEventListener('keydown', function (e) {
    var k = e.keyCode;
    if (mode === 'player') {
      if (k === KEY.BACK || k === KEY.STOP) closePlayer();
      else if (player && player.error) { /* só Voltar */ }
      else if (!controlsVisible && (k === KEY.ENTER || k === KEY.UP || k === KEY.DOWN)) showControls();
      else if (k === KEY.ENTER || k === KEY.PLAYPAUSE) togglePlay();
      else if (k === KEY.PLAY) { player.el.play(); showControls(); }
      else if (k === KEY.PAUSE) { player.el.pause(); showControls(); }
      else if (k === KEY.LEFT) seek(-10);
      else if (k === KEY.RIGHT) seek(10);
      else if (k === KEY.RW) seek(-30);
      else if (k === KEY.FF) seek(30);
      else if (k === KEY.RED) { player.el.currentTime = 0; player.time = 0; updateControls(); showControls(); toast('Do início'); }
      else showControls();
      e.preventDefault();
      return;
    }
    if (mode === 'resume') {
      if (k === KEY.LEFT || k === KEY.RIGHT) { resumeChoice = 1 - resumeChoice; paintResume(); }
      else if (k === KEY.ENTER) closeResume(true);
      else if (k === KEY.BACK) closeResume(false);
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
  window.addEventListener('appcontrol', function () { readLaunchData(); });

  // downloads interrompidos (a app fechou a meio): recomeçam do zero
  for (var id in files) if (files.hasOwnProperty(id) && !files[id].done) delete files[id];
  store.set('files', files);

  readLaunchData();
  render();
  setOnline(false);
  readUsb(function () { poll(); });
  setInterval(function () { readUsb(); }, 30000);
})();
