/* mysamsung (TV) — vídeos enviados pelo "mysamsung Manager" do PC, guardados na pen USB da TV.
 * Fluxo: o PC prepara um MP4 que a TV lê → a TV descarrega-o para a pen (com progresso no tile e no PC)
 * → depois vê-se sem o PC. A lista vem do PC (GET /api/links) e fica guardada na TV.
 * Escrito em JS simples (sem dependências) para o motor web do Tizen 4 (TV de 2018). */
(function () {
  'use strict';

  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 10009, RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406,
              PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, FF: 417, RW: 412 };
  var COLS = 6;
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

  // os vídeos enviados pelo PC e os filmes da pasta Movies do disco
  function exists(id) { var all = allItems(); for (var i = 0; i < all.length; i++) if (all[i].id === id) return true; return false; }
  function find(id) { for (var i = 0; i < links.length; i++) if (links[i].id === id) return links[i]; return null; }

  // A lista mudou no PC: redesenha; o que o PC apagou sai também da pen.
  function onListChanged() {
    for (var id in files) if (files.hasOwnProperty(id) && !exists(id)) deleteLocal(id);
    if (downloading && !exists(downloading.id)) cancelDownload();
    if (mode === 'player' && Player.isOpen() && !exists(Player.currentId())) { Player.close(); toast('Este vídeo foi apagado no PC.'); }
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
    $('statusText').textContent = !server ? 'Sem endereço do PC' : ok ? 'Ligado ao PC' : 'PC desligado — vídeos no USB disponíveis';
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
      $('usbLabel').textContent = 'Sem armazenamento USB';
      $('usbNums').textContent = 'liga uma pen ou um disco à TV';
      fill.style.width = '0%';
      request('GET', '/api/tvinfo?usb=0', function () { });
      return;
    }
    box.className = 'usb';
    $('usbLabel').textContent = 'Armazenamento USB';
    if (!usb.total) { $('usbNums').textContent = 'ligada'; fill.style.width = '0%'; return; }
    var used = usb.total - usb.free, frac = used / usb.total;
    $('usbNums').textContent = fmtSize(used) + ' de ' + fmtSize(usb.total) + ' · ' + fmtSize(usb.free) + ' livres';
    fill.style.width = Math.max(1, Math.round(frac * 100)) + '%';
    fill.className = 'usb-fill' + (frac > 0.9 ? ' full' : '');
    request('GET', '/api/tvinfo?usbTotal=' + Math.round(usb.total) + '&usbFree=' + Math.round(usb.free), function () { });
  }

  // pasta "mysamsung" na pen (criada se não existir)
  function withFolder(cb, fail) {
    if (!usb) { fail('sem armazenamento USB'); return; }
    tizen.filesystem.resolve(usb.label, function (root) {
      var dir = null;
      try { dir = root.resolve(FOLDER); } catch (e) { try { dir = root.createDirectory(FOLDER); } catch (e2) { fail('criar pasta: ' + e2.message); return; } }
      cb(dir);
    }, function (e) { fail('abrir USB: ' + (e && e.message)); }, 'rw');
  }

  // ---------- filmes num disco/pen ligado à TV: pasta "Movies" ----------
  // Em todos os discos e pens ligados, procura a pasta Movies (em qualquer combinação de maiúsculas, na raiz)
  // e lista os vídeos lá dentro (subpastas incluídas), com os .srt que estiverem ao lado de cada um.
  // Estes ficheiros só se leem: a app nunca os apaga nem os muda.
  var DISK_FOLDER = /^movies$/i;
  var VIDEO_RX = /\.(mkv|mp4|m4v|mov|avi|ts|m2ts|mts|webm|wmv|mpg|mpeg|divx|xvid|3gp)$/i;
  var disk = store.get('disk', []);   // [{ id, title, path, uri, sizeBytes, subs, file }]
  var diskScanning = false, diskAgain = false;
  function hashId(s) {
    var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return 'disk' + (h >>> 0).toString(36);
  }
  function scanDisks() {
    if (!window.tizen || !tizen.filesystem) return;
    if (diskScanning) { diskAgain = true; return; }
    diskScanning = true;
    var found = [], pending = 0, roots = [];
    function done() {
      diskScanning = false;
      found.sort(function (a, b) { return a.title.toLowerCase() < b.title.toLowerCase() ? -1 : 1; });
      var before = JSON.stringify(disk.map(function (x) { return x.path + x.sizeBytes + x.subs.length; }));
      var after = JSON.stringify(found.map(function (x) { return x.path + x.sizeBytes + x.subs.length; }));
      if (before !== after) {
        pcLog('pasta Movies: ' + found.length + ' vídeos' + (roots.length ? ' (' + roots.join(', ') + ')' : ' — não encontrada'));
        disk = found;
        store.set('disk', disk);
        if (mode !== 'player') render();
      }
      if (diskAgain) { diskAgain = false; scanDisks(); }
    }
    function step(fn) { pending++; try { fn(); } catch (e) { pcLog('Movies: ' + e.message); finish(); } }
    function finish() { if (--pending === 0) done(); }
    // uma pasta: vídeos + .srt; desce até 3 níveis
    function walk(dir, rel, depth) {
      step(function () {
        dir.listFiles(function (list) {
          var srts = [], vids = [];
          list.forEach(function (f) {
            if (f.isDirectory) { if (depth < 3 && f.name.charAt(0) !== '.') walk(f, rel + '/' + f.name, depth + 1); return; }
            if (/\.srt$/i.test(f.name)) srts.push(f);
            else if (VIDEO_RX.test(f.name) && f.fileSize > 0) vids.push(f);
          });
          vids.forEach(function (v) {
            var m = movieFrom(v, rel, srts, vids.length);
            found.push(m);
            // .srt sem a língua no nome: descobre-se pelo texto
            m.subs.forEach(function (x) { if (x.detect) step(function () { detectSrt(x, finish); }); });
          });
          finish();
        }, function (e) { pcLog('Movies ' + rel + ': ' + (e && e.message)); finish(); });
      });
    }
    step(function () {
      tizen.filesystem.listStorages(function (list) {
        list.forEach(function (st) {
          if (st.type !== 'EXTERNAL' || st.state !== 'MOUNTED') return;
          step(function () {
            tizen.filesystem.resolve(st.label, function (root) {
              root.listFiles(function (top) {
                top.forEach(function (f) { if (f.isDirectory && DISK_FOLDER.test(f.name)) { roots.push(st.label + '/' + f.name); walk(f, f.name, 0); } });
                finish();
              }, function () { finish(); });
            }, function () { finish(); }, 'r');
          });
        });
        finish();
      }, function () { finish(); });
    });
  }
  // língua de umas legendas pelas palavras mais comuns (como o Languages.Detect do TV Player, em pequeno)
  var STOP = {
    pt: ' não que de um uma para com está você eu ele isso mas por como os as se não muito bem obrigado sim ',
    en: ' the you and to is it that of what in me this have be not are your for with know just ',
    es: ' que de no la el es y en lo un por qué me una te los se con para está pero ',
    fr: ' je de est pas le vous la tu que un et les il ce ne en une qui moi ',
    pl: ' nie to się że jest na co w tak jak mnie ale ja ty mi czy jestem ',
    de: ' ich die und du nicht das ist der sie es zu ein was wir mir ',
    it: ' non che di è il la un per mi ti ma sono una lo cosa questo '
  };
  function detectLang(text) {
    var words = String(text || '').toLowerCase().replace(/<[^>]*>|\{[^}]*\}|\d+:\d+:\d+[,.]\d+/g, ' ').split(/[^a-zà-ÿąćęłńóśźż]+/).slice(0, 6000);
    var best = null, bestN = 0;
    for (var l in STOP) {
      var n = 0; for (var i = 0; i < words.length; i++) if (words[i] && STOP[l].indexOf(' ' + words[i] + ' ') >= 0) n++;
      if (n > bestN) { bestN = n; best = l; }
    }
    return bestN >= 20 ? best : null;
  }
  function readSrt(path, cb) {
    tizen.filesystem.resolve(path, function (f) {
      f.readAsText(function (t) {
        // .srt antigos em Windows-1252: em UTF-8 aparecem "�" — lê outra vez em Latin-1
        if (t.indexOf('\uFFFD') < 0) { cb(t); return; }
        f.readAsText(function (t2) { cb(t2); }, function () { cb(t); }, 'ISO-8859-1');
      }, function () { cb(null); }, 'UTF-8');
    }, function () { cb(null); }, 'r');
  }
  function detectSrt(x, done) {
    readSrt(x.path, function (t) {
      var l = detectLang(t);
      if (l) { x.lang = l; x.name = langName(l); }
      done();
    });
  }

  // um vídeo da pasta Movies → um "link" como os do PC (o leitor e a grelha tratam-nos igual)
  function movieFrom(v, rel, srts, vidsInFolder) {
    var name = v.name.replace(/\.[^.]+$/, ''), low = name.toLowerCase();
    var subs = [], n = 0;
    srts.forEach(function (s) {
      var sn = s.name.replace(/\.srt$/i, ''), sl = sn.toLowerCase();
      // "Filme.srt", "Filme.pt.srt", "Filme.Portuguese.forced.srt"; numa pasta com um só vídeo, qualquer .srt
      var mine = sl === low || sl.indexOf(low + '.') === 0 || vidsInFolder === 1;
      if (!mine) return;
      var tag = sl === low ? '' : sl.slice(sl.lastIndexOf('.') + 1);
      if (sl.indexOf(low + '.') === 0) tag = sl.slice(low.length + 1);
      var forced = /forced|for[cç]adas?/.test(tag);
      var lang = langFromTag(tag.replace(/[._-]?(forced|sdh|hi|cc)\b/g, ''));
      subs.push({ n: n, lang: lang, name: langName(lang) || ('Legendas ' + (n + 1)), detail: s.name + (forced ? ' · forçadas' : ''),
                  group: 'file', forced: forced, path: s.fullPath, detect: !lang });
      n++;
    });
    var ext = (v.name.match(/\.([^.]+)$/) || ['', ''])[1].toUpperCase();
    var uri = 'file://' + v.fullPath;
    return {
      id: hashId(v.fullPath), disk: true, title: name.replace(/[._]/g, ' '), path: v.fullPath, uri: uri, sizeBytes: v.fileSize,
      source: 'Disco USB · ' + rel + ' · ' + ext, subs: subs, audio: [],
      file: { done: true, path: v.fullPath, uri: uri, size: v.fileSize, subs: subs.map(function (x) { return { n: x.n, path: x.path }; }) }
    };
  }
  var LANGS = { pt: 'Português', en: 'Inglês', es: 'Espanhol', fr: 'Francês', de: 'Alemão', it: 'Italiano', pl: 'Polaco', nl: 'Holandês',
                ru: 'Russo', ja: 'Japonês', ko: 'Coreano', zh: 'Chinês', ar: 'Árabe', tr: 'Turco', sv: 'Sueco', da: 'Dinamarquês',
                no: 'Norueguês', fi: 'Finlandês', cs: 'Checo', hu: 'Húngaro', ro: 'Romeno', el: 'Grego', he: 'Hebraico', uk: 'Ucraniano' };
  var LANG_TAGS = { por: 'pt', pob: 'pt', ptbr: 'pt', 'pt-br': 'pt', 'pt-pt': 'pt', portuguese: 'pt', portugues: 'pt', 'português': 'pt', brazilian: 'pt',
                    eng: 'en', english: 'en', ingles: 'en', 'inglês': 'en', spa: 'es', spanish: 'es', espanol: 'es', fre: 'fr', fra: 'fr', french: 'fr',
                    ger: 'de', deu: 'de', german: 'de', ita: 'it', italian: 'it', pol: 'pl', polish: 'pl', dut: 'nl', nld: 'nl', dutch: 'nl',
                    rus: 'ru', russian: 'ru', jpn: 'ja', japanese: 'ja', kor: 'ko', chi: 'zh', zho: 'zh', ara: 'ar', tur: 'tr', swe: 'sv',
                    dan: 'da', nor: 'no', fin: 'fi', cze: 'cs', ces: 'cs', hun: 'hu', rum: 'ro', ron: 'ro', gre: 'el', ell: 'el', heb: 'he', ukr: 'uk' };
  function langFromTag(t) {
    t = String(t || '').toLowerCase().replace(/^[._\s-]+|[._\s-]+$/g, '');
    if (!t) return null;
    if (LANGS[t]) return t;
    if (LANG_TAGS[t]) return LANG_TAGS[t];
    var parts = t.split(/[._\s-]+/);
    for (var i = 0; i < parts.length; i++) { if (LANGS[parts[i]]) return parts[i]; if (LANG_TAGS[parts[i]]) return LANG_TAGS[parts[i]]; }
    return null;
  }
  function langName(l) { return l ? LANGS[l] || l.toUpperCase() : ''; }
  window.MysamsungLangs = { name: langName, fromTag: langFromTag };

  // a grelha mostra os vídeos do PC e, a seguir, os da pasta Movies
  var shown = [];
  function allItems() { return links.concat(disk); }
  function fileOf(l) { return l.disk ? l.file : files[l.id]; }

  function deleteLocal(id) {
    var f = files[id];
    delete files[id];
    store.set('files', files);
    if (positions[id]) { delete positions[id]; store.set('positions', positions); }
    withFolder(function (dir) {
      // partes de um vídeo grande (também as de uma receção interrompida)
      for (var k = 0; k < 16; k++) try { dir.deleteFile(dir.fullPath + '/' + id + '.p' + pad2(k) + '.mkv', function () { readUsb(); }, function () { }); } catch (e) { }
    }, function () { });
    if (!f || !f.path) return;
    withFolder(function (dir) {
      try { dir.deleteFile(f.path, function () { readUsb(); }, function (e) { pcLog('apagar ficheiro: ' + (e && e.message)); }); }
      catch (e) { pcLog('apagar ficheiro: ' + e.message); }
      try { dir.deleteFile(dir.fullPath + '/' + id + '.jpg', function () { }, function () { }); }
      catch (e) { pcLog('apagar ficheiro: ' + e.message); }
      (f.subs || []).forEach(function (s) { try { dir.deleteFile(s.path, function () { }, function () { }); } catch (e) { } });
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
      if (usb.total && l.sizeBytes > usb.free - 50 * 1048576) {
        report(l.id, { error: 'Sem espaço no USB: precisa de ' + fmtSize(l.sizeBytes) + ', há ' + fmtSize(usb.free) + ' livres' });
        retryAfter[l.id] = Date.now() + 60000;
        continue;
      }
      startDownload(l);
      return;
    }
  }

  function startDownload(l) {
    var ext = l.ext || 'mp4', name = l.id + '.' + ext;
    withFolder(function (dir) {
      // destino = caminho real da pasta na pen (com o caminho "virtual", o gestor de downloads media o espaço da memória interna)
      var dest = (dir.fullPath && dir.fullPath.charAt(0) === '/') ? dir.fullPath : usb.label + '/' + FOLDER;
      // apaga restos de uma tentativa anterior (senão o gestor de downloads grava "x(1).mp4")
      try { dir.deleteFile(dir.fullPath + '/' + name, function () { }, function () { }); } catch (e) { }
      (l.subs || []).forEach(function (s) { try { dir.deleteFile(dir.fullPath + '/' + l.id + '.s' + s.n + '.srt', function () { }, function () { }); } catch (e) { } });

      downloading = { id: l.id, received: 0, total: l.sizeBytes || 0 };
      files[l.id] = { done: false };
      store.set('files', files);
      render();
      var subs = (l.subs || []).slice(), got = [];

      // 1) legendas (pequenas): /files/{id}.s{N}.srt → pen
      function nextSub() {
        if (!downloading || downloading.id !== l.id) return;
        var s = subs.shift();
        if (!s) { startVideo(); return; }
        try {
          var req = new tizen.DownloadRequest(server + '/files/' + l.id + '.s' + s.n + '.srt', dest, l.id + '.s' + s.n + '.srt');
          downloading.dlId = tizen.download.start(req, {
            oncompleted: function (did, fullPath) { got.push({ n: s.n, path: fullPath }); nextSub(); },
            onfailed: function (did, err) { pcLog('legendas ' + l.id + '.s' + s.n + ': ' + ((err && err.message) || 'falhou')); nextSub(); },
            oncanceled: function () { }
          });
        } catch (e) { pcLog('legendas ' + l.id + ': ' + e.message); nextSub(); }
      }

      // 2) o vídeo — inteiro, ou em partes de menos de 2 GB (esta TV não grava ficheiros maiores)
      var parts = (l.parts && l.parts.length > 1) ? l.parts : null, gotParts = [], partBase = 0;
      function startVideo() { nextPart(); }
      function nextPart() {
        if (!downloading || downloading.id !== l.id) return;
        var k = gotParts.length;
        if (parts && k >= parts.length) { finished(gotParts[0].path, partBase); return; }
        var pname = parts ? l.id + '.p' + pad2(parts[k].n) + '.mkv' : name;
        if (parts) { try { dir.deleteFile(dir.fullPath + '/' + pname, function () { }, function () { }); } catch (e) { } }
        try {
          if (!parts || k === 0)
            pcLog('download ' + l.id + ' → ' + dest + '/' + pname + ' (' + fmtSize(l.sizeBytes) + ', legendas: ' + got.length + (parts ? ', ' + parts.length + ' partes' : '') + ')');
          var t0 = Date.now();
          var req = new tizen.DownloadRequest(server + '/files/' + pname, dest, pname);
          downloading.dlId = tizen.download.start(req, {
            onprogress: function (did, received, total) {
              if (!downloading) return;
              downloading.received = partBase + received;
              // o "total" do gestor de downloads às vezes vem errado (= o que já recebeu): usa o tamanho exato que o PC indica
              if (!l.sizeIsEstimate && l.sizeBytes > 0) downloading.total = l.sizeBytes;
              else if (!parts && total > received) downloading.total = total;
              paintProgress(l.id);
              if (Date.now() - lastReport > 1500) { lastReport = Date.now(); report(l.id, { p: dlFraction() }); }
            },
            oncompleted: function (did, fullPath) {
              if (!parts) { finished(fullPath, downloading ? (downloading.total || downloading.received) : 0); return; }
              var bytes = parts[k].bytes || 0;
              pcLog('download ' + l.id + ': parte ' + (k + 1) + ' de ' + parts.length + ' na pen (' + fmtSize(bytes) + ', ' +
                    (bytes / 1048576 / ((Date.now() - t0) / 1000)).toFixed(1) + ' MB/s)');
              partBase += bytes;
              gotParts.push({ path: fullPath, uri: /^\//.test(fullPath) ? 'file://' + fullPath : null, start: parts[k].start, dur: parts[k].duration });
              nextPart();
            },
            onfailed: function (did, err) {
              var msg = (err && (err.message || err.name)) || 'erro';
              downloading = null;
              delete files[l.id]; store.set('files', files);
              retryAfter[l.id] = Date.now() + 30000;
              // explica as falhas mais comuns: pen cheia, pen desligada
              readUsb(function () {
                var text = usb && usb.total && usb.free < 200 * 1048576 ? 'Sem espaço no USB (' + fmtSize(usb.free) + ' livres)'
                         : !usb ? 'O armazenamento USB foi desligado' : 'A receção falhou (' + msg + ') — vai tentar outra vez';
                report(l.id, { error: text });
                render();
              });
            },
            oncanceled: function () { downloading = null; }
          });
        } catch (e) {
          pcLog('download ' + l.id + ': ' + e.message);
          downloading = null;
          retryAfter[l.id] = Date.now() + 30000;
          report(l.id, { error: e.message });
        }
      }
      function finished(fullPath, size) {
        downloading = null;
        var uri = /^\//.test(fullPath) ? 'file://' + fullPath : null;
        files[l.id] = { done: true, path: fullPath, uri: uri, size: size, subs: got, parts: parts ? gotParts : null };
        store.set('files', files);
        if (!uri) resolveUri(l.id, fullPath);
        report(l.id, { done: 1, size: size });
        readUsb();
        render();
        toast('No USB: ' + l.title);
        pumpDownloads();
      }
      nextSub();
    }, function (msg) { pcLog('pasta: ' + msg); report(l.id, { error: msg }); retryAfter[l.id] = Date.now() + 30000; });
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  // ---------- imagens dos tiles (guardadas na pen ao lado do vídeo) ----------
  function thumbSrc(l) {
    if (l.disk) return null;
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
    downloading.abort = true;
    try { if (downloading.dlId) tizen.download.cancel(downloading.dlId); } catch (e) { }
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
    if (l.disk) {
      var at0 = positions[l.id];
      return { text: 'No disco · ' + fmtSize(l.sizeBytes) + (at0 ? ' · continuar em ' + fmt(at0) : ''), progress: null, playable: true, cls: 'ok' };
    }
    var f = files[l.id];
    if (f && f.done) {
      // na pen: tamanho em texto (sem barra); e onde ficou, se já foi começado
      var at = positions[l.id], size = fmtSize(f.size || l.sizeBytes);
      return { text: 'No USB' + (size ? ' · ' + size : '') + (at ? ' · continuar em ' + fmt(at) : ''), progress: null, playable: true, cls: 'ok' };
    }
    if (downloading && downloading.id === l.id) {
      var p = dlFraction();
      return { text: 'A receber no USB · ' + Math.round(p * 100) + '%' + (downloading.total ? ' · ' + fmtSize(downloading.received) + ' de ' + fmtSize(downloading.total) : ''), progress: p, playable: false, cls: '' };
    }
    if (l.status === 'preparing') return { text: (l.convert ? 'A converter no PC' : 'A preparar no PC') + ' · ' + Math.round((l.progress || 0) * 100) + '%', progress: l.progress || 0, playable: false, cls: '' };
    if (l.status === 'failed') return { text: l.error || 'Falhou', progress: null, playable: false, cls: 'err' };
    if (l.status === 'ontv') return { text: 'Não está neste USB', progress: null, playable: false, cls: 'err' };
    if (l.status === 'ready') {
      if (!online) return { text: 'PC desligado — envio em pausa', progress: 0, playable: false, cls: '' };
      if (!usb) return { text: 'Liga uma pen ou um disco USB à TV', progress: 0, playable: false, cls: 'err' };
      return { text: l.error || 'Na fila para o USB', progress: 0, playable: false, cls: l.error ? 'err' : '' };
    }
    return { text: '', progress: null, playable: false, cls: '' };
  }

  // ---------- grelha ----------
  function esc(s) { return String(s || '').replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  var TRASH_SVG = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M4 6h16"/><path d="M9 6V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V6"/>' +
    '<path d="M6 6l1 13.2A2 2 0 0 0 9 21h6a2 2 0 0 0 2-1.8L18 6"/><path d="M10 10.5v6"/><path d="M14 10.5v6"/></svg>';

  function sizeOf(l) {
    if (l.disk) return fmtSize(l.sizeBytes) || 'Vídeo';
    var f = files[l.id];
    var b = (f && f.size) || l.sizeBytes;
    return b ? (l.sizeIsEstimate && !(f && f.done) ? '≈ ' : '') + fmtSize(b) : 'Vídeo';
  }

  function render() {
    var keepId = shown[focus.index] && shown[focus.index].id;
    shown = allItems();
    var links = shown; // daqui para baixo: a lista mostrada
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
    for (var i = 0; i < shown.length; i++) if (shown[i].id === id) {
      var st = tileState(shown[i]), p = $('p' + i), s = $('s' + i);
      if (!p) { render(); return; }
      p.style.width = Math.round((st.progress || 0) * 100) + '%';
      if (s) s.textContent = st.text;
    }
  }

  function paintFocus() {
    var els = document.querySelectorAll('.tile, .del');
    for (var i = 0; i < els.length; i++) els[i].classList.remove('focus');
    if (!shown.length) return;
    var el = $((focus.part === 'del' ? 'd' : 't') + focus.index);
    if (el) el.classList.add('focus');
    if (focus.part === 'del' && $('t' + focus.index)) $('t' + focus.index).classList.add('focus');
    // altura de uma linha de cartões (medida) e quantas cabem no ecrã
    var t0 = $('t0'), rowH = t0 ? t0.offsetHeight + 24 : 330, visibleRows = Math.max(1, Math.floor(820 / rowH));
    var row = Math.floor(focus.index / COLS);
    var top = Math.max(0, row - (visibleRows - 1)) * rowH;
    $('grid').style.transform = 'translateY(' + (-top) + 'px)';
  }

  function moveFocus(key) {
    if (!shown.length) return;
    var i = focus.index;
    if (key === KEY.LEFT && i % COLS > 0) { i--; if (shown[i].disk) focus.part = 'tile'; }
    else if (key === KEY.RIGHT && i % COLS < COLS - 1 && i + 1 < shown.length) { i++; if (shown[i].disk) focus.part = 'tile'; }
    else if (key === KEY.DOWN) {
      if (focus.part === 'tile') { focus.part = 'del'; paintFocus(); return; }
      if (i + COLS < shown.length) { i += COLS; focus.part = 'tile'; }
      else if (Math.floor(i / COLS) < Math.floor((shown.length - 1) / COLS)) { i = shown.length - 1; focus.part = 'tile'; }
    } else if (key === KEY.UP) {
      if (focus.part === 'del') { focus.part = 'tile'; paintFocus(); return; }
      if (i - COLS >= 0) { i -= COLS; focus.part = 'del'; }
    }
    focus.index = i;
    paintFocus();
  }

  // ---------- apagar ----------
  function askDelete() {
    var l = shown[focus.index];
    if (!l) return;
    mode = 'confirm';
    confirmChoice = 1; // por segurança, começa em "Cancelar"
    confirmId = l.id;
    $('confirmTitle').textContent = l.disk
      ? l.title + ' — o ficheiro é apagado do disco USB (pasta Movies), com as legendas dele. Não dá para desfazer.'
      : l.title + (files[l.id] && files[l.id].done ? ' — sai também do USB' : '');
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
    for (var d = 0; d < disk.length; d++) if (disk[d].id === confirmId) { deleteDiskMovie(disk[d]); return; }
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

  // filme da pasta Movies: apaga o ficheiro (e as legendas .srt dele) do disco
  function deleteDiskMovie(l) {
    var path = l.path, dirPath = path.slice(0, path.lastIndexOf('/'));
    var victims = [path].concat((l.subs || []).map(function (o) { return o.path; }).filter(function (p) { return p && p.indexOf(dirPath + '/') === 0; }));
    if (Player.isOpen() && Player.currentId() === l.id) Player.close();
    try {
      tizen.filesystem.resolve(dirPath, function (dir) {
        var left = victims.length, failed = null;
        victims.forEach(function (v) {
          try {
            dir.deleteFile(v, next, function (e) { if (v === path) failed = e && e.message || 'erro'; next(); });
          } catch (e) { if (v === path) failed = e.message; next(); }
        });
        function next() {
          if (--left) return;
          if (failed) { toast('Não foi possível apagar do disco (' + failed + ').'); pcLog('apagar ' + path + ': ' + failed); return; }
          disk = disk.filter(function (x) { return x.id !== l.id; });
          store.set('disk', disk);
          if (positions[l.id]) { delete positions[l.id]; store.set('positions', positions); }
          if (focus.index >= allItems().length) focus.index = Math.max(0, allItems().length - 1);
          focus.part = 'tile';
          render();
          readUsb();
          toast('Apagado do disco: ' + l.title);
          pcLog('apagado do disco: ' + path);
        }
      }, function (e) { toast('Não foi possível abrir a pasta no disco (' + (e && e.message) + ').'); }, 'rw');
    } catch (e) { toast('Não foi possível apagar do disco (' + e.message + ').'); }
  }

  // Play pedido no PC: abre esse vídeo, uma só vez por pedido e só se for recente.
  var lastPlaySeq = store.get('lastPlaySeq', 0);
  function handlePlayRequest(p) {
    if (!p || p.seq === lastPlaySeq) return;
    lastPlaySeq = p.seq;
    store.set('lastPlaySeq', lastPlaySeq);
    if (p.ageSec > 60) return;
    for (var i = 0; i < shown.length; i++) if (shown[i].id === p.id) { focus.index = i; focus.part = 'tile'; }
    var l = find(p.id);
    if (!l) return;
    if (mode === 'confirm') closeConfirm(false);
    if (mode === 'resume') closeResume(false);
    if (Player.isOpen()) Player.close();
    render();
    openLink(l);
  }

  // ---------- leitor (vídeo da pen USB) ----------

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
    var f = fileOf(l);
    if (!f || !f.done || !f.uri) { toast(tileState(l).text || 'Este vídeo ainda não está no USB.'); return; }
    // como no TV Player: continua onde ficou (com aviso; o vermelho volta ao início)
    if (startAt === undefined) {
      var at = positions[l.id] || 0, dur = l.durationSec || 0;
      startAt = at > 10 && (!dur || at < dur - 60) ? at : 0;
    }
    mode = 'player';
    Player.open({
      link: l, file: f, startAt: startAt, server: online ? server : null, log: pcLog,
      onProgress: function (t, dur) { savePosition(l.id, t, dur, false); },
      onClose: function (t, dur, ended) {
        savePosition(l.id, t, dur, ended);
        mode = 'grid';
        render();
      }
    });
  }

  // Posição de cada vídeo (id → segundos). Perto do fim (ou no fim) volta ao início na próxima vez.
  var positions = store.get('positions', {});
  function savePosition(id, t, dur, ended) {
    t = t || 0;
    if (ended || (dur && t >= dur - 120)) delete positions[id];
    else if (t > 10) positions[id] = Math.floor(t);
    store.set('positions', positions);
  }

  function fmt(s) {
    s = Math.max(0, Math.floor(s || 0));
    var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
  }

  // ---------- teclas ----------
  document.addEventListener('keydown', function (e) {
    var k = e.keyCode;
    if (mode === 'player') {
      if (Player.isOpen()) Player.key(k, KEY); else mode = 'grid';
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
    else if (k === KEY.ENTER) { if (focus.part === 'del') askDelete(); else if (shown[focus.index]) openLink(shown[focus.index]); }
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
      if (t.id && /^t\d+$/.test(t.id)) { focus.index = +t.id.slice(1); focus.part = 'tile'; paintFocus(); openLink(shown[focus.index]); return; }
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
  // uma a uma: se a TV não tiver uma das teclas, as outras ficam registadas na mesma
  ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
   'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue'].forEach(function (k) {
    try { tizen.tvinputdevice.registerKey(k); } catch (e) { }
  });
  window.addEventListener('appcontrol', function () { readLaunchData(); });

  // downloads interrompidos (a app fechou a meio): recomeçam do zero
  for (var id in files) if (files.hasOwnProperty(id) && !files[id].done) delete files[id];
  store.set('files', files);

  readLaunchData();
  render();
  setOnline(false);
  readUsb(function () { poll(); });
  setInterval(function () { readUsb(); }, 30000);
  scanDisks();
  setInterval(scanDisks, 120000);
  try { tizen.filesystem.addStorageStateChangeListener(function () { setTimeout(function () { readUsb(); scanDisks(); }, 1500); }); } catch (e) { }
})();
