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
  var lastJson = '', lastPenSig = '';
  var focus = { index: 0, part: 'tile', bar: 0 };       // part: 'tile' | 'sel' | 'del' | 'bar' (barra de ações)
  var mode = 'grid';                                    // 'grid' | 'confirm' | 'resume' | 'pin' | 'menu' | 'name' | 'player'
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
          applyOps(data.ops);
          // o PC não tem as pastas desta revisão (acabou de abrir, ou mudou algo): manda o estado
          sendLib(!data.lib || data.lib.rev !== lib.rev || data.lib.drive !== (usb ? usb.label : null));
          pumpDownloads();
          pumpMoves();
          pumpThumbs();
          pumpDiskReads(data.reads);
          pumpDiskThumbs(data.diskThumbs);
        }
      }
      setTimeout(poll, POLL_MS);
    });
  }

  // ---------- leitor comandado pelo PC ----------
  // Com o leitor aberto, a TV manda o estado dele (tempo, faixas, volume…) de ~0,5 em 0,5 s e recebe os botões
  // carregados no PC (POST /api/player). Ao fechar, manda uma última vez "nada a dar".
  var REMOTE_MS = 500, remoteAck = 0, remoteSentOpen = false;
  function pumpRemote() {
    var st = Player.isOpen() ? Player.remote() : null;
    if (!online || (!st && !remoteSentOpen)) { setTimeout(pumpRemote, REMOTE_MS); return; }
    if (st) st.loop = playlist ? (playlist.name ? playlist.name + ' · ' : '') + (playlist.i + 1) + ' de ' + playlist.ids.length : null;
    var x = new XMLHttpRequest(), done = false;
    function next() { if (!done) { done = true; setTimeout(pumpRemote, REMOTE_MS); } }
    x.open('POST', server + '/api/player', true);
    x.timeout = 4000;
    x.setRequestHeader('Content-Type', 'text/plain;charset=UTF-8');
    x.onload = function () {
      if (x.status === 200) {
        remoteSentOpen = !!st;
        var d = null;
        try { d = JSON.parse(x.responseText); } catch (e) { }
        if (d) {
          (d.cmds || []).forEach(function (c) {
            if (!(c.seq > remoteAck)) return;
            remoteAck = c.seq;
            try { Player.command(c); } catch (e) { pcLog('comando ' + c.a + ': ' + e.message); }
          });
          handlePlayRequest(d.play); // outro vídeo escolhido no PC: abre já, sem esperar pela consulta
        }
      }
      next();
    };
    x.onerror = x.ontimeout = next;
    try { x.send(JSON.stringify({ ack: remoteAck, player: st })); } catch (e) { next(); }
  }

  // os vídeos enviados pelo PC e os filmes da pasta Movies do disco
  function exists(id) { var all = allItems(); for (var i = 0; i < all.length; i++) if (all[i].id === id) return true; return false; }
  function find(id) { for (var i = 0; i < links.length; i++) if (links[i].id === id) return links[i]; return null; }

  // A lista mudou no PC: redesenha; o que o PC apagou sai também da pen.
  function onListChanged() {
    var ch = false;
    for (var id in files) if (files.hasOwnProperty(id)) {
      // um vídeo só da pen que o PC passou a conhecer: daqui em diante segue a lista do PC
      if (files[id].penOnly && find(id)) { files[id].penOnly = false; ch = true; }
      if (files[id].moved) { if (!files[id].penOnly && !find(id)) deleteLocal(id); continue; }
      if (!exists(id)) deleteLocal(id);
    }
    if (ch) store.set('files', files);
    // vídeos novos na lista que talvez já estejam na pen (só quando mudam os vídeos, não o progresso)
    var sig = links.map(function (l) { return l.id + l.status; }).join();
    if (sig !== lastPenSig) { lastPenSig = sig; scanPen(); }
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
          checkLib();
          if (cb) cb();
        }, function () { usb = st ? { label: st.label, total: 0, free: 0 } : null; showUsb(); checkLib(); if (cb) cb(); });
      }, function (e) { pcLog('listStorages: ' + (e && e.message)); usb = null; showUsb(); checkLib(); if (cb) cb(); });
    } catch (e) { pcLog('readUsb: ' + e.message); checkLib(); if (cb) cb(); }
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
  var subsPick = null; // { id, path }: .srt acabado de chegar do PC para o filme que está a dar
  function hashId(s) {
    var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return 'disk' + (h >>> 0).toString(36);
  }
  // O id de um filme é o caminho a partir da raiz do disco ("Movies/…/Filme.mkv"), sem o nome que a TV dá ao disco
  // (muda de TV para TV, ou com outro USB ligado): assim as pastas e playlists da pen servem noutra TV.
  // Os ids antigos (caminho completo) passam para os novos com diskIdMap (antigo → novo).
  var diskIdMap = store.get('diskIdMap', {});
  function migrateDiskIds() {
    var map = diskIdMap, o, n = 0;
    for (o in map) if (map.hasOwnProperty(o)) n++;
    if (!n) return;
    var shown0 = false;
    function move(obj, name) {
      var ch = false;
      for (var k in map) if (map.hasOwnProperty(k) && obj.hasOwnProperty(k)) {
        if (!obj.hasOwnProperty(map[k])) obj[map[k]] = obj[k];
        delete obj[k]; ch = true;
      }
      if (ch) { store.set(name, obj); shown0 = true; }
    }
    move(positions, 'positions'); move(durations, 'durations'); move(diskThumbs, 'diskThumbs'); move(store.get('tracks', {}), 'tracks');
    if (shown0 && mode !== 'player') render();
    var ch = false;
    for (o in plAt) if (plAt.hasOwnProperty(o) && map[plAt[o]]) { plAt[o] = map[plAt[o]]; ch = true; }
    if (ch) store.set('plAt', plAt);
    for (o in selected) if (selected.hasOwnProperty(o) && map[o]) { selected[map[o]] = true; delete selected[o]; }
    if (!libReady) return; // as pastas da pen ainda não foram lidas: faz-se quando forem
    var need = false;
    for (o in map) if (map.hasOwnProperty(o) && lib.folderOf.hasOwnProperty(o)) need = true;
    lib.playlists.forEach(function (p) { p.ids.forEach(function (id) { if (map[id]) need = true; }); });
    if (!need) return;
    pcLog('pasta Movies: ids dos filmes passam a não depender do nome do disco');
    changeLib(function (L) {
      for (var k in map) if (map.hasOwnProperty(k) && L.folderOf.hasOwnProperty(k)) {
        if (!L.folderOf.hasOwnProperty(map[k])) L.folderOf[map[k]] = L.folderOf[k];
        delete L.folderOf[k];
      }
      L.playlists.forEach(function (p) { p.ids = p.ids.map(function (id) { return map[id] || id; }); });
    });
  }
  function scanDisks() {
    if (!window.tizen || !tizen.filesystem) return;
    if (diskScanning) { diskAgain = true; return; }
    diskScanning = true;
    var found = [], pending = 0, roots = [];
    function done() {
      diskScanning = false;
      found.sort(function (a, b) { return a.title.toLowerCase() < b.title.toLowerCase() ? -1 : 1; });
      // dois discos com o mesmo caminho (raro): o segundo fica com o id do caminho completo
      var ids = {};
      found.forEach(function (x) { if (ids[x.id]) x.id = hashId(x.path); ids[x.id] = true; });
      // ids antigos (com o nome do disco) → novos: pastas, playlists e posições passam para os novos
      var moved = false;
      found.forEach(function (x) { var old = hashId(x.path); if (old !== x.id && diskIdMap[old] !== x.id) { diskIdMap[old] = x.id; moved = true; } });
      if (moved) store.set('diskIdMap', diskIdMap);
      // as legendas entram por inteiro (nome, língua, texto do menu): uma app nova que as mostre de outra maneira refaz a lista guardada
      function sig(x) { return x.id + x.path + x.sizeBytes + JSON.stringify((x.subs || []).map(function (s) { return [s.path, s.lang, s.name, s.detail, s.forced, s.region]; })); }
      var before = JSON.stringify(disk.map(sig));
      var after = JSON.stringify(found.map(sig));
      if (before !== after) {
        pcLog('pasta Movies: ' + found.length + ' vídeos' + (roots.length ? ' (' + roots.join(', ') + ')' : ' — não encontrada'));
        disk = found;
        store.set('disk', disk);
        migrateDiskIds(); // antes de desenhar: as imagens já estão nos ids novos
        if (mode !== 'player') render();
      } else migrateDiskIds();
      // filme a dar: as legendas da pasta dele podem ter mudado (ex.: .srt enviado do PC)
      if (Player.isOpen()) {
        var cur = null, pick = subsPick && subsPick.id === Player.currentId() ? subsPick.path : null;
        found.forEach(function (x) { if (x.id === Player.currentId()) cur = x; });
        if (cur) Player.updateSubs(cur, pick);
      }
      subsPick = null;
      pumpEmbedded();
      if (diskAgain) { diskAgain = false; scanDisks(); }
    }
    function step(fn) { pending++; try { fn(); } catch (e) { pcLog('Movies: ' + e.message); finish(); } }
    function finish() { if (--pending === 0) done(); }
    // uma pasta: vídeos + .srt; desce até 3 níveis
    function walk(dir, rel, depth) {
      step(function () {
        dir.listFiles(function (list) {
          var srts = [], vids = [], manifests = [], byName = {};
          list.forEach(function (f) {
            if (f.isDirectory) { if (depth < 3 && f.name.charAt(0) !== '.') walk(f, rel + '/' + f.name, depth + 1); return; }
            byName[f.name] = f;
            if (/\.srt$/i.test(f.name)) srts.push(f);
            else if (/\.mysamsung-parts\.json$/i.test(f.name)) manifests.push(f);
            else if (/\.mysamsung-download\.json$/i.test(f.name)) { if (!dls.some(function (j) { return f.name === dlJobFile(j); })) dlAdopt(f); }
            else if (VIDEO_RX.test(f.name) && f.fileSize > 0) vids.push(f);
          });
          // filmes em partes (descarregados pela TV): "Filme.pt01.mkv", "Filme.pt02.mkv"… + Filme.mysamsung-parts.json
          // → um só filme, igual aos outros (as partes não aparecem sozinhas)
          var partOf = /^(.*)\.pt\d\d\.[^.]+$/;
          var stems = {};
          manifests.forEach(function (mf) { stems[mf.name.replace(/\.mysamsung-parts\.json$/i, '')] = mf; });
          var single = vids.filter(function (v) { var m = partOf.exec(v.name); return !(m && stems[m[1]]); });
          var count = single.length + manifests.length;
          single.forEach(function (v) {
            var m = movieFrom(v, rel, srts, count);
            found.push(m);
            // .srt sem a língua no nome: descobre-se pelo texto
            m.subs.forEach(function (x) { if (x.detect) step(function () { detectSrt(x, finish); }); });
          });
          manifests.forEach(function (mf) {
            step(function () {
              mf.readAsText(function (t) {
                var man = null;
                try { man = JSON.parse(t); } catch (e) { }
                var files = man && man.parts && man.parts.map(function (p) { return byName[p.file]; });
                if (!files || !files.length || files.some(function (x) { return !x; })) { finish(); return; } // falta uma parte
                var total = 0;
                files.forEach(function (x) { total += x.fileSize; });
                var m = movieFrom({ name: man.file, fullPath: files[0].fullPath, fileSize: total }, rel, srts, count);
                m.fileName = man.file;
                m.readSize = files[0].fileSize;
                m.partPaths = files.map(function (x) { return x.fullPath; }).concat([mf.fullPath]);
                if (man.dur > 0) m.durationSec = man.dur;
                m.file.parts = man.parts.map(function (p, k) {
                  return { path: files[k].fullPath, uri: 'file://' + files[k].fullPath, start: +p.start || 0, dur: +p.dur || 0, abs: !man.rel };
                });
                found.push(m);
                m.subs.forEach(function (x) { if (x.detect) step(function () { detectSrt(x, finish); }); });
                finish();
              }, function () { finish(); }, 'UTF-8');
            });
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
      var ltag = tag.replace(/[._-]?(forced|sdh|hi|cc)\b/g, ''), lang = langFromTag(ltag);
      subs.push({ n: n, lang: lang, name: langName(lang) || ('Legendas ' + (n + 1)), detail: forced ? 'forçadas' : '', // só a língua (o nome do ficheiro não cabe no menu)
                  group: 'file', forced: forced, path: s.fullPath, detect: !lang, region: ltag });
      n++;
    });
    var ext = (v.name.match(/\.([^.]+)$/) || ['', ''])[1].toUpperCase();
    var uri = 'file://' + v.fullPath;
    return {
      id: hashId(rel + '/' + v.name), disk: true, title: name.replace(/[._]/g, ' '), path: v.fullPath, uri: uri, sizeBytes: v.fileSize,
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
  function allItems() { return links.filter(function (l) { return !movedTo(l.id); }).concat(penOnlyItems(), disk); }
  // vídeo do PC que já passou para a pasta Movies: o id do filme do disco (senão null)
  function movedTo(id) { var f = files[id]; return f && f.moved ? f.moved : null; }
  function fileOf(l) { return l.disk ? l.file : files[l.id]; }
  function itemById(id) { var all = allItems(); for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i]; return null; }

  // ---------- pastas (guardadas na pen; o PC vê-as e muda-as) ----------
  // lib = { rev, folders: [{ id, name, pin }], folderOf: { idDoVídeo: idDaPasta } }; vídeo sem pasta = início.
  // Fica na pen (mysamsung/library.json — vai com a pen) e numa cópia na TV por pen. "pin" é o hash do PIN
  // (nunca o PIN), calculado da mesma forma no PC (TvLibrary.PinHash). O PC muda-a com "ops" (ver applyOp).
  var LIB_FILE = 'library.json';
  var lib = emptyLib(), libKey = null, libTimer = null, libReady = false;
  var opSeq = store.get('opSeq', 0);          // última op do PC já aplicada
  var openFolder = null;                       // pasta aberta agora; com PIN, só até sair (ao voltar a entrar pede outra vez)
  var selected = {};                           // vídeos selecionados (id → true): loop ou mover
  var pinFails = store.get('pinFails', {});    // id da pasta → { n, until } (5 erros → espera 30 s)

  // playlists: [{ id, name, folder (null = início), ids }] — cada uma só aparece onde foi criada (início ou a sua pasta)
  function emptyLib() { return { rev: 0, folders: [], folderOf: {}, playlists: [] }; }
  function normLib(x) {
    if (!x || typeof x !== 'object') return emptyLib();
    return {
      rev: +x.rev || 0,
      folders: (x.folders instanceof Array ? x.folders : []).filter(function (f) { return f && f.id && f.name; })
        .map(function (f) { return { id: String(f.id), name: String(f.name).slice(0, 40), pin: f.pin || null }; }),
      folderOf: x.folderOf && typeof x.folderOf === 'object' ? x.folderOf : {},
      playlists: (x.playlists instanceof Array ? x.playlists : []).filter(function (p) { return p && p.id && p.name; })
        .map(function (p) { return { id: String(p.id), name: String(p.name).slice(0, 40), folder: p.folder || null, ids: (p.ids instanceof Array ? p.ids : []).map(String) }; })
    };
  }
  function folderById(id) { for (var i = 0; i < lib.folders.length; i++) if (lib.folders[i].id === id) return lib.folders[i]; return null; }
  function folderIdOf(vid) { var f = lib.folderOf[vid]; return f && folderById(f) ? f : null; }
  function isLocked(f) { return !!(f && f.pin); }
  function playlistById(id) { for (var i = 0; i < lib.playlists.length; i++) if (lib.playlists[i].id === id) return lib.playlists[i]; return null; }
  function playlistsHere() { return lib.playlists.filter(function (p) { return p.folder === openFolder; }); }
  // vídeos de uma playlist que existem agora (pela ordem dela)
  function plVideos(p) { return p.ids.map(itemById).filter(function (l) { return !!l; }); }
  // uma playlist só tem vídeos do sítio dela: um vídeo que muda de sítio sai das playlists do sítio antigo
  // (assim uma playlist do início nunca dá um vídeo de uma pasta com PIN)
  function prunePlaylists(L) {
    L.playlists.forEach(function (p) {
      if (p.folder && !L.folders.some(function (f) { return f.id === p.folder; })) p.folder = null; // pasta apagada → início
      p.ids = p.ids.filter(function (id) {
        var fid = L.folderOf[id] && L.folders.some(function (f) { return f.id === L.folderOf[id]; }) ? L.folderOf[id] : null;
        return fid === p.folder;
      });
    });
  }
  function nextPlaylistName() {
    var n = 1;
    while (lib.playlists.some(function (p) { return p.folder === openFolder && p.name === 'Playlist ' + n; })) n++;
    return 'Playlist ' + n;
  }
  function inLockedFolder(vid) { return isLocked(folderById(folderIdOf(vid))); }
  function newId() { return 'f' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36); }

  // pastas da pen ligada agora (cada pen tem as suas); chamado quando a pen muda
  function checkLib() { if (libKey !== 'lib:' + (usb ? usb.label : '')) loadLib(); checkPen(); }
  function loadLib() {
    libKey = 'lib:' + (usb ? usb.label : '');
    lib = normLib(store.get(libKey, null));
    store.set('lastLibKey', libKey);
    openFolder = null; selected = {};
    libReady = false;
    if (mode !== 'player') render();
    // só depois de comparar com a da pen se mudam os ids dos filmes (senão a revisão da TV podia passar à frente da da pen)
    var ready = function (key) { if (key !== libKey) return; libReady = true; migrateDiskIds(); };
    var key = libKey;
    if (!usb) { ready(key); return; }
    withFolder(function (dir) {
      var f = null;
      try { f = dir.resolve(LIB_FILE); } catch (e) { }
      if (!f) { if (lib.rev) writeLibFile(); ready(key); return; }
      f.readAsText(function (t) {
        var onPen = null;
        try { onPen = normLib(JSON.parse(t)); } catch (e) { }
        // fica a mais recente: a da pen (mudada noutra TV) ou a cópia da TV (a pen não chegou a ser escrita)
        if (onPen && onPen.rev > lib.rev) { lib = onPen; store.set(libKey, lib); if (mode !== 'player') render(); sendLibSoon(true); }
        else if (!onPen || onPen.rev < lib.rev) writeLibFile();
        ready(key);
      }, function (e) { pcLog('pastas: ler ' + (e && e.message)); ready(key); }, 'UTF-8');
    }, function () { ready(key); });
  }
  // toda a mudança passa por aqui: nova revisão → TV, pen e PC
  function changeLib(fn) {
    fn(lib);
    prunePlaylists(lib);
    lib.rev++;
    store.set(libKey, lib);
    clearTimeout(libTimer);
    libTimer = setTimeout(writeLibFile, 400);
    if (mode !== 'player') render();
    sendLibSoon(false);
  }
  function writeLibFile() {
    if (!usb) return;
    writePenText(LIB_FILE, JSON.stringify(lib), 'pastas');
  }
  // escreve um ficheiro de texto na pasta mysamsung da pen
  function writePenText(name, text, what) {
    withFolder(function (dir) {
      var f = null;
      try { f = dir.resolve(name); } catch (e) { try { f = dir.createFile(name); } catch (e2) { pcLog(what + ': criar ' + e2.message); return; } }
      f.openStream('w', function (s) {
        try { s.write(text); } catch (e) { pcLog(what + ': escrever ' + e.message); }
        try { s.close(); } catch (e) { }
      }, function (e) { pcLog(what + ': abrir ' + (e && e.message)); }, 'UTF-8');
    }, function () { });
  }

  // PIN → hash (16 hex). O mesmo cálculo no PC (TvLibrary.PinHash): duas FNV-1a de 32 bits, 2000 voltas.
  function pinHash(fid, pin) {
    var s = 'mysamsung-pin|' + fid + '|' + pin, a = 2166136261, b = 3735928559;
    for (var r = 0; r < 2000; r++) {
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        a = Math.imul(a ^ c, 16777619) >>> 0;
        b = Math.imul(b ^ c, 16777619) >>> 0;
      }
      b = (b ^ a) >>> 0;
    }
    return ('0000000' + a.toString(16)).slice(-8) + ('0000000' + b.toString(16)).slice(-8);
  }

  // ---------- sincronização com o PC ----------
  // A TV manda o estado (pastas + vídeos que mostra + o que está a dar) em POST /api/library; o PC manda "ops" no /api/links.
  var lastLibSent = '', libSending = false, libForce = false;
  function libPayload() {
    var items = allItems().map(function (l) {
      var st = tileState(l), f = fileOf(l);
      return { id: l.id, title: l.title, disk: !!l.disk, source: l.source || '', size: (f && f.size) || l.sizeBytes || 0,
               state: st.text, ok: st.playable, cls: st.cls, thumb: !!l.thumbnail, dur: Math.round(durOf(l)),
               ext: l.disk ? ((l.path || '').match(/\.([^.\/]+)$/) || ['', ''])[1].toLowerCase() : undefined,
               file: l.disk ? l.fileName || (l.path || '').slice((l.path || '').lastIndexOf('/') + 1) : undefined,
               readSize: l.readSize || undefined,
               subLangs: subLangs(l), embSubs: l.disk ? embOf(l) : undefined,
               subs: l.disk ? (l.subs || []).map(function (s) { return String(s.path || '').slice(String(s.path || '').lastIndexOf('/') + 1); }) : undefined };
    });
    var ps = Player.state();
    var moved = {};
    for (var mid in files) if (files.hasOwnProperty(mid) && files[mid].moved) moved[mid] = files[mid].moved;
    return { rev: lib.rev, opSeq: opSeq, drive: usb ? usb.label : null, diskIdMap: diskIdMap, moved: moved, folders: lib.folders, folderOf: lib.folderOf, playlists: lib.playlists, items: items,
             now: ps ? { id: ps.id, paused: ps.paused, loop: playlist ? (playlist.name ? playlist.name + ' · ' : '') + (playlist.i + 1) + ' de ' + playlist.ids.length : null } : null };
  }
  function sendLibSoon(force) { if (force) libForce = true; setTimeout(function () { sendLib(false); }, 50); }
  function sendLib(force) {
    if (!online || libSending) return;
    if (force) libForce = true;
    var body = JSON.stringify(libPayload());
    if (!libForce && body === lastLibSent) return;
    libSending = true; libForce = false;
    var x = new XMLHttpRequest();
    x.open('POST', server + '/api/library', true);
    x.timeout = 8000;
    x.setRequestHeader('Content-Type', 'text/plain;charset=UTF-8');
    x.onload = function () { libSending = false; if (x.status === 200) lastLibSent = body; else libForce = true; };
    x.onerror = x.ontimeout = function () { libSending = false; libForce = true; };
    try { x.send(body); } catch (e) { libSending = false; }
  }

  // ops do PC (cada uma com um número crescente; aplica-se uma só vez)
  function applyOps(ops) {
    if (!(ops instanceof Array) || !ops.length) return;
    var max = opSeq;
    ops.forEach(function (o) {
      if (!o || !(o.seq > opSeq)) return;
      if (o.seq > max) max = o.seq;
      try { applyOp(o); } catch (e) { pcLog('op ' + o.type + ': ' + e.message); }
    });
    if (max !== opSeq) { opSeq = max; store.set('opSeq', opSeq); sendLibSoon(true); }
  }
  function applyOp(o) {
    var f = o.id ? folderById(o.id) : null, fresh = !(o.ageSec > 60);
    switch (o.type) {
      case 'create':
        if (!f && o.id && o.name) changeLib(function (L) { L.folders.push({ id: String(o.id), name: String(o.name).slice(0, 40), pin: o.pin || null }); });
        break;
      case 'rename':
        if (f && o.name) changeLib(function () { f.name = String(o.name).slice(0, 40); });
        break;
      case 'pin':
        if (f) changeLib(function () { f.pin = o.pin || null; });
        break;
      case 'move':
        changeLib(function (L) {
          var to = o.folder && folderById(o.folder) ? o.folder : null;
          (o.ids || []).forEach(function (id) { if (to) L.folderOf[id] = to; else delete L.folderOf[id]; });
        });
        break;
      case 'delfolder':
        if (f) removeFolder(f);
        break;
      case 'plcreate':
        if (o.id && o.name && !playlistById(o.id))
          changeLib(function (L) { L.playlists.push({ id: String(o.id), name: String(o.name).slice(0, 40), folder: o.folder && folderById(o.folder) ? o.folder : null, ids: (o.ids || []).map(String) }); });
        break;
      case 'plrename':
        var pr = playlistById(o.id);
        if (pr && o.name) changeLib(function () { pr.name = String(o.name).slice(0, 40); });
        break;
      case 'plset':
        var ps = playlistById(o.id);
        if (ps) changeLib(function () { ps.ids = (o.ids || []).map(String); });
        break;
      case 'pldelete':
        if (playlistById(o.id)) changeLib(function (L) { L.playlists = L.playlists.filter(function (x) { return x.id !== o.id; }); });
        break;
      case 'plplay':
        var pp = playlistById(o.id);
        if (pp && fresh) { closeOverlays(); playPlaylist(pp); }
        break;
      case 'delete':
        if (o.vid && itemById(o.vid)) deleteVideo(o.vid);
        break;
      case 'subs':
        receiveSubs(o);
        break;
      case 'loop':
        if (fresh) { closeOverlays(); startLoop(o.ids || []); }
        break;
      case 'pause': case 'resume': case 'stop':
        if (fresh) Player.control(o.type);
        break;
    }
  }

  // ---------- legendas enviadas do PC para um filme do disco ----------
  // O PC manda a op "subs" (vid = filme, id = token, name = língua). A TV vai buscar o .srt (UTF-8) a /subs/{token}.srt
  // e grava-o ao lado do filme com o nome dele: "Filme.pt.srt" (ou "Filme.srt" sem língua). Se esse nome já existir,
  // só o substitui quando o PC o pede (o.replace: o utilizador foi avisado); senão este fica "Filme.pt.2.srt".
  // Diz ao PC como correu em /api/subsprogress.
  function receiveSubs(o) {
    var tok = String(o.id || ''), lang = o.name ? String(o.name).toLowerCase().replace(/[^a-z-]/g, '') : '';
    function report(q) { request('GET', '/api/subsprogress?t=' + encodeURIComponent(tok) + '&' + q, function () { }); }
    function fail(m) { pcLog('legendas ' + tok + ': ' + m); report('error=' + encodeURIComponent(m)); }
    if (!/^[A-Za-z0-9]{1,32}$/.test(tok)) return;
    var l = null;
    for (var i = 0; i < disk.length; i++) if (disk[i].id === o.vid) l = disk[i];
    if (!l || !l.path) { fail(usb ? 'o filme não está no disco ligado à TV' : 'não há nenhum disco ligado à TV'); return; }
    var x = new XMLHttpRequest();
    x.open('GET', server + '/subs/' + tok + '.srt', true);
    x.timeout = 60000;
    x.overrideMimeType && x.overrideMimeType('text/plain; charset=utf-8');
    x.onload = function () {
      if (x.status !== 200) { fail('o PC não tem o ficheiro (' + x.status + ')'); return; }
      saveSubs(l, lang, !!o.replace, x.responseText, function (name) {
        report('done=1&name=' + encodeURIComponent(name));
        // a dar este filme: o leitor mostra-as logo (e escolhe-as) quando a pasta for lida outra vez
        if (Player.isOpen() && Player.currentId() === l.id) subsPick = { id: l.id, path: l.path.slice(0, l.path.lastIndexOf('/')) + '/' + name };
        else toast('Legendas recebidas do PC: ' + l.title);
        scanDisks(); // para aparecerem logo em Legendas
      }, fail);
    };
    x.onerror = function () { fail('o PC não respondeu'); };
    x.ontimeout = function () { fail('demorou demasiado a receber'); };
    try { x.send(); } catch (e) { fail(e.message); }
  }
  function saveSubs(l, lang, replace, text, ok, fail) {
    // filme em partes: o nome do filme (Filme.mkv), não o da 1.ª parte
    var dirPath = l.path.slice(0, l.path.lastIndexOf('/')), file = l.fileName || l.path.slice(l.path.lastIndexOf('/') + 1);
    var base = file.replace(/\.[^.]+$/, '') + (lang ? '.' + lang : '');
    try {
      tizen.filesystem.resolve(dirPath, function (dir) {
        dir.listFiles(function (list) {
          var taken = {};
          list.forEach(function (f) { taken[f.name.toLowerCase()] = true; });
          var name = base + '.srt', old = null;
          if (replace) list.forEach(function (f) { if (f.name.toLowerCase() === name.toLowerCase()) { old = f; name = f.name; } });
          else for (var n = 2; taken[name.toLowerCase()]; n++) name = base + '.' + n + '.srt';
          var f = old;
          if (!f) try { f = dir.createFile(name); } catch (e) { fail('não consegui criar ' + name + ' (' + e.message + ')'); return; }
          f.openStream('w', function (s) {
            var err = null;
            try { s.write(text); } catch (e) { err = e.message; }
            try { s.close(); } catch (e) { }
            if (err) fail('não consegui escrever ' + name + ' (' + err + ')'); else { pcLog('legendas gravadas: ' + dirPath + '/' + name); ok(name); }
          }, function (e) { fail('não consegui abrir ' + name + ' (' + (e && e.message) + ')'); }, 'UTF-8');
        }, function (e) { fail('não consegui ver a pasta do filme (' + (e && e.message) + ')'); });
      }, function (e) { fail('não consegui abrir a pasta do filme (' + (e && e.message) + ')'); }, 'rw');
    } catch (e) { fail(e.message); }
  }

  // ---------- espaço e duração de uma pasta ----------
  // Duração: a que o PC mediu; para os filmes do disco, lida do cabeçalho do ficheiro (ou do leitor, depois de vistos).
  var durations = store.get('durations', {}); // id → segundos
  var durBusy = false;
  function durOf(l) { return l.durationSec || durations[l.id] || 0; }
  function learnDuration(id, sec) {
    if (!(sec > 0) || Math.abs((durations[id] || 0) - sec) < 1) return;
    durations[id] = Math.round(sec);
    store.set('durations', durations);
  }
  // filmes que se veem (no início ou numa pasta) sem duração: lê-a do ficheiro, um de cada vez (para o selo do cartão
  // e o total da pasta). -2 = não se conseguiu ler: não volta a tentar (os -1 antigos tentam-se outra vez)
  function pumpDurations() {
    if (durBusy || !window.Mkv || !Mkv.duration) return;
    var vids = shownVideos();
    for (var i = 0; i < vids.length; i++) {
      var l = vids[i], f = fileOf(l);
      if (durOf(l) > 0 || !f || !f.done || !f.path || durations[l.id] === -2) continue;
      durBusy = true;
      (function (id, path) {
        Mkv.duration(path, function (sec) {
          durBusy = false;
          if (sec > 0) { learnDuration(id, sec); showDurBadge(id); sendLibSoon(false); }
          else { durations[id] = -2; store.set('durations', durations); }
          if (mode !== 'player') renderBar();
          pumpDurations();
        });
      })(l.id, f.path);
      return;
    }
  }
  function folderStats() {
    var bytes = 0, secs = 0, unknown = 0, vids = shownVideos();
    vids.forEach(function (l) {
      var f = fileOf(l), d = durOf(l);
      bytes += (f && f.size) || l.sizeBytes || 0;
      if (d > 0) secs += d; else unknown++;
    });
    return { n: vids.length, bytes: bytes, secs: secs, unknown: unknown };
  }
  function fmtLong(sec) {
    var m = Math.round(sec / 60), h = Math.floor(m / 60);
    return h ? h + ' h ' + (m % 60 < 10 ? '0' : '') + (m % 60) + ' min' : m + ' min';
  }

  // ---------- o que se mostra: pastas (só no início) e os vídeos daqui ----------
  // início: pastas, playlists do início, vídeos sem pasta · numa pasta: playlists dela e os vídeos dela
  function byName(a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; }
  function shownItems() {
    var vids = allItems().filter(function (l) { return folderIdOf(l.id) === openFolder; });
    var pls = playlistsHere().sort(byName).map(function (p) { return { kind: 'playlist', id: 'pl:' + p.id, playlist: p }; });
    if (openFolder) return pls.concat(vids);
    var fs = lib.folders.slice().sort(byName);
    return fs.map(function (f) { return { kind: 'folder', id: 'folder:' + f.id, folder: f }; }).concat(pls, vids);
  }
  // os vídeos do PC também têm "kind" ("video"): só pastas e playlists são outra coisa
  function isVideo(it) { return !!it && it.kind !== 'folder' && it.kind !== 'playlist'; }
  function shownVideos() { return shown.filter(isVideo); }
  function selCount() { var n = 0; shownVideos().forEach(function (l) { if (selected[l.id]) n++; }); return n; }
  function allSelected() { var v = shownVideos(); return v.length > 0 && v.every(function (l) { return selected[l.id]; }); }

  function enterFolder(f) {
    var go = function () { openFolder = f.id; selected = {}; focus.index = 0; focus.part = 'tile'; render(); };
    if (isLocked(f)) verifyPin(f, go); else go();
  }
  // sair da pasta = voltar a trancá-la (a próxima entrada pede o PIN)
  function leaveFolder() {
    var was = openFolder;
    openFolder = null; selected = {};
    render();
    for (var i = 0; i < shown.length; i++) if (shown[i].folder && shown[i].folder.id === was) { focus.index = i; focus.part = 'tile'; }
    paintFocus();
  }

  function removeFolder(f) {
    changeLib(function (L) {
      L.folders = L.folders.filter(function (x) { return x.id !== f.id; });
      for (var k in L.folderOf) if (L.folderOf.hasOwnProperty(k) && L.folderOf[k] === f.id) delete L.folderOf[k];
      delete pinFails[f.id]; store.set('pinFails', pinFails);
      if (openFolder === f.id) { openFolder = null; selected = {}; }
    });
  }

  // ---------- reprodução em loop dos vídeos selecionados ----------
  var playlist = null; // { ids, i, name, pid }
  // onde cada playlist ficou (id da playlist → vídeo que estava a dar); a posição dentro do vídeo é a de "positions"
  var plAt = store.get('plAt', {});
  function playPlaylist(p, fromStart) {
    var ids = plVideos(p).map(function (l) { return l.id; });
    if (!ids.length) { toast('A playlist «' + p.name + '» está vazia.'); return; }
    startLoop(ids, p.name, p.id, fromStart);
  }
  function startLoop(ids, name, pid, fromStart) {
    ids = ids.filter(function (id) { var l = itemById(id); return l && tileState(l).playable; });
    if (!ids.length) { toast('Nenhum dos vídeos escolhidos está pronto a ver.'); return; }
    playlist = null;
    if (Player.isOpen()) Player.close();
    playlist = { ids: ids, i: 0, name: name || '', pid: pid || null };
    // continua onde ficou: o mesmo vídeo, no mesmo ponto
    var at = pid && !fromStart ? ids.indexOf(plAt[pid]) : -1;
    if (at >= 0) playAt(at, positions[ids[at]] || 0);
    else playAt(0, 0);
  }
  function playAt(i, startAt) {
    if (!playlist) return;
    var n = playlist.ids.length;
    for (var t = 0; t < n; t++) {
      var k = (i + t) % n, l = itemById(playlist.ids[k]);
      if (l && tileState(l).playable) {
        playlist.i = k;
        if (playlist.pid) { plAt[playlist.pid] = l.id; store.set('plAt', plAt); }
        openLink(l, t === 0 ? startAt || 0 : 0, { loop: (playlist.name ? playlist.name + ' · ' : '') + (k + 1) + ' de ' + n });
        return;
      }
    }
    playlist = null;
    toast('Os vídeos do loop já não estão disponíveis.');
  }

  function deleteLocal(id) {
    var f = files[id];
    delete files[id];
    store.set('files', files);
    penGone[id] = true;
    if (penVideos[id]) { delete penVideos[id]; writePenSoon(); }
    if (f && f.moved) return; // o filme está na pasta Movies: fica lá (apaga-se no cartão dele)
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
        penVideos[l.id] = slimLink(l, files[l.id]); delete penGone[l.id];
        writePenSoon();
        if (!uri) resolveUri(l.id, fullPath);
        report(l.id, { done: 1, size: size });
        readUsb();
        render();
        if (!inLockedFolder(l.id)) toast('No USB: ' + l.title);
        pumpMoves();
        pumpDownloads();
      }
      nextSub();
    }, function (msg) { pcLog('pasta: ' + msg); report(l.id, { error: msg }); retryAfter[l.id] = Date.now() + 30000; });
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  // ---------- vídeos do PC que já estão na pen ----------
  // A pen leva a lista dos vídeos do PC que tem (mysamsung/videos.json). Numa TV que não os recebeu (outra TV, ou esta
  // depois de reinstalar a app) são reconhecidos pelos ficheiros na pen: não se voltam a receber e veem-se sem o PC.
  // Os que o PC desta TV não conhece ficam "penOnly": aparecem, mas a lista do PC não os apaga da pen.
  var VIDS_FILE = 'videos.json';
  var penVideos = {};       // id → o vídeo como o PC o mandou (sem a imagem)
  var penKey = null, penLoaded = false, penTimer = null;
  var penGone = {};         // apagados nesta sessão: não se reconhecem outra vez (o ficheiro pode ainda lá estar)

  function slimLink(l, f) {
    var c = JSON.parse(JSON.stringify(l));
    c.thumbnail = l.thumbnail ? 1 : null;   // a imagem fica na pen ({id}.jpg)
    c.status = 'ontv'; c.progress = 0; c.tvProgress = 0; c.error = null; c.directPath = null;
    if (f && f.size) { c.sizeBytes = f.size; c.sizeIsEstimate = false; }
    return c;
  }
  // os vídeos que só a pen conhece (para a grelha)
  function penOnlyItems() {
    var out = [];
    for (var id in files) if (files.hasOwnProperty(id) && files[id].penOnly && !files[id].moved && penVideos[id] && !find(id)) out.push(penVideos[id]);
    return out;
  }
  // a pen mudou: esquece os da pen anterior e lê esta
  function checkPen() {
    var k = usb ? usb.label : null;
    if (k === penKey) return;
    penKey = k; penLoaded = false; penVideos = {};
    var had = false;
    for (var id in files) if (files.hasOwnProperty(id) && files[id].penOnly) { delete files[id]; had = true; }
    if (had) { store.set('files', files); render(); }
    if (usb) scanPen();
  }
  function scanPen() {
    var key = penKey;
    if (!usb || !key) return;
    withFolder(function (dir) {
      dir.listFiles(function (list) {
        if (key !== penKey) return;
        var names = {};
        list.forEach(function (f) { if (!f.isDirectory) names[f.name] = f; });
        if (penLoaded || !names[VIDS_FILE]) { penLoaded = true; adoptFromPen(names); return; }
        names[VIDS_FILE].readAsText(function (t) {
          if (key !== penKey) return;
          var j = null;
          try { j = JSON.parse(t); } catch (e) { }
          if (j && typeof j === 'object') for (var id in j) if (j.hasOwnProperty(id) && j[id] && j[id].id === id && !penVideos[id]) penVideos[id] = j[id];
          penLoaded = true;
          adoptFromPen(names);
        }, function (e) { pcLog('pen: ler ' + VIDS_FILE + ' ' + (e && e.message)); }, 'UTF-8'); // sem ler, não escreve por cima
      }, function (e) { pcLog('pen: listar ' + (e && e.message)); });
    }, function () { });
  }
  // um vídeo cujos ficheiros estão todos na pen → a entrada de "files" (como no fim de uma receção)
  function fileFromPen(l, names) {
    if (l.status !== 'ready' && l.status !== 'ontv') return null;
    // tamanho certo (com folga de 1%): um ficheiro de uma receção interrompida não conta
    var near = function (got, want) { return got > 0 && (!(want > 0) || Math.abs(got - want) <= want * 0.01); };
    var uriOf = function (f) { return /^\//.test(f.fullPath) ? 'file://' + f.fullPath : f.toURI(); };
    var parts = l.parts && l.parts.length > 1 ? l.parts : null, gotParts = null, first, size = 0;
    if (parts) {
      gotParts = [];
      for (var k = 0; k < parts.length; k++) {
        var pf = names[l.id + '.p' + pad2(parts[k].n) + '.mkv'];
        if (!pf || !near(pf.fileSize, parts[k].bytes)) return null;
        gotParts.push({ path: pf.fullPath, uri: uriOf(pf), start: parts[k].start, dur: parts[k].duration });
        size += pf.fileSize;
      }
      first = gotParts[0];
    } else {
      var vf = names[l.id + '.' + (l.ext || 'mp4')];
      if (!vf || !near(vf.fileSize, l.sizeIsEstimate ? 0 : l.sizeBytes)) return null;
      first = { path: vf.fullPath, uri: uriOf(vf) };
      size = vf.fileSize;
    }
    var subs = [];
    (l.subs || []).forEach(function (s) { var sf = names[l.id + '.s' + s.n + '.srt']; if (sf) subs.push({ n: s.n, path: sf.fullPath }); });
    var f = { done: true, path: first.path, uri: first.uri, size: size, subs: subs, parts: gotParts };
    var tf = names[l.id + '.jpg'];
    if (tf) { f.thumbUri = uriOf(tf) + '?v=' + Date.now(); f.thumbAt = l.thumbAtSec; }
    return f;
  }
  function adoptFromPen(names) {
    var n = 0, dirty = false, id;
    // os que esta TV recebeu antes de haver a lista na pen
    for (id in files) if (files.hasOwnProperty(id) && files[id].done && !files[id].penOnly && !penVideos[id]) {
      var mine = find(id), p = files[id].path || '';
      if (mine && names[p.slice(p.lastIndexOf('/') + 1)]) { penVideos[id] = slimLink(mine, files[id]); dirty = true; }
    }
    // candidatos: os da lista do PC e os da lista da pen
    var cands = links.slice();
    for (id in penVideos) if (penVideos.hasOwnProperty(id) && !find(id)) cands.push(penVideos[id]);
    cands.forEach(function (l) {
      if (penGone[l.id] || (files[l.id] && files[l.id].done) || (downloading && downloading.id === l.id)) return;
      var pv = penVideos[l.id];
      if (pv && pv.moved) { files[l.id] = { done: true, moved: pv.moved, size: pv.sizeBytes || 0, penOnly: !find(l.id) }; n++; return; }
      var f = fileFromPen(l, names);
      if (!f) return;
      f.penOnly = !find(l.id);
      files[l.id] = f; n++;
      if (!penVideos[l.id]) { penVideos[l.id] = slimLink(l, f); dirty = true; }
    });
    if (n) {
      store.set('files', files);
      pcLog('pen: ' + n + ' vídeo(s) já estavam na pen — não se voltam a receber');
      if (mode !== 'player') render();
      sendLibSoon(true);
      pumpDownloads(); // os que o PC ainda tem "a enviar" passam a entregues
    }
    if (dirty) writePenSoon();
    pumpMoves();
  }
  function writePenSoon() { clearTimeout(penTimer); penTimer = setTimeout(writePen, 600); }

  // ---------- vídeos do PC → pasta Movies ----------
  // Todos os filmes ficam na pasta Movies do disco. Um vídeo do PC é recebido como sempre (para mysamsung/, com os
  // nomes do PC) e, no fim, passa para Movies com o nome do filme: "Filme.mkv" (ou "Filme.pt01.mkv"… +
  // "Filme.mysamsung-parts.json", com "rel": os tempos de cada parte começam em 0) e as legendas "Filme.pt.srt".
  // Mudar de pasta no mesmo disco é instantâneo. Daí em diante é um filme do disco como os outros (legendas enviadas
  // do PC, duração, apagar no cartão); o vídeo do PC fica marcado (files[id].moved = id do filme, também na lista da
  // pen) para não voltar a ser recebido, e as pastas, playlists e posição passam para o filme (diskIdMap).
  // Os que já estavam em mysamsung/ passam também, um de cada vez.
  var moving = null, moveRetry = {};
  function pumpMoves() {
    if (moving || !usb || !penLoaded || usb.label !== penKey) return;
    var cands = links.concat(penOnlyItems());
    for (var i = 0; i < cands.length; i++) {
      var l = cands[i], f = files[l.id];
      if (!f || !f.done || f.moved || !f.path) continue;
      if (downloading && downloading.id === l.id) continue;
      if (Player.isOpen() && Player.currentId() === l.id) continue; // a dar: passa quando fechar
      if (moveRetry[l.id] && Date.now() < moveRetry[l.id]) continue;
      moveToMovies(l, f);
      return;
    }
  }
  function moviesRoot(ok, fail) {
    if (!usb) { fail('sem disco USB'); return; }
    try {
      tizen.filesystem.resolve(usb.label, function (root) {
        root.listFiles(function (top) {
          var movies = null;
          top.forEach(function (x) { if (x.isDirectory && DISK_FOLDER.test(x.name) && !movies) movies = x; });
          try { if (!movies) movies = root.createDirectory('Movies'); } catch (e) { fail('não consegui criar a pasta Movies (' + e.message + ')'); return; }
          ok(root, movies);
        }, function (e) { fail('não consegui ver o disco (' + (e && e.message) + ')'); });
      }, function (e) { fail('não consegui abrir o disco (' + (e && e.message) + ')'); }, 'rw');
    } catch (e) { fail(e.message); }
  }
  function moveToMovies(l, f) {
    moving = l.id;
    var fail = function (m) {
      moving = null; moveRetry[l.id] = Date.now() + 10 * 60000;
      pcLog('Movies: «' + l.title + '» não passou para a pasta Movies — ' + m);
    };
    moviesRoot(function (root, mdir) {
      mdir.listFiles(function (list) {
        var taken = {};
        list.forEach(function (x) { taken[x.name.toLowerCase()] = true; });
        var parts = f.parts && f.parts.length > 1 ? f.parts : null, n = parts ? parts.length : 1;
        var ext = parts ? 'mkv' : (String(f.path).match(/\.([^.\/]+)$/) || ['', l.ext || 'mp4'])[1].toLowerCase();
        var base = dlSafe(l.title), stem = base, names;
        function namesFor(st) { var o = []; for (var k = 0; k < n; k++) o.push(st + (parts ? '.pt' + pad2(k + 1) : '') + '.' + ext); return o; }
        // um filme com o mesmo nome já lá: "Filme (2)"
        for (var t = 2; ; t++) {
          names = namesFor(stem);
          var clash = names.some(function (x) { return taken[x.toLowerCase()]; }) || taken[(stem + '.' + ext).toLowerCase()] ||
                      taken[(stem + '.mysamsung-parts.json').toLowerCase()];
          if (!clash) break;
          stem = base + ' (' + t + ')';
        }
        names.forEach(function (x) { taken[x.toLowerCase()] = true; });
        var plan = [];  // { from, to } — os vídeos primeiro, depois as legendas
        if (parts) parts.forEach(function (p, k) { plan.push({ from: p.path, to: mdir.fullPath + '/' + names[k], video: true }); });
        else plan.push({ from: f.path, to: mdir.fullPath + '/' + names[0], video: true });
        (f.subs || []).forEach(function (s) {
          var meta = null;
          (l.subs || []).forEach(function (x) { if (x.n === s.n) meta = x; });
          var lang = meta && meta.lang ? String(meta.lang).toLowerCase().replace(/[^a-z-]/g, '') : '';
          var sb = stem + (lang ? '.' + lang : '') + (meta && meta.forced ? '.forced' : ''), sn = sb + '.srt';
          for (var u = 2; taken[sn.toLowerCase()]; u++) sn = sb + '.' + u + '.srt';
          taken[sn.toLowerCase()] = true;
          plan.push({ from: s.path, to: mdir.fullPath + '/' + sn });
        });
        var manifest = parts ? {
          v: 1, title: l.title, file: stem + '.' + ext, dur: l.durationSec || 0, size: 0, rel: true, from: 'pc',
          parts: parts.map(function (p, k) {
            var b = l.parts && l.parts[k] ? l.parts[k].bytes || 0 : 0;
            return { file: names[k], bytes: b, start: +p.start || 0, dur: +p.dur || 0 };
          })
        } : null;
        if (manifest) manifest.parts.forEach(function (x) { manifest.size += x.bytes; });
        var done = [];
        // falhou a meio: os ficheiros que já tinham passado voltam para trás
        var undo = function (why) {
          var back = done.slice().reverse(), i = 0;
          (function next() {
            if (i >= back.length) {
              if (manifest) try { mdir.deleteFile(mdir.fullPath + '/' + stem + '.mysamsung-parts.json', function () { }, function () { }); } catch (e) { }
              fail(why); return;
            }
            var m = back[i++];
            try { root.moveTo(m.to, m.from, false, next, next); } catch (e) { next(); }
          })();
        };
        var i = 0;
        var nextMove = function () {
          if (i >= plan.length) { complete(); return; }
          var m = plan[i++];
          try {
            root.moveTo(m.from, m.to, false, function () { done.push(m); nextMove(); }, function (e) {
              if (m.video) undo('não consegui mudar ' + m.from.slice(m.from.lastIndexOf('/') + 1) + ' (' + (e && e.message) + ')');
              else { pcLog('Movies: legendas ' + m.from + ' ficaram onde estavam (' + (e && e.message) + ')'); nextMove(); }
            });
          } catch (e) { if (m.video) undo(e.message); else nextMove(); }
        };
        var complete = function () {
          var id = hashId(mdir.name + '/' + stem + '.' + ext);
          files[l.id] = { done: true, moved: id, size: f.size || 0, penOnly: !!f.penOnly };
          store.set('files', files);
          if (!penVideos[l.id]) penVideos[l.id] = slimLink(l, f);
          penVideos[l.id].moved = id; writePenSoon();
          // pastas, playlists, posição, faixas e a imagem passam para o filme do disco
          diskIdMap[l.id] = id; store.set('diskIdMap', diskIdMap);
          if (l.durationSec > 0 && !(durations[id] > 0)) { durations[id] = Math.round(l.durationSec); store.set('durations', durations); }
          if (f.thumbUri && !diskThumbs[id]) { diskThumbs[id] = { uri: f.thumbUri, v: 'pc' }; store.set('diskThumbs', diskThumbs); }
          pcLog('Movies: «' + l.title + '» passou para ' + mdir.name + '/' + (parts ? stem + '.pt01…' + pad2(n) + '.' + ext + ' (' + n + ' partes)' : names[0]) +
                ((f.subs || []).length ? ' com ' + f.subs.length + ' legendas' : ''));
          moving = null;
          scanDisks();
          if (mode !== 'player') render();
          sendLibSoon(true);
          setTimeout(pumpMoves, 300);
        };
        // com partes: primeiro o ficheiro que as junta (senão a pasta Movies mostrava-as por um instante como filmes)
        if (!manifest) { nextMove(); return; }
        var mf = null;
        try { mf = mdir.createFile(stem + '.mysamsung-parts.json'); } catch (e) { fail('não consegui criar ' + stem + '.mysamsung-parts.json (' + e.message + ')'); return; }
        mf.openStream('w', function (st) {
          var err = null;
          try { st.write(JSON.stringify(manifest)); } catch (e) { err = e.message; }
          try { st.close(); } catch (e) { }
          if (err) { undo('não consegui escrever as partes (' + err + ')'); return; }
          nextMove();
        }, function (e) { undo('não consegui escrever as partes (' + (e && e.message) + ')'); }, 'UTF-8');
      }, function (e) { fail('não consegui ver a pasta Movies (' + (e && e.message) + ')'); });
    }, fail);
  }
  function writePen() {
    if (!usb || !penLoaded || usb.label !== penKey) return;
    writePenText(VIDS_FILE, JSON.stringify(penVideos), 'lista da pen');
  }

  // ---------- imagens dos tiles (guardadas na pen ao lado do vídeo) ----------
  function thumbSrc(l) {
    if (l.disk) return diskThumbs[l.id] ? diskThumbs[l.id].uri : null;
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
      if (!f || !f.done || f.moved || !l.thumbnail) continue;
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

  // ---------- imagens dos filmes da pasta Movies ----------
  // Esta TV não consegue copiar um frame de vídeo (fica preto), por isso quem faz a imagem é o PC (DiskThumbs no Manager):
  // o PC pede bocados do ficheiro ("reads" no /api/links), a TV lê-os do disco e manda-os em base64 (POST /api/diskbytes);
  // quando a imagem está pronta ("diskThumbs": {id: versão}), a TV guarda-a na pen e mostra-a mesmo sem o PC.
  var diskThumbs = store.get('diskThumbs', {});   // id → { uri, v }
  var readsBusy = false;
  var PIECE = 2 * 1024 * 1024;
  function pumpDiskReads(reads) {
    if (readsBusy || !reads || !reads.length) return;
    var l = itemById(reads[0].id);
    if (!l || !l.disk) return;
    // os pedidos deste filme, partidos em bocados de 2 MB
    var parts = [];
    reads.forEach(function (r) {
      if (r.id !== l.id) return;
      for (var o = r.off; o < r.off + r.len; o += PIECE) parts.push({ off: o, len: Math.min(PIECE, r.off + r.len - o) });
    });
    readsBusy = true;
    var finish = function (msg) {
      readsBusy = false;
      if (!msg) return;
      pcLog('imagem ' + l.id + ': ' + msg);
      // não deu para ler (p.ex. o filme está a dar): o PC passa ao seguinte e volta a este mais tarde
      request('POST', '/api/diskbytes?id=' + encodeURIComponent(l.id) + '&off=-1', function () { });
    };
    try {
      tizen.filesystem.resolve(l.path, function (f) {
        f.openStream('r', function (fs) {
          var i = 0;
          var next = function () {
            if (i >= parts.length) { try { fs.close(); } catch (e) { } finish(); return; }
            var p = parts[i++], b64;
            try { fs.position = p.off; b64 = fs.readBase64(p.len); }
            catch (e) { try { fs.close(); } catch (e2) { } finish('ler: ' + e.message); return; }
            var x = new XMLHttpRequest();
            x.open('POST', server + '/api/diskbytes?id=' + encodeURIComponent(l.id) + '&off=' + p.off, true);
            x.timeout = 30000;
            x.setRequestHeader('Content-Type', 'text/plain;charset=UTF-8');
            x.onload = next;
            x.onerror = x.ontimeout = function () { try { fs.close(); } catch (e) { } finish('enviar falhou'); };
            x.send(b64);
          };
          next();
        }, function (e) { finish('abrir: ' + (e && e.message)); }, 'UTF-8'); // sem a codificação esta TV não lê ("Could not read")
      }, function (e) { finish('ficheiro: ' + (e && e.message)); }, 'r');
    } catch (e) { finish(e.message); }
  }
  function pumpDiskThumbs(ready) {
    if (thumbBusy || !ready || !usb) return;
    for (var id in ready) {
      if (!ready.hasOwnProperty(id)) continue;
      var l = itemById(id);
      if (!l || !l.disk || (diskThumbs[id] && diskThumbs[id].v === ready[id])) continue;
      saveDiskThumb(id, ready[id]);
      return;
    }
  }
  function saveDiskThumb(id, v) {
    thumbBusy = true;
    withFolder(function (dir) {
      try { dir.deleteFile(dir.fullPath + '/' + id + '.jpg', function () { }, function () { }); } catch (e) { }
      try {
        tizen.download.start(new tizen.DownloadRequest(server + '/diskthumbs/' + id + '.jpg', dir.fullPath, id + '.jpg'), {
          oncompleted: function (did, fullPath) {
            thumbBusy = false;
            diskThumbs[id] = { uri: 'file://' + fullPath + '?v=' + v, v: v };
            store.set('diskThumbs', diskThumbs);
            render();
          },
          onfailed: function (did, err) { thumbBusy = false; pcLog('imagem ' + id + ': ' + ((err && err.message) || 'falhou')); },
          oncanceled: function () { thumbBusy = false; }
        });
      } catch (e) { thumbBusy = false; pcLog('imagem ' + id + ': ' + e.message); }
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

  // ================= downloads: links de filmes que a TV descarrega para o disco USB =================
  // Os links chegam do Manager do PC (separador Downloads), já verificados: tamanho, tipo e, nos MKV com mais de
  // 2 GB, as partes (esta TV não grava ficheiros com 2 GB ou mais). O download é feito aqui, pela TV, para a pasta de
  // destino no disco (Movies/<pasta da app>), onde ficam também os ficheiros do download em curso:
  //   Filme.mkv.download (ou Filme.pt01.mkv.download…) e Filme.mysamsung-download.json (o estado, para retomar).
  // Só no fim, depois de verificado, o filme passa a Filme.mkv (ou Filme.pt01.mkv… + Filme.mysamsung-parts.json) e
  // aparece como card na pasta escolhida. As ações (pausar, retomar, apagar…) vêm do PC ou do comando, e o estado
  // vai para o PC (POST /api/downloads) — o PC mostra o mesmo que a TV.
  // TV desligada / sem rede: o que estava a descarregar recomeça sozinho quando a app voltar a abrir (a parte em
  // curso recomeça do início dela; as partes já completas ficam).
  var DL_SLOTS = 2, DL_MARGIN = 100 * 1048576;
  var dls = store.get('dls', []);
  var dlAck = store.get('dlAck', 0);
  var dlRun = {};              // id → { dlId, k, lastB, lastT, speed } — só nesta sessão
  var dlDirs = {};             // id → pasta de destino (File)
  var DL_ACTIVE = { active: 1, verifying: 1 };
  function dlFind(id) { for (var i = 0; i < dls.length; i++) if (dls[i].id === id) return dls[i]; return null; }
  function dlSaveNow() { store.set('dls', dls); }
  function dlTotal(j) { if (j.where === 'pc') return j.total || j.size; if (!j.parts) return j.size; var t = 0; j.parts.forEach(function (p) { t += p.to - p.from + 1; }); return t; }
  function dlGot(j) { return (j.got || 0) + (j.cur || 0); }
  function dlRemaining(j) { return Math.max(0, dlTotal(j) - dlGot(j)); }
  function dlNParts(j) { return j.parts ? j.parts.length : 1; }
  function dlTmp(j, k) { return j.file + (j.parts ? '.pt' + pad2(k + 1) : '') + '.' + j.ext + '.download'; }
  function dlJobFile(j) { return j.file + '.mysamsung-download.json'; }
  function dlSafe(s) { return String(s || '').replace(/[\\\/:*?"<>|\x00-\x1F]+/g, ' ').replace(/\s{2,}/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 80) || 'Pasta'; }

  // pasta Movies do disco (criada se não existir) e a subpasta da pasta da app escolhida
  function dlDir(j, ok, fail) {
    if (dlDirs[j.id]) { ok(dlDirs[j.id]); return; }
    if (!usb) { fail('Liga o disco USB à TV'); return; }
    try {
      tizen.filesystem.resolve(usb.label, function (root) {
        root.listFiles(function (top) {
          var movies = null;
          top.forEach(function (f) { if (f.isDirectory && DISK_FOLDER.test(f.name) && !movies) movies = f; });
          try { if (!movies) movies = root.createDirectory('Movies'); } catch (e) { fail('não consegui criar a pasta Movies (' + e.message + ')'); return; }
          var rel = movies.name, dir = movies;
          if (j.folderName) {
            var sub = dlSafe(j.folderName);
            try { dir = movies.resolve(sub); } catch (e) { try { dir = movies.createDirectory(sub); } catch (e2) { fail('não consegui criar a pasta ' + sub + ' (' + e2.message + ')'); return; } }
            rel += '/' + sub;
          }
          j.rel = rel;
          dlDirs[j.id] = dir;
          ok(dir);
        }, function (e) { fail('não consegui ver o disco (' + (e && e.message) + ')'); });
      }, function (e) { fail('não consegui abrir o disco (' + (e && e.message) + ')'); }, 'rw');
    } catch (e) { fail(e.message); }
  }
  function dlDel(dir, name, cb) {
    try { dir.deleteFile(dir.fullPath + '/' + name, function () { if (cb) cb(); }, function () { if (cb) cb(); }); }
    catch (e) { if (cb) cb(); }
  }
  function dlSize(path, cb) {
    try { tizen.filesystem.resolve(path, function (f) { cb(f.fileSize); }, function () { cb(-1); }, 'r'); } catch (e) { cb(-1); }
  }
  // escreve base64 num ficheiro: 'rw' na posição dada (por cima, sem cortar o resto) ou 'a' no fim
  function dlWrite(path, b64, mode, pos, cb) {
    try {
      tizen.filesystem.resolve(path, function (f) {
        f.openStream(mode, function (s) {
          var err = null;
          try { if (pos !== null) s.position = pos; s.writeBase64(b64); } catch (e) { err = e.message || String(e); }
          try { s.close(); } catch (e) { }
          cb(err);
        }, function (e) { cb('abrir: ' + (e && e.message)); }, 'UTF-8');
      }, function (e) { cb('ficheiro: ' + (e && e.message)); }, 'rw');
    } catch (e) { cb(e.message); }
  }
  function dlRead(path, pos, n, cb) {
    try {
      tizen.filesystem.resolve(path, function (f) {
        f.openStream('r', function (s) {
          var b = null;
          try { s.position = pos; b = s.readBytes(n); } catch (e) { }
          try { s.close(); } catch (e) { }
          cb(b);
        }, function () { cb(null); }, 'UTF-8');
      }, function () { cb(null); }, 'r');
    } catch (e) { cb(null); }
  }
  function dlBytesAre(b, arr) { if (!b || b.length < arr.length) return false; for (var i = 0; i < arr.length; i++) if (b[i] !== arr[i]) return false; return true; }
  var EBML_MAGIC = [0x1A, 0x45, 0xDF, 0xA3], CLUSTER_ID = [0x1F, 0x43, 0xB6, 0x75];

  // o estado de um download, também no disco ao lado dele (sem o que só interessa nesta sessão)
  function dlWriteJobFile(j) {
    var dir = dlDirs[j.id];
    if (!dir || j.state === 'done') return;
    var name = dlJobFile(j), f = null;
    try { f = dir.resolve(name); } catch (e) { try { f = dir.createFile(name); } catch (e2) { return; } }
    var copy = JSON.parse(JSON.stringify(j));
    copy.cur = 0; delete copy.dlId;
    f.openStream('w', function (s) { try { s.write(JSON.stringify(copy)); } catch (e) { } try { s.close(); } catch (e) { } }, function () { }, 'UTF-8');
  }

  var dlDirty = false, dlSaveTimer = null;
  // mudou algo: guarda, redesenha e manda ao PC já
  function dlChanged() {
    dlSaveNow();
    dlDirty = true;
    if (view === 'downloads' && mode !== 'player') dlRender(); else paintTabs();
    clearTimeout(dlSyncTimer); dlSyncTimer = setTimeout(dlSync, 60);
  }

  // ---------- motor ----------
  function dlPump() {
    if (!window.tizen || !tizen.download) return;
    var now = Date.now(), act = 0;
    dls.forEach(function (j) {
      if ((j.state === 'waiting' || j.state === 'nospace') && now >= (j.nextTry || 0)) { j.state = 'queued'; }
      if (DL_ACTIVE[j.state]) act++;
    });
    for (var i = 0; i < dls.length && act < DL_SLOTS; i++) if (dls[i].state === 'queued') { act++; dlStart(dls[i]); }
  }

  // espera e tenta outra vez (rede, disco desligado, servidor em baixo…)
  function dlWait(j, msg, ms) {
    dlStop(j);
    j.state = 'waiting'; j.error = msg; j.nextTry = Date.now() + ms; j.cur = 0;
    pcLog('download ' + j.id + ': ' + msg);
    dlChanged();
  }
  function dlFail(j, msg) {
    dlStop(j);
    j.state = 'failed'; j.error = msg; j.cur = 0;
    pcLog('download ' + j.id + ' falhou: ' + msg);
    dlChanged();
  }
  // para o pedido ao gestor de downloads (se houver)
  function dlStop(j) {
    var r = dlRun[j.id];
    delete dlRun[j.id];
    if (r && r.dlId) { r.dead = true; try { tizen.download.cancel(r.dlId); } catch (e) { } }
  }

  function dlStart(j) {
    j.state = 'active'; j.error = null; j.cur = 0;
    if (!usb) { dlWait(j, 'À espera do disco USB (liga-o à TV)', 30000); return; }
    // espaço: o que falta deste e dos outros que estão a descarregar
    var need = DL_MARGIN;
    dls.forEach(function (o) { if (o === j || DL_ACTIVE[o.state]) need += dlRemaining(o); });
    if (usb.total && usb.free < need) {
      j.state = 'nospace'; j.nextTry = Date.now() + 60000;
      j.error = 'Sem espaço no disco: faltam ' + fmtSize(need - usb.free) + ' (' + fmtSize(usb.free) + ' livres)';
      dlChanged();
      return;
    }
    dlChanged();
    dlDir(j, function (dir) { dlWriteJobFile(j); dlPart(j, dir); }, function (m) { dlWait(j, m, 30000); });
  }

  function dlPart(j, dir) {
    if (j.state !== 'active') return;
    var k = j.partsDone || 0;
    if (k >= dlNParts(j)) { dlFinish(j, dir); return; }
    var p = j.parts ? j.parts[k] : null, name = dlTmp(j, k);
    dlDel(dir, name, function () {
      if (j.state !== 'active') return;
      var run = { k: k, lastB: 0, lastT: Date.now(), speed: (dlRun[j.id] && dlRun[j.id].speed) || j.speed || 0 };
      dlRun[j.id] = run;
      try {
        var hdr = p ? { Range: 'bytes=' + p.from + '-' + p.to } : undefined;
        // espaços e acentos no link têm de ir escapados (o download da TV manda-os tal e qual)
        var safeUrl = j.url.replace(/[\s"<>`{}|\\^]/g, function (c) { return encodeURIComponent(c); }).replace(/[^\x00-\x7f]+/g, function (c) { return encodeURIComponent(c); });
        var req = new tizen.DownloadRequest(safeUrl, dir.fullPath, name, 'ALL', hdr);
        if (k === 0 || p) pcLog('download ' + j.id + ' → ' + dir.fullPath + '/' + name + (p ? ' (parte ' + (k + 1) + ' de ' + j.parts.length + ', ' + fmtSize(p.to - p.from + 1) + ')' : ' (' + fmtSize(j.size) + ')'));
        run.dlId = tizen.download.start(req, {
          onprogress: function (id, received) {
            if (run.dead || dlRun[j.id] !== run) return;
            j.cur = received;
            var now = Date.now(), dt = (now - run.lastT) / 1000;
            if (dt >= 1) {
              var inst = (received - run.lastB) / dt;
              run.speed = run.speed ? run.speed * 0.7 + inst * 0.3 : inst;
              j.speed = run.speed;
              run.lastB = received; run.lastT = now;
            }
            // o servidor ignorou o pedido de uma parte e manda o ficheiro todo
            if (p && received > p.to - p.from + 1 + 1048576) { dlFail(j, 'O servidor deixou de aceitar downloads por partes.'); return; }
            dlPaintSoon();
          },
          oncompleted: function (id, fullPath) {
            if (run.dead || dlRun[j.id] !== run) return;
            run.dlId = null;
            dlCheckPart(j, dir, k, fullPath);
          },
          onfailed: function (id, err) {
            if (run.dead || dlRun[j.id] !== run) return;
            run.dlId = null;
            var msg = (err && (err.message || err.name)) || 'erro';
            var http = /HTTP status:\s*(\d{3})/.exec(msg), code = http ? +http[1] : 0;
            if (!usb) { readUsb(); dlWait(j, 'O disco USB foi desligado', 30000); return; }
            if (code >= 400 && code < 500) {
              j.httpFails = (j.httpFails || 0) + 1;
              if (j.httpFails >= 3) {
                dlFail(j, code === 404 || code === 410 ? 'O ficheiro já não existe no servidor (o link pode ter expirado).'
                        : code === 403 || code === 401 ? 'O servidor recusou o acesso (o link pode ter expirado).'
                        : 'O servidor respondeu com erro ' + code + '.');
                return;
              }
            }
            readUsb(function () {
              if (usb && usb.total && usb.free < 50 * 1048576) { j.state = 'nospace'; j.nextTry = Date.now() + 60000; j.error = 'Sem espaço no disco'; j.cur = 0; delete dlRun[j.id]; dlChanged(); return; }
              // rede: tenta outra vez cada vez mais espaçado (5 s … 5 min)
              j.netFails = (j.netFails || 0) + 1;
              var wait = Math.min(300000, 5000 * Math.pow(2, Math.min(6, j.netFails - 1)));
              dlWait(j, 'Sem ligação ao servidor (' + msg + ') — tenta outra vez em ' + Math.round(wait / 1000) + ' s', wait);
            });
          },
          oncanceled: function () { }
        });
        j.dlId = run.dlId;
        dlSaveNow();
      } catch (e) { dlWait(j, 'Não foi possível começar (' + e.message + ')', 30000); }
    });
  }

  // uma parte (ou o ficheiro todo) chegou: confere o tamanho; numa parte de MKV, põe-lhe o cabeçalho e o índice
  function dlCheckPart(j, dir, k, path) {
    var p = j.parts ? j.parts[k] : null, want = p ? p.to - p.from + 1 : j.size;
    dlSize(path, function (sz) {
      if (j.state !== 'active') return;
      if (sz !== want) {
        if (p && sz === j.size) { dlFail(j, 'O servidor não aceitou o download por partes.'); return; }
        j.bad = (j.bad || 0) + 1;
        if (j.bad > 5) { dlFail(j, 'O download chega sempre incompleto (' + fmtSize(sz) + ' de ' + fmtSize(want) + ').'); return; }
        dlWait(j, 'Chegou incompleto (' + fmtSize(Math.max(0, sz)) + ' de ' + fmtSize(want) + ') — a repetir' + (p ? ' esta parte' : ''), 5000);
        return;
      }
      var done = function () {
        j.partsDone = k + 1; j.got = (j.got || 0) + want; j.cur = 0; j.netFails = 0; j.httpFails = 0;
        dlChanged();
        dlWriteJobFile(j);
        dlPart(j, dir);
      };
      if (!p) { done(); return; }
      // parte de um MKV: cabeçalho do filme por cima dos primeiros bytes, índice no fim
      dlWrite(path, p.head, 'rw', 0, function (err) {
        if (err) { dlWait(j, 'Não consegui escrever o cabeçalho da parte ' + (k + 1) + ' (' + err + ')', 15000); return; }
        dlWrite(path, p.cues, 'a', null, function (err2) {
          if (err2) { dlWait(j, 'Não consegui escrever o índice da parte ' + (k + 1) + ' (' + err2 + ')', 15000); return; }
          dlSize(path, function (sz2) {
            dlRead(path, 0, 4, function (b0) {
              dlRead(path, p.hl, 4, function (b1) {
                if (sz2 !== p.bytes || !dlBytesAre(b0, EBML_MAGIC) || !dlBytesAre(b1, CLUSTER_ID)) {
                  pcLog('download ' + j.id + ': parte ' + (k + 1) + ' não confere (' + sz2 + ' de ' + p.bytes + ')');
                  j.bad = (j.bad || 0) + 1;
                  if (j.bad > 5) { dlFail(j, 'A parte ' + (k + 1) + ' fica sempre danificada.'); return; }
                  dlWait(j, 'A parte ' + (k + 1) + ' ficou danificada — a repetir', 5000);
                  return;
                }
                done();
              });
            });
          });
        });
      });
    });
  }

  // tudo descarregado: nomes finais, verificação do filme e passa a card na pasta escolhida
  function dlFinish(j, dir) {
    j.state = 'verifying'; j.error = null; j.cur = 0;
    dlChanged();
    var n = dlNParts(j);
    dir.listFiles(function (list) {
      var taken = {};
      list.forEach(function (f) { taken[f.name.toLowerCase()] = true; });
      // um filme com o mesmo nome já na pasta: "Filme (2)"
      var stem = j.file, finalNames;
      function names(s) {
        var out = [];
        for (var k = 0; k < n; k++) out.push(s + (j.parts ? '.pt' + pad2(k + 1) : '') + '.' + j.ext);
        return out;
      }
      for (var t = 2; ; t++) {
        finalNames = names(stem);
        // também não pode ter o nome de um filme já lá (inteiro ou em partes: o nome do filme em partes é Filme.ext)
        var clash = finalNames.some(function (x) { return taken[x.toLowerCase()]; }) || (j.parts && taken[(stem + '.' + j.ext).toLowerCase()]) ||
                    taken[(stem + '.mysamsung-parts.json').toLowerCase()];
        if (!clash) break;
        stem = j.file + ' (' + t + ')';
      }
      var manifest = j.parts ? {
        v: 1, title: j.title, file: stem + '.' + j.ext, dur: j.dur || 0, size: 0, url: j.url,
        parts: j.parts.map(function (p, k) { return { file: finalNames[k], bytes: p.bytes, start: p.start, dur: p.dur }; })
      } : null;
      if (manifest) manifest.parts.forEach(function (x) { manifest.size += x.bytes; });

      // 1) com partes: primeiro o ficheiro que as junta (senão a pasta Movies mostrava-as por um instante como filmes)
      var writeManifest = function (cb) {
        if (!manifest) { cb(null); return; }
        var mf = null, mname = stem + '.mysamsung-parts.json';
        try { mf = dir.resolve(mname); } catch (e) { try { mf = dir.createFile(mname); } catch (e2) { cb(e2.message); return; } }
        mf.openStream('w', function (s) {
          var err = null;
          try { s.write(JSON.stringify(manifest)); } catch (e) { err = e.message; }
          try { s.close(); } catch (e) { }
          cb(err);
        }, function (e) { cb(e && e.message); }, 'UTF-8');
      };
      // 2) os ficheiros .download passam aos nomes finais
      var k = 0;
      var renameNext = function () {
        if (k >= n) { verify(); return; }
        var from = dir.fullPath + '/' + dlTmp(j, k), to = dir.fullPath + '/' + finalNames[k];
        k++;
        try { dir.moveTo(from, to, false, renameNext, function (e) { dlFail(j, 'Não consegui dar o nome final ao ficheiro (' + (e && e.message) + ')'); }); }
        catch (e) { dlFail(j, 'Não consegui dar o nome final ao ficheiro (' + e.message + ')'); }
      };
      // 3) integridade: tamanho e início de cada ficheiro, e o filme lê-se (duração no cabeçalho)
      var verify = function () {
        var first = dir.fullPath + '/' + finalNames[0], i = 0, total = 0;
        var nextSize = function () {
          if (i >= n) { content(); return; }
          var want = j.parts ? j.parts[i].bytes : j.size, path = dir.fullPath + '/' + finalNames[i];
          i++;
          dlSize(path, function (sz) {
            if (sz !== want) { broken('o ficheiro ' + finalNames[i - 1] + ' tem ' + fmtSize(sz) + ' em vez de ' + fmtSize(want)); return; }
            total += sz;
            nextSize();
          });
        };
        var content = function () {
          dlRead(first, 0, 12, function (b) {
            var c = j.container || j.ext;
            var okMagic = c === 'mkv' || c === 'webm' ? dlBytesAre(b, EBML_MAGIC)
                        : c === 'mp4' ? b && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70
                        : c === 'ts' ? b && b[0] === 0x47
                        : c === 'avi' ? b && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 : !!b;
            if (!okMagic) { broken('o início do ficheiro não é de um ' + String(c).toUpperCase()); return; }
            if (!/^(mkv|webm|mp4)$/.test(c) || !window.Mkv || !Mkv.duration) { finished(); return; }
            Mkv.duration(first, function (sec) {
              if (!(sec > 0)) { broken('não consegui ler a duração do filme'); return; }
              if (j.dur > 0 && Math.abs(sec - j.dur) > 5) { broken('a duração não confere (' + Math.round(sec) + ' s em vez de ' + Math.round(j.dur) + ' s)'); return; }
              finished();
            });
          });
        };
        nextSize();
      };
      var broken = function (why) {
        pcLog('download ' + j.id + ': verificação falhou — ' + why);
        dlFail(j, 'O filme descarregado está danificado (' + why + '). Tenta outra vez.');
        j.partsDone = 0; j.got = 0; dlSaveNow();
        finalNames.forEach(function (x) { dlDel(dir, x); });
        if (manifest) dlDel(dir, stem + '.mysamsung-parts.json');
      };
      var finished = function () {
        var id = hashId(j.rel + '/' + stem + '.' + j.ext);
        dlDel(dir, dlJobFile(j));
        j.state = 'done'; j.doneAt = Date.now(); j.final = stem + '.' + j.ext; j.movieId = id; j.speed = 0;
        j.got = dlTotal(j); j.cur = 0;
        // o cabeçalho e o índice das partes já não são precisos (poupa espaço na TV)
        if (j.parts) j.parts = j.parts.map(function (p) { return { from: p.from, to: p.to, bytes: p.bytes }; });
        delete dlDirs[j.id];
        if (j.folder && folderById(j.folder)) changeLib(function (L) { L.folderOf[id] = j.folder; });
        pcLog('download ' + j.id + ' concluído: ' + j.rel + '/' + j.final + (j.parts ? ' (' + n + ' partes)' : ''));
        dlChanged();
        readUsb();
        scanDisks();
        if (mode !== 'player' && !(j.folder && isLocked(folderById(j.folder)))) toast('Download concluído: ' + j.title);
        dlPump();
      };
      writeManifest(function (err) {
        if (err) { dlFail(j, 'Não consegui gravar o ficheiro das partes (' + err + ')'); return; }
        renameNext();
      });
    }, function (e) { dlWait(j, 'Não consegui ver a pasta de destino (' + (e && e.message) + ')', 15000); });
  }

  // ---------- ações (do comando ou do PC) ----------
  function dlPause(j) {
    if (!j || j.state === 'done' || j.state === 'failed' || j.state === 'paused') return;
    var r = dlRun[j.id];
    // o gestor de downloads pausa sem perder o que já veio; se não der, recomeça esta parte ao retomar
    if (r && r.dlId) { try { tizen.download.pause(r.dlId); r.paused = true; } catch (e) { dlStop(j); j.cur = 0; } }
    j.state = 'paused'; j.speed = 0;
    dlChanged();
    dlPump();
  }
  function dlResume(j) {
    if (!j || j.state !== 'paused') return;
    var r = dlRun[j.id];
    if (r && r.dlId && r.paused) {
      try { tizen.download.resume(r.dlId); r.paused = false; j.state = 'active'; r.lastT = Date.now(); r.lastB = j.cur || 0; dlChanged(); return; }
      catch (e) { dlStop(j); j.cur = 0; }
    }
    j.state = 'queued'; j.error = null;
    dlChanged();
    dlPump();
  }
  function dlRetry(j) {
    if (!j || (j.state !== 'failed' && j.state !== 'waiting' && j.state !== 'nospace')) return;
    j.httpFails = 0; j.netFails = 0; j.bad = 0; j.nextTry = 0;
    j.state = 'queued'; j.error = null;
    dlChanged();
    dlPump();
  }
  // apagar: o download em curso pára e o que já veio sai do disco; um concluído só sai da lista (o filme fica)
  function dlDelete(j) {
    if (!j) return;
    dlStop(j);
    dls = dls.filter(function (x) { return x !== j; });
    if (j.state !== 'done') {
      var clean = function (dir) {
        for (var k = 0; k < dlNParts(j); k++) dlDel(dir, dlTmp(j, k));
        dlDel(dir, dlJobFile(j));
        setTimeout(readUsb, 1500);
      };
      if (dlDirs[j.id]) clean(dlDirs[j.id]); else if (usb) dlDir(j, clean, function () { });
    }
    delete dlDirs[j.id];
    dlChanged();
    dlPump();
  }
  function dlPauseAll() { dls.forEach(function (j) { if (j.state !== 'done' && j.state !== 'failed') dlPause(j); }); }
  function dlResumeAll() { dls.forEach(function (j) { if (j.state === 'paused') dlResume(j); }); }
  function dlClearDone() { dls = dls.filter(function (j) { return j.state !== 'done'; }); dlChanged(); }

  // um link novo vindo do PC
  function dlAdd(o) {
    if (!o || !o.id || !o.url || dlFind(o.id)) return;
    var j = {
      id: String(o.id), url: String(o.url), title: String(o.title || o.file || 'Filme'), file: dlSafe(o.file || o.title || 'Filme'),
      ext: String(o.ext || 'mkv').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mkv', container: o.container || o.ext,
      size: +o.size || 0, dur: +o.dur || 0, folder: o.folder || null, folderName: o.folderName || null,
      parts: o.parts && o.parts.length ? o.parts : null, origin: o.origin || null, added: Date.now(), state: 'queued', partsDone: 0, got: 0, cur: 0
    };
    dls.push(j);
    pcLog('download novo ' + j.id + ': ' + j.title + ' (' + fmtSize(j.size) + (j.parts ? ', ' + j.parts.length + ' partes' : '') + ') → ' + (j.folderName || 'início'));
    dlChanged();
    dlPump();
  }

  function dlCommand(c) {
    var j = c.id ? dlFind(c.id) : null;
    switch (c.a) {
      case 'add': dlAdd(c.job); break;
      case 'pause': dlPause(j); break;
      case 'resume': dlResume(j); break;
      case 'retry': dlRetry(j); break;
      case 'delete': dlDelete(j); break;
      case 'pauseall': dlPauseAll(); break;
      case 'resumeall': dlResumeAll(); break;
      case 'clear': dlClearDone(); break;
    }
  }

  // ---------- estado para o PC (e comandos de lá) ----------
  var dlSyncing = false, dlSyncTimer = null, dlLastBody = '', dlLastSent = 0;
  function dlSlim(j) {
    var st = j.state, r = dlRun[j.id];
    return { id: j.id, title: j.title, file: j.file, ext: j.ext, folder: j.folder, folderName: j.folderName, size: j.size,
             total: dlTotal(j), got: dlGot(j), state: st, error: j.error || null, speed: st === 'active' ? Math.round(j.speed || 0) : 0,
             parts: dlNParts(j), partsDone: j.partsDone || 0, added: j.added, doneAt: j.doneAt || null, final: j.final || null,
             movieId: j.movieId || null, origin: j.origin || null, retryIn: j.nextTry && (st === 'waiting' || st === 'nospace') ? Math.max(0, Math.round((j.nextTry - Date.now()) / 1000)) : null,
             nativePause: !!(r && r.paused) };
  }
  function dlSync() {
    clearTimeout(dlSyncTimer);
    var busy = dls.some(function (j) { return DL_ACTIVE[j.state]; }) || dlPc.some(function (j) { return j.state === 'active'; });
    var again = function () { dlSyncTimer = setTimeout(dlSync, busy ? 1000 : 3000); };
    if (!online || dlSyncing) { again(); return; }
    var sentPc = dlPcQueue.slice();
    var body = JSON.stringify({ ack: dlAck, drive: usb ? usb.label : null, free: usb ? usb.free : null, jobs: dls.map(dlSlim), pcCmds: sentPc });
    // sem mudanças: só de 3 em 3 s (o PC também recebe os comandos na resposta)
    if (body === dlLastBody && Date.now() - dlLastSent < 3000) { again(); return; }
    dlSyncing = true;
    var x = new XMLHttpRequest(), fin = false;
    var end = function () {
      if (fin) return; fin = true; dlSyncing = false;
      // sem resposta do PC há 15 s: os downloads do PC ficam com o último estado conhecido
      if (Date.now() - dlPcLastOk > 15000 && !dlPcStale && dlPc.length) { dlPcStale = true; dlPaintSoon(); paintTabs(); }
      again();
    };
    x.open('POST', server + '/api/downloads', true);
    x.timeout = 8000;
    x.setRequestHeader('Content-Type', 'text/plain;charset=UTF-8');
    x.onload = function () {
      if (x.status === 200) {
        dlLastBody = body; dlLastSent = Date.now();
        var d = null;
        try { d = JSON.parse(x.responseText); } catch (e) { }
        var max = dlAck;
        // downloads feitos pelo PC: o estado vem do PC; os botões carregados aqui já foram entregues
        dlPcQueue.splice(0, sentPc.length);
        dlPcLastOk = Date.now(); dlPcStale = false;
        var pcNew = (d && d.pc) || [];
        if (JSON.stringify(pcNew) !== JSON.stringify(dlPc)) { dlPc = pcNew; if (dlPcQueue.length) dlPcOptimistic(); dlPaintSoon(); paintTabs(); }
        ((d && d.cmds) || []).forEach(function (c) {
          if (!(c.seq > dlAck)) return;
          if (c.seq > max) max = c.seq;
          try { dlCommand(c); } catch (e) { pcLog('download ' + c.a + ': ' + e.message); }
        });
        if (max !== dlAck) { dlAck = max; store.set('dlAck', dlAck); dlLastBody = ''; }
      }
      end();
    };
    x.onerror = x.ontimeout = end;
    try { x.send(body); } catch (e) { end(); }
  }

  // um download que a app perdeu (reinstalada, outra TV) mas que deixou o estado no disco: volta à lista
  function dlAdopt(f) {
    f.readAsText(function (t) {
      var j = null;
      try { j = JSON.parse(t); } catch (e) { }
      if (!j || !j.id || !j.url || dlFind(j.id) || j.state === 'done') return;
      j.state = j.state === 'paused' ? 'paused' : 'queued'; j.cur = 0;
      dls.push(j);
      pcLog('download retomado a partir do disco: ' + j.title);
      dlChanged();
      dlPump();
    }, function () { }, 'UTF-8');
  }

  // ao abrir a app: o que estava a descarregar (TV desligada, sem rede, app fechada) recomeça sozinho
  function dlBoot() {
    dls.forEach(function (j) {
      if (j.dlId) { try { tizen.download.cancel(j.dlId); } catch (e) { } j.dlId = null; }
      if (DL_ACTIVE[j.state] || j.state === 'waiting' || j.state === 'nospace') { j.state = 'queued'; j.nextTry = 0; }
      j.cur = 0; j.speed = 0;
    });
    dlSaveNow();
    setInterval(function () { dlPump(); if (view === 'downloads' && mode !== 'player') dlPaintSoon(); }, 2000);
    dlSync();
  }

  // ---------- separadores Vídeos · Downloads ----------
  var view = 'videos', tabsFocused = false;
  // downloads feitos pelo PC (o PC manda-os na resposta ao /api/downloads; os botões daqui vão em pcCmds)
  var dlPc = [], dlPcStale = false, dlPcQueue = [], dlPcLastOk = 0, dlItems = [];
  function dlRows() {
    var ids = {};
    dls.forEach(function (j) { ids[j.id] = 1; });
    return dls.concat(dlPc.filter(function (p) { return !ids[p.id]; }));
  }
  // aplica já cá os botões ainda não entregues ao PC (para o ecrã não voltar atrás)
  function dlPcOptimistic() {
    dlPcQueue.forEach(function (c) {
      dlPc = dlPc.filter(function (j) { return !(c.a === 'delete' && j.id === c.id); });
      dlPc.forEach(function (j) {
        if (c.id && j.id !== c.id) return;
        if ((c.a === 'pause' || c.a === 'pauseall') && /^(queued|active|waiting|nospace)$/.test(j.state)) { j.state = 'paused'; j.speed = 0; }
        else if ((c.a === 'resume' || c.a === 'resumeall') && j.state === 'paused') j.state = 'queued';
        else if (c.a === 'retry' && /^(failed|waiting|nospace)$/.test(j.state)) { j.state = 'queued'; j.error = null; }
      });
    });
  }
  function dlPcCmd(a, id) {
    dlPcQueue.push(id ? { a: a, id: id } : { a: a });
    dlPcOptimistic();
    dlRender(); paintTabs();
    clearTimeout(dlSyncTimer); dlSyncTimer = setTimeout(dlSync, 60);
  }
  function dlBusyCount() { var n = 0; dlRows().forEach(function (j) { if (j.state !== 'done' && j.state !== 'failed') n++; }); return n; }
  function paintTabs() {
    var n = dlBusyCount();
    $('tabVideos').className = 'tab' + (view === 'videos' ? ' on' : '') + (tabsFocused && view === 'videos' ? ' focus' : '');
    $('tabDl').className = 'tab' + (view === 'downloads' ? ' on' : '') + (tabsFocused && view === 'downloads' ? ' focus' : '');
    $('tabDlN').textContent = n ? String(n) : '';
    $('tabDlN').className = n ? 'tabn' : 'tabn hidden';
  }
  function setView(v) {
    if (view === v) return;
    view = v;
    $('main').className = v === 'downloads' ? 'dl-mode' : '';
    $('usbBox').style.display = '';
    if (v === 'downloads') { dlFocus = { row: -1, col: 0 }; dlRender(); }
    else render();
    paintTabs();
  }

  // ---------- ecrã dos downloads ----------
  var dlFocus = { row: -1, col: 0 }, dlPaintTimer = null;
  var DL_TOOLBAR = [{ id: 'pauseall', text: 'Pausar todos' }, { id: 'resumeall', text: 'Retomar todos' }, { id: 'clear', text: 'Limpar concluídos' }];
  function fmtSpeed(b) { return b >= 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB/s' : Math.max(1, Math.round(b / 1024)) + ' KB/s'; }
  function fmtEta(sec) {
    if (!(sec > 0) || !isFinite(sec)) return '';
    if (sec < 60) return 'falta menos de 1 min';
    var m = Math.round(sec / 60);
    return m < 60 ? 'faltam ' + m + ' min' : 'faltam ' + Math.floor(m / 60) + ' h ' + (m % 60 < 10 ? '0' : '') + (m % 60) + ' min';
  }
  function dlWhere(j) { return j.folderName ? 'Pasta «' + j.folderName + '»' : 'Início'; }
  // texto do estado, e "x de y · velocidade · tempo que falta"
  function dlStateText(j) {
    if (j.where === 'pc') {
      if (dlPcStale && /^(queued|active|waiting|verifying|ready)$/.test(j.state)) return { t: 'PC desligado ou Manager fechado — continua quando o Manager abrir', c: 'warn' };
      switch (j.state) {
        case 'active': return { t: 'A descarregar no PC', c: '' };
        case 'queued': return { t: 'Na fila do PC', c: '' };
        case 'paused': return { t: 'Em pausa (no PC)', c: 'warn' };
        case 'waiting': return { t: (j.error || 'À espera') + (j.retryIn ? ' · ' + j.retryIn + ' s' : ''), c: 'warn' };
        case 'nospace': return { t: j.error || 'Sem espaço no disco do PC', c: 'err' };
        case 'verifying': return { t: 'A verificar o filme no PC…', c: '' };
        case 'ready': return { t: j.error || 'Descarregado no PC — a passar para a TV', c: '' };
        case 'failed': return { t: 'Falhou: ' + (j.error || 'erro'), c: 'err' };
      }
      return { t: j.state, c: '' };
    }
    var part = j.parts && j.parts.length > 1 ? ' · parte ' + Math.min(j.parts.length, (j.partsDone || 0) + 1) + ' de ' + j.parts.length : '';
    switch (j.state) {
      case 'active': return { t: (j.origin === 'pc' ? 'A copiar do PC' : 'A descarregar') + part, c: '' };
      case 'queued': return { t: 'Na fila', c: '' };
      case 'paused': return { t: 'Em pausa', c: 'warn' };
      case 'waiting': return { t: (j.error || 'À espera') + (j.nextTry ? ' · ' + Math.max(0, Math.round((j.nextTry - Date.now()) / 1000)) + ' s' : ''), c: 'warn' };
      case 'nospace': return { t: j.error || 'Sem espaço no disco', c: 'err' };
      case 'verifying': return { t: 'A verificar o filme…', c: '' };
      case 'done': return { t: 'Concluído · ' + dlWhere(j), c: 'ok' };
      case 'failed': return { t: 'Falhou: ' + (j.error || 'erro'), c: 'err' };
    }
    return { t: '', c: '' };
  }
  function dlNums(j) {
    var tot = dlTotal(j), got = Math.min(tot, dlGot(j)), pct = tot ? Math.floor(got / tot * 100) : 0;
    if (j.state === 'done') return fmtSize(tot);
    var s = fmtSize(got) + ' de ' + fmtSize(tot) + ' · ' + pct + '%';
    if (j.state === 'active' && j.speed > 0 && !(j.where === 'pc' && dlPcStale)) s += ' · ' + fmtSpeed(j.speed) + ' · ' + fmtEta((tot - got) / j.speed);
    return s;
  }
  function dlButtons(j) {
    var b = [];
    if (j.where === 'pc' && /^(verifying|ready)$/.test(j.state)) return b;
    if (j.state === 'done') { b.push({ id: 'play', text: 'Ver' }); b.push({ id: 'remove', text: 'Tirar da lista' }); return b; }
    if (j.state === 'paused') b.push({ id: 'resume', text: 'Retomar' });
    else if (j.state === 'failed') b.push({ id: 'retry', text: 'Tentar outra vez' });
    else if (j.state !== 'verifying') b.push({ id: 'pause', text: 'Pausar' });
    if ((j.state === 'waiting' || j.state === 'nospace')) b.push({ id: 'retry', text: 'Tentar já' });
    if (j.state !== 'verifying') b.push({ id: 'delete', text: 'Apagar', danger: true });
    return b;
  }
  function dlRender() {
    if (view !== 'downloads') return;
    dlItems = dlRows();
    var html = '<div class="dlbar">';
    DL_TOOLBAR.forEach(function (t, i) { html += '<div class="tbtn" id="dlt' + i + '"><span>' + esc(t.text) + '</span></div>'; });
    html += '<div class="dlsum" id="dlSum"></div></div>';
    if (!dlItems.length) {
      html += '<div class="dlempty"><div class="empty-icon">⬇</div><h2>Sem downloads</h2>' +
              '<p>No <b>mysamsung Manager</b> do PC, abre o separador <b>Downloads</b>, cola os links dos filmes e escolhe a pasta.<br>' +
              'A TV descarrega-os para o disco USB — mesmo com o PC desligado — e cada filme aparece na pasta quando estiver completo.</p></div>';
    }
    html += '<div class="dllist" id="dlList">';
    dlItems.forEach(function (j, i) {
      var st = dlStateText(j), btns = dlButtons(j);
      html += '<div class="dlrow' + (j.state === 'done' ? ' done' : '') + '" id="dlr' + i + '">' +
        '<div class="dlicon">' + (j.state === 'done' ? '✓' : '⬇') + '</div>' +
        '<div class="dlmain"><div class="dltitle">' + esc(j.title) + '</div>' +
          '<div class="dlsub">' + esc((j.where === 'pc' || j.origin === 'pc' ? 'Descarregado pelo PC · ' : 'Descarregado pela TV · ') + dlWhere(j) + ' · ' + j.file + '.' + j.ext) + '</div>' +
          '<div class="dlstate ' + st.c + '" id="dls' + i + '">' + esc(st.t) + '</div>' +
          (j.state !== 'done' ? '<div class="pbar"><div class="pfill" id="dlp' + i + '"></div></div>' : '') +
          '<div class="dlnums" id="dln' + i + '">' + esc(dlNums(j)) + '</div></div>' +
        '<div class="dlbtns">';
      btns.forEach(function (b, c) { html += '<div class="tbtn' + (b.danger ? ' danger' : '') + '" id="dlb' + i + '_' + c + '"><span>' + esc(b.text) + '</span></div>'; });
      html += '</div></div>';
    });
    html += '</div>';
    $('dlView').innerHTML = html;
    dlPaintRows();
    dlHints();
    dlPaintFocus();
  }
  function dlPaintSoon() {
    if (dlPaintTimer || view !== 'downloads' || mode === 'player') return;
    dlPaintTimer = setTimeout(function () { dlPaintTimer = null; dlPaintRows(); }, 400);
  }
  // só os números e as barras (o progresso muda muitas vezes por segundo)
  function dlPaintRows() {
    if (view !== 'downloads') return;
    var ids = function (l) { return l.map(function (j) { return j.id; }).join(); };
    var rows = dlRows();
    if (ids(rows) !== ids(dlItems)) { dlRender(); return; }
    dlItems = rows;
    var speed = 0, act = 0;
    for (var i = 0; i < dlItems.length; i++) {
      var j = dlItems[i], p = $('dlp' + i), n = $('dln' + i), s = $('dls' + i);
      if (!$('dlr' + i)) { dlRender(); return; }
      var tot = dlTotal(j);
      if (p) p.style.width = (tot ? Math.min(100, dlGot(j) / tot * 100) : 0).toFixed(1) + '%';
      if (n) n.textContent = dlNums(j);
      if (s) { var st = dlStateText(j); s.textContent = st.t; s.className = 'dlstate ' + st.c; }
      if (j.state === 'active') { act++; speed += j.speed || 0; }
    }
    if ($('dlr' + dlItems.length)) { dlRender(); return; }
    var sum = $('dlSum');
    if (sum) sum.textContent = (act ? act + ' a descarregar · ' + fmtSpeed(speed) + ' · ' : '') + (usb && usb.total ? 'disco: ' + fmtSize(usb.free) + ' livres' : usb ? '' : 'sem disco USB');
  }
  function dlHints() {
    $('hints').innerHTML = '<span><b>OK</b> escolher</span><span><b class="red">●</b> apagar</span><span><b>▶</b> pausar / retomar</span><span><b>Voltar</b> vídeos</span>';
  }
  function dlPaintFocus() {
    var els = document.querySelectorAll('#dlView .tbtn, #dlView .dlrow');
    for (var i = 0; i < els.length; i++) els[i].classList.remove('focus');
    if (tabsFocused) return;
    if (dlFocus.row >= dlItems.length) dlFocus.row = dlItems.length - 1;
    if (dlFocus.row < 0) {
      dlFocus.row = -1;
      dlFocus.col = Math.min(dlFocus.col, DL_TOOLBAR.length - 1);
      var t = $('dlt' + dlFocus.col); if (t) t.classList.add('focus');
      $('dlList') && ($('dlList').style.transform = 'translateY(0px)');
      return;
    }
    var btns = dlButtons(dlItems[dlFocus.row]);
    dlFocus.col = Math.max(0, Math.min(dlFocus.col, btns.length - 1));
    var r = $('dlr' + dlFocus.row), b = $('dlb' + dlFocus.row + '_' + dlFocus.col);
    if (r) r.classList.add('focus');
    if (b) b.classList.add('focus');
    // a linha com o foco fica à vista
    var list = $('dlList');
    if (r && list) { var rowH = r.offsetHeight + 14, vis = Math.max(1, Math.floor(700 / rowH)); list.style.transform = 'translateY(' + (-Math.max(0, dlFocus.row - vis + 1) * rowH) + 'px)'; }
  }
  function dlDo(j, id) {
    if (!j) return;
    if (j.where === 'pc') {
      if (id === 'delete')
        askConfirm('Apagar este download?', j.title + ' — o download pára no PC e o que já veio (' + fmtSize(dlGot(j)) + ') é apagado.', 'Apagar', function () {
          dlPcCmd('delete', j.id); toast('Download apagado: ' + j.title);
        });
      else dlPcCmd(id, j.id);
      return;
    }
    if (id === 'pause') dlPause(j);
    else if (id === 'resume') dlResume(j);
    else if (id === 'retry') dlRetry(j);
    else if (id === 'remove') dlDelete(j);
    else if (id === 'play') {
      var l = j.movieId && itemById(j.movieId);
      if (!l) { toast('O filme ainda não aparece no disco — espera uns segundos.'); scanDisks(); return; }
      var f = l.disk && folderIdOf(l.id), fo = f && folderById(f);
      if (fo && isLocked(fo)) { verifyPin(fo, function () { openLink(l); }); return; }
      openLink(l);
    }
    else if (id === 'delete') {
      askConfirm('Apagar este download?', j.title + ' — o download pára e o que já foi descarregado (' + fmtSize(dlGot(j)) + ') é apagado do disco.', 'Apagar', function () {
        dlDelete(j);
        toast('Download apagado: ' + j.title);
      });
    }
  }
  function dlToolbar(id) {
    if (id === 'pauseall') { dlPauseAll(); if (dlPc.length) dlPcCmd('pauseall'); toast('Downloads em pausa.'); }
    else if (id === 'resumeall') { dlResumeAll(); if (dlPc.length) dlPcCmd('resumeall'); toast('Downloads retomados.'); }
    else if (id === 'clear') { var n = dlItems.filter(function (j) { return j.state === 'done'; }).length; dlClearDone(); toast(n ? 'Lista limpa (os filmes ficam no disco).' : 'Não há downloads concluídos.'); }
  }
  function dlKey(k) {
    var f = dlFocus;
    if (k === KEY.UP) { if (f.row >= 0) f.row--; else { tabsFocused = true; paintTabs(); } }
    else if (k === KEY.DOWN) { if (f.row < dlItems.length - 1) { f.row++; if (f.row === 0) f.col = 0; } }
    else if (k === KEY.LEFT) { if (f.col > 0) f.col--; }
    else if (k === KEY.RIGHT) { var max = f.row < 0 ? DL_TOOLBAR.length - 1 : dlButtons(dlItems[f.row]).length - 1; if (f.col < max) f.col++; }
    else if (k === KEY.ENTER) {
      if (f.row < 0) dlToolbar(DL_TOOLBAR[f.col].id);
      else { var b = dlButtons(dlItems[f.row])[f.col]; if (b) dlDo(dlItems[f.row], b.id); }
      return;
    }
    else if (k === KEY.RED) { if (f.row >= 0 && dlItems[f.row].state !== 'verifying') dlDo(dlItems[f.row], dlItems[f.row].state === 'done' ? 'remove' : 'delete'); return; }
    else if (k === KEY.PLAY || k === KEY.PLAYPAUSE || k === KEY.PAUSE) {
      var j = f.row >= 0 && dlItems[f.row];
      if (j) dlDo(j, j.state === 'paused' ? 'resume' : j.state === 'failed' ? 'retry' : 'pause');
      return;
    }
    else if (k === KEY.BACK) { setView('videos'); return; }
    dlPaintFocus();
  }
  function tabsKey(k) {
    if (k === KEY.LEFT && view !== 'videos') setView('videos');
    else if (k === KEY.RIGHT && view !== 'downloads') setView('downloads');
    else if (k === KEY.DOWN || k === KEY.ENTER) { tabsFocused = false; paintTabs(); if (view === 'downloads') { dlFocus.row = -1; dlPaintFocus(); } else { focus.part = 'bar'; paintFocus(); } return; }
    else if (k === KEY.BACK) { if (view === 'downloads') setView('videos'); else { try { tizen.application.getCurrentApplication().exit(); } catch (x) { } } return; }
    paintTabs();
    if (view === 'downloads') dlPaintFocus(); else paintFocus();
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

  // ícones (linhas, como o do lixo)
  function svg(d, w) { return '<svg viewBox="0 0 24 24" width="' + (w || 26) + '" height="' + (w || 26) + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg>'; }
  var FOLDER_D = '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.2l2 2.2h8.8A1.5 1.5 0 0 1 21 9.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>';
  var ICON = {
    folder: svg(FOLDER_D, 72),
    lock: svg('<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>', 30),
    newFolder: svg(FOLDER_D + '<path d="M12 11.5v5"/><path d="M9.5 14h5"/>'),
    back: svg('<path d="M15 5l-7 7 7 7"/>'),
    gear: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>'),
    selAll: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M8 12.2l2.8 2.8L16.5 9"/>'),
    selNone: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7"/>'),
    loop: svg('<path d="M17 2.5l3 3-3 3"/><path d="M4 11V9.5a4 4 0 0 1 4-4h12"/><path d="M7 21.5l-3-3 3-3"/><path d="M20 13v1.5a4 4 0 0 1-4 4H4"/>'),
    move: svg(FOLDER_D + '<path d="M9 14h6"/><path d="M12.5 11.5L15 14l-2.5 2.5"/>'),
    out: svg(FOLDER_D + '<path d="M15 14H9"/><path d="M11.5 11.5L9 14l2.5 2.5"/>', 22),
    list: svg('<path d="M4 6h11M4 11h11M4 16h7"/><path d="M15.5 14.5v6l5-3z"/>'),
    listBig: svg('<path d="M4 6h11M4 11h11M4 16h7"/><path d="M15.5 14.5v6l5-3z"/>', 72),
    box: svg('<rect x="4" y="4" width="16" height="16" rx="3.5"/>', 22),
    boxOn: svg('<rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M8 12.2l2.8 2.8L16.5 9"/>', 22),
    check: svg('<path d="M6 12.5l4 4L18 8"/>', 22)
  };

  // barra de ações por cima da grelha (muda com o sítio e a seleção)
  var barList = [];
  function barButtons() {
    var b = [];
    if (openFolder) {
      b.push({ id: 'back', icon: ICON.back, text: 'Voltar' });
      b.push({ id: 'opts', icon: ICON.gear, text: 'Opções da pasta' });
    } else b.push({ id: 'new', icon: ICON.newFolder, text: 'Nova pasta' });
    b.push({ id: 'newpl', icon: ICON.list, text: 'Nova playlist' });
    if (shownVideos().length) b.push(allSelected() ? { id: 'none', icon: ICON.selNone, text: 'Retirar seleção' } : { id: 'all', icon: ICON.selAll, text: 'Selecionar todos' });
    var n = selCount();
    if (n) {
      // reproduzir os selecionados = criar uma playlist com eles ("Playlist N") e dá-la em loop
      b.push({ id: 'loop', icon: ICON.loop, text: 'Reproduzir em loop (' + n + ')', primary: true });
      if (playlistsHere().length) b.push({ id: 'addpl', icon: ICON.list, text: 'Juntar a playlist' });
      b.push({ id: 'move', icon: ICON.move, text: 'Mover para pasta' });
    }
    return b;
  }
  function renderBar() {
    barList = barButtons();
    var html = '';
    for (var j = 0; j < barList.length; j++)
      html += '<div class="tbtn' + (barList[j].primary ? ' primary' : '') + '" id="b' + j + '">' + barList[j].icon + '<span>' + esc(barList[j].text) + '</span></div>';
    var f = openFolder && folderById(openFolder);
    if (f) {
      // dentro da pasta: espaço que ocupa e duração total dos vídeos
      var st = folderStats();
      var info = st.n === 1 ? '1 vídeo' : st.n + ' vídeos';
      if (st.n) info += ' · ' + (fmtSize(st.bytes) || '0 MB') + ' · ' + (st.secs ? fmtLong(st.secs) : '—') +
                        (st.unknown && st.secs ? ' (sem a duração de ' + st.unknown + ')' : '');
      html += '<div class="crumb">' + (isLocked(f) ? ICON.lock : ICON.folder) + '<span class="cname">' + esc(f.name) + '</span>' +
              '<span class="cinfo">' + esc(info) + '</span></div>';
    }
    $('bar').innerHTML = html;
    if (focus.bar >= barList.length) focus.bar = Math.max(0, barList.length - 1);
  }
  function barAction(id) {
    if (id === 'back') leaveFolder();
    else if (id === 'opts') folderOptions();
    else if (id === 'new') newFolder(null);
    else if (id === 'all' || id === 'none') selectAll();
    else if (id === 'loop') playSelection();
    else if (id === 'newpl') newPlaylist();
    else if (id === 'addpl') addSelectionToPlaylist();
    else if (id === 'move') askMove();
  }

  function folderTile(f, i) {
    var locked = isLocked(f), n = 0;
    if (!locked) for (var k in lib.folderOf) if (lib.folderOf.hasOwnProperty(k) && lib.folderOf[k] === f.id && itemById(k)) n++;
    // pasta com PIN: igual às outras (sem cadeado nem aviso), mas sem nada sobre os vídeos que tem
    return '<div class="tile folder" id="t' + i + '">' +
             '<div class="thumb"><div class="ficon">' + ICON.folder + '</div></div>' +
             '<div class="info"><div class="title">' + esc(f.name) + '</div>' +
               '<div class="source">Pasta</div>' +
               '<div class="state">' + (locked ? '&nbsp;' : n + (n === 1 ? ' vídeo' : ' vídeos')) + '</div>' +
               '<div class="actions"><span class="hint">OK abrir</span>' +
               '<span class="acts"><span class="del" id="d' + i + '" title="Apagar pasta">' + TRASH_SVG + '</span></span></div>' +
             '</div></div>';
  }
  function playlistTile(p, i) {
    var v = plVideos(p), secs = 0;
    v.forEach(function (l) { var d = durOf(l); if (d > 0) secs += d; });
    var playing = playlist && playlist.name === p.name && Player.isOpen();
    return '<div class="tile playlist" id="t' + i + '">' +
             '<div class="thumb"><div class="ficon">' + ICON.listBig + '</div>' + (playing ? '<div class="badge">⟳ a dar</div>' : '') + '</div>' +
             '<div class="info"><div class="title">' + esc(p.name) + '</div>' +
               '<div class="source">Playlist</div>' +
               '<div class="state">' + (v.length === 1 ? '1 vídeo' : v.length + ' vídeos') + (secs ? ' · ' + fmtLong(secs) : '') + '</div>' +
               '<div class="actions"><span class="hint">OK opções</span>' +
               '<span class="acts"><span class="del" id="d' + i + '" title="Apagar playlist">' + TRASH_SVG + '</span></span></div>' +
             '</div></div>';
  }
  // legendas de um vídeo (ficheiros .srt e as embutidas no MKV): as línguas, sem repetir ('' = língua desconhecida)
  function subLangs(l) {
    var out = [];
    function add(c) { c = c ? String(c).slice(0, 2).toLowerCase() : ''; if (out.indexOf(c) < 0) out.push(c); }
    (l.subs || []).forEach(function (s) { add(s && s.lang); });
    if (l.disk) (embOf(l) || []).forEach(add);
    return out;
  }

  // ---------- legendas embutidas nos filmes do disco ----------
  // Lê o cabeçalho de cada MKV da pasta Movies (um de cada vez, em fundo) e guarda as línguas das faixas de legendas.
  // id → { s: tamanho do ficheiro, l: ['pt', 'en', ''] } — [] = sem legendas embutidas (ou não é MKV).
  var embSubs = store.get('embSubs', {}), embBusy = false;
  function embOf(l) { var e = embSubs[l.id]; return e && e.s === l.sizeBytes ? e.l : null; } // null = ainda não se sabe
  function pumpEmbedded() {
    if (embBusy || !window.Mkv || !Mkv.read) return;
    for (var i = 0; i < disk.length; i++) {
      var d = disk[i];
      if (embOf(d) || !d.path) continue;
      if (!/\.(mkv|mka|webm)$/i.test(d.path)) { embSubs[d.id] = { s: d.sizeBytes, l: [] }; store.set('embSubs', embSubs); continue; }
      embBusy = true;
      (function (id, size) {
        Mkv.read(d.path, function (t) {
          embBusy = false;
          var ls = (t || []).filter(function (x) { return x.type === 'subtitle'; }).map(function (x) { return langFromTag(x.lang) || ''; });
          embSubs[id] = { s: size, l: ls };
          store.set('embSubs', embSubs);
          if (ls.length) { if (mode !== 'player') render(); sendLibSoon(false); }
          setTimeout(pumpEmbedded, 150);
        });
      })(d.id, d.sizeBytes);
      return;
    }
    sendLibSoon(false);
  }
  function subsBadge(l) {
    var ls = subLangs(l);
    if (!ls.length) return '';
    var named = ls.filter(function (c) { return c; }).map(function (c) { return c.toUpperCase(); });
    return '<div class="ccbadge" title="Tem legendas">CC' + (named.length ? ' ' + esc(named.slice(0, 3).join(' · ') + (named.length > 3 ? ' +' + (named.length - 3) : '')) : '') + '</div>';
  }
  // duração no canto da imagem, como no YouTube: "1:48:53", "11:45"
  function durBadge(l) {
    var d = Math.round(durOf(l));
    if (!(d > 0)) return '';
    var h = Math.floor(d / 3600), m = Math.floor(d % 3600 / 60), s = d % 60;
    var t = (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
    return '<div class="durbadge">' + t + '</div>';
  }
  // a duração chegou depois de a grelha estar desenhada: põe o selo só nesse cartão
  function showDurBadge(id) {
    if (mode === 'player') return;
    for (var i = 0; i < shown.length; i++) if (shown[i].id === id) {
      var t = $('t' + i), th = t && t.querySelector('.thumb');
      if (th && !th.querySelector('.durbadge')) th.insertAdjacentHTML('beforeend', durBadge(shown[i]));
    }
  }
  function videoTile(l, i) {
    var st = tileState(l), on = !!selected[l.id];
    return '<div class="tile' + (st.playable ? '' : ' pending') + (on ? ' selected' : '') + '" id="t' + i + '">' +
             '<div class="thumb">' + (l.thumbnail || (l.disk && diskThumbs[l.id]) ? '<img class="thumb-img" id="i' + i + '" alt="">' : '<div class="ph">▶</div>') +
               '<div class="badge">' + sizeOf(l) + '</div>' + subsBadge(l) + durBadge(l) + '<div class="play">▶</div><div class="chk">' + ICON.check + '</div></div>' +
             '<div class="info"><div class="title">' + esc(l.title) + '</div>' +
               '<div class="source">' + esc(l.source) + '</div>' +
               '<div class="state ' + st.cls + '" id="s' + i + '">' + esc(st.text) + '</div>' +
               (st.progress !== null ? '<div class="pbar"><div class="pfill" id="p' + i + '"></div></div>' : '') +
               '<div class="actions"><span class="hint">' + (st.playable ? 'OK ▶ ver' : '') + '</span>' +
               '<span class="acts"><span class="sel' + (on ? ' on' : '') + '" id="c' + i + '" title="Selecionar">' + (on ? ICON.boxOn : ICON.box) + '</span>' +
               (openFolder ? '<span class="out" id="o' + i + '" title="Remover da pasta">' + ICON.out + '</span>' : '') +
               '<span class="del" id="d' + i + '" title="Apagar">' + TRASH_SVG + '</span></span></div>' +
             '</div></div>';
  }

  function render() {
    if (openFolder && !folderById(openFolder)) { openFolder = null; selected = {}; }
    var keepId = shown[focus.index] && shown[focus.index].id;
    shown = shownItems();
    for (var sid in selected) if (selected.hasOwnProperty(sid) && folderIdOf(sid) !== openFolder) delete selected[sid];
    var items = shown, html = '';
    for (var i = 0; i < items.length; i++)
      html += items[i].kind === 'folder' ? folderTile(items[i].folder, i) : items[i].kind === 'playlist' ? playlistTile(items[i].playlist, i) : videoTile(items[i], i);
    $('grid').innerHTML = html;
    // largura das barras definida em código (o "style" dentro do HTML não era aplicado nesta TV → barra cheia)
    for (var k = 0; k < items.length; k++) {
      if (!isVideo(items[k])) continue;
      var pb = $('p' + k);
      if (pb) pb.style.width = Math.round((tileState(items[k]).progress || 0) * 100) + '%';
      // imagem do tile: a cópia na pen (funciona sem o PC); senão, a do PC por http. (Esta TV bloqueia imagens "data:".)
      var im = $('i' + k), src = thumbSrc(items[k]);
      if (im && src) { im.onerror = function () { this.style.display = 'none'; }; im.src = src; }
      else if (im) im.style.display = 'none';
    }
    var f = openFolder && folderById(openFolder);
    $('subtitle').textContent = f ? 'Pasta · ' + f.name : 'Vídeos no armazenamento USB da TV';
    $('emptyTitle').textContent = f ? 'Esta pasta está vazia' : 'Ainda não há vídeos';
    $('emptyText').innerHTML = f
      ? 'No início, seleciona vídeos (<b>amarelo</b> ou ☐ no cartão) e escolhe <b>Mover para pasta</b>.'
      : 'Abre o <b>mysamsung Manager</b> no PC, cola o link de um vídeo (.mp4, .mkv…) e carrega em <b>Enviar para a TV</b>.<br>O vídeo fica no armazenamento USB da TV e vê-se sem o PC.<br>Ou liga à TV um disco com os filmes numa pasta <b>Movies</b>.';
    $('empty').className = items.length ? 'empty hidden' : 'empty';
    if (view === 'videos') $('hints').innerHTML = '<span><b>OK</b> ' + (f ? 'ver' : 'ver / abrir') + '</span><span><b class="yellow">●</b> selecionar</span>' +
      (f ? '<span><b class="green">●</b> remover da pasta</span>' : '') + '<span><b>▶</b> loop dos selecionados</span><span><b class="red">●</b> apagar</span><span><b>Voltar</b> ' + (f ? 'sair da pasta' : 'sair') + '</span>';
    renderBar();
    pumpDurations();
    var idx = 0;
    for (var j = 0; j < items.length; j++) if (items[j].id === keepId) idx = j;
    focus.index = Math.min(idx, Math.max(0, items.length - 1));
    if (!items.length) focus.part = 'bar';
    else if (focus.part !== 'tile' && focus.part !== 'bar' && actsOf(items[focus.index]).indexOf(focus.part) < 0) focus.part = 'del';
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

  // seleção: muda só as classes (não volta a carregar as imagens)
  function paintSelection() {
    for (var i = 0; i < shown.length; i++) {
      if (!isVideo(shown[i])) continue;
      var on = !!selected[shown[i].id], t = $('t' + i), c = $('c' + i);
      if (t) { if (on) t.classList.add('selected'); else t.classList.remove('selected'); }
      if (c) { c.innerHTML = on ? ICON.boxOn : ICON.box; if (on) c.classList.add('on'); else c.classList.remove('on'); }
    }
    renderBar();
    paintFocus();
  }
  function toggleSel(it) {
    if (!isVideo(it)) return;
    if (selected[it.id]) delete selected[it.id]; else selected[it.id] = true;
    paintSelection();
  }
  function selectAll() {
    if (allSelected()) selected = {};
    else shownVideos().forEach(function (l) { selected[l.id] = true; });
    paintSelection();
    // o botão passou de "Selecionar todos" a "Retirar seleção" (ou ao contrário): fica com o foco
    for (var j = 0; j < barList.length; j++) if (barList[j].id === 'all' || barList[j].id === 'none') { if (focus.part === 'bar') focus.bar = j; }
    paintFocus();
  }

  function paintFocus() {
    var els = document.querySelectorAll('.tile, .del, .sel, .out, .tbtn');
    for (var i = 0; i < els.length; i++) els[i].classList.remove('focus');
    if (tabsFocused || view !== 'videos') return;
    if (focus.part === 'bar' || !shown.length) {
      if (!shown.length) focus.part = 'bar';
      var b = $('b' + (focus.bar || 0));
      if (b) b.classList.add('focus');
      $('grid').style.transform = 'translateY(0px)';
      return;
    }
    var el = $(({ del: 'd', sel: 'c', out: 'o' }[focus.part] || 't') + focus.index);
    if (el) el.classList.add('focus');
    if (focus.part !== 'tile' && $('t' + focus.index)) $('t' + focus.index).classList.add('focus');
    // altura de uma linha de cartões (medida) e quantas cabem no ecrã
    var t0 = $('t0'), rowH = t0 ? t0.offsetHeight + 24 : 330, visibleRows = Math.max(1, Math.floor(730 / rowH));
    var row = Math.floor(focus.index / COLS);
    var top = Math.max(0, row - (visibleRows - 1)) * rowH;
    $('grid').style.transform = 'translateY(' + (-top) + 'px)';
  }

  // botões de baixo de cada cartão: [selecionar] [remover da pasta (só dentro de uma pasta)] [apagar]; pastas: só apagar
  function actsOf(it) { return !isVideo(it) ? ['del'] : openFolder ? ['sel', 'out', 'del'] : ['sel', 'del']; }

  // vídeo dentro de uma pasta → volta para o início (ecrã inicial)
  function removeFromFolder(l) {
    if (!isVideo(l) || !openFolder) return;
    var f = folderById(openFolder);
    delete selected[l.id];
    if (focus.part === 'out') focus.part = 'tile';
    changeLib(function (L) { delete L.folderOf[l.id]; });
    toast((f && isLocked(f) ? 'Vídeo' : '«' + l.title + '»') + ' removido da pasta — está no início.');
  }
  function moveFocus(key) {
    if (focus.part === 'bar' || !shown.length) {
      if (key === KEY.LEFT && focus.bar > 0) focus.bar--;
      else if (key === KEY.RIGHT && focus.bar < barList.length - 1) focus.bar++;
      else if (key === KEY.DOWN && shown.length) { focus.part = 'tile'; if (focus.index >= COLS) focus.index = 0; }
      else if (key === KEY.UP) { tabsFocused = true; paintTabs(); }
      paintFocus();
      return;
    }
    var i = focus.index, last = shown.length - 1;
    if (focus.part === 'tile') {
      if (key === KEY.LEFT && i % COLS > 0) i--;
      else if (key === KEY.RIGHT && i % COLS < COLS - 1 && i < last) i++;
      else if (key === KEY.DOWN) focus.part = actsOf(shown[i])[0];
      else if (key === KEY.UP) {
        // sobe para o cartão de cima (não para o 🗑 dele: OK numa playlist/pasta pedia logo para apagar)
        if (i - COLS >= 0) { i -= COLS; focus.part = 'tile'; }
        else { focus.part = 'bar'; focus.bar = Math.min(focus.bar || 0, Math.max(0, barList.length - 1)); }
      }
    } else {
      var acts = actsOf(shown[i]), a = acts.indexOf(focus.part);
      if (key === KEY.LEFT) {
        if (a > 0) focus.part = acts[a - 1];
        else if (i % COLS > 0) { i--; var pa = actsOf(shown[i]); focus.part = pa[pa.length - 1]; }
      } else if (key === KEY.RIGHT) {
        if (a < acts.length - 1) focus.part = acts[a + 1];
        else if (i % COLS < COLS - 1 && i < last) { i++; focus.part = actsOf(shown[i])[0]; }
      } else if (key === KEY.UP) focus.part = 'tile';
      else if (key === KEY.DOWN) {
        if (i + COLS <= last) { i += COLS; focus.part = 'tile'; }
        else if (Math.floor(i / COLS) < Math.floor(last / COLS)) { i = last; focus.part = 'tile'; }
      }
    }
    focus.index = i;
    paintFocus();
  }

  // ---------- confirmação (apagar vídeo ou pasta) ----------
  var confirmFn = null;
  function askConfirm(head, text, yes, fn) {
    mode = 'confirm';
    confirmChoice = 1; // por segurança, começa em "Cancelar"
    confirmFn = fn;
    $('confirmHead').textContent = head;
    $('confirmTitle').textContent = text;
    $('confirmYes').textContent = yes;
    $('confirm').className = 'modal';
    paintConfirm();
  }
  function askDelete() {
    var it = shown[focus.index];
    if (!it) return;
    if (it.kind === 'playlist') { askDeletePlaylist(it.playlist); return; }
    if (!isVideo(it)) { askDeleteFolder(it.folder); return; }
    var l = it;
    confirmId = l.id;
    askConfirm('Apagar este vídeo?', l.disk
      ? l.title + ' — o ficheiro é apagado do disco USB (pasta Movies), com as legendas dele. Não dá para desfazer.'
      : l.title + (files[l.id] && files[l.id].done ? ' — sai também do USB' : ''), 'Apagar', function () { deleteVideo(l.id); });
  }
  // apagar uma pasta: os vídeos não se apagam, voltam para o início. Com PIN, pede-o primeiro.
  function askDeleteFolder(f) {
    var ask = function () {
      askConfirm('Apagar a pasta?', '«' + f.name + '» — os vídeos não são apagados: voltam para o início.', 'Apagar pasta', function () {
        removeFolder(f);
        toast('Pasta apagada: ' + f.name);
      });
    };
    if (isLocked(f)) verifyPin(f, ask); else ask();
  }
  function paintConfirm() {
    $('confirmYes').className = 'btn danger' + (confirmChoice === 0 ? ' focus' : '');
    $('confirmNo').className = 'btn' + (confirmChoice === 1 ? ' focus' : '');
  }
  function closeConfirm(doIt) {
    $('confirm').className = 'modal hidden';
    mode = 'grid';
    var fn = confirmFn;
    confirmFn = null; confirmId = null;
    if (doIt && fn) fn();
  }
  function deleteVideo(id) {
    for (var d = 0; d < disk.length; d++) if (disk[d].id === id) { deleteDiskMovie(disk[d]); forget(id); return; }
    var idx = -1;
    for (var i = 0; i < links.length; i++) if (links[i].id === id) idx = i;
    if (idx < 0) {
      // vídeo que só a pen conhece (o PC não o tem): sai só da pen
      var pv = files[id] && files[id].penOnly ? penVideos[id] : null;
      if (!pv) return;
      deleteLocal(id);
      if (Player.isOpen() && Player.currentId() === id) Player.close();
      if (focus.part === 'sel') focus.part = 'tile';
      forget(id);
      render();
      toast('Apagado: ' + pv.title);
      return;
    }
    var l = links[idx];
    links.splice(idx, 1);
    store.set('links', links);
    if (downloading && downloading.id === l.id) cancelDownload(); else deleteLocal(l.id);
    if (Player.isOpen() && Player.currentId() === l.id) Player.close();
    if (focus.part === 'sel') focus.part = 'tile';
    forget(id);
    render();
    request('POST', '/api/links/' + l.id + '/delete', function (ok) {
      if (!ok) { pendingDeletes.push(l.id); store.set('pendingDeletes', pendingDeletes); }
    });
    toast('Apagado: ' + l.title);
  }
  // um vídeo apagado sai da pasta e da seleção
  function forget(id) {
    delete selected[id];
    if (lib.folderOf[id]) changeLib(function (L) { delete L.folderOf[id]; });
  }

  // filme da pasta Movies: apaga o ficheiro (e as legendas .srt dele) do disco
  function deleteDiskMovie(l) {
    var path = l.path, dirPath = path.slice(0, path.lastIndexOf('/'));
    // filme em partes: todas as partes e o ficheiro que as junta
    var victims = (l.partPaths || [path]).concat((l.subs || []).map(function (o) { return o.path; }).filter(function (p) { return p && p.indexOf(dirPath + '/') === 0; }));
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

  // ---------- PIN de 4 dígitos ----------
  // Como nos outros aparelhos: 4 pontos, números do comando (ou o teclado no ecrã), confirma sozinho ao 4.º dígito;
  // ao definir, pede duas vezes (têm de coincidir); 5 erros seguidos → espera 30 s.
  var PAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'cancel'];
  var pin = null; // { digits, check, ok, cancel, focus }
  function askPin(o, ok, cancel) {
    closeOverlays();
    pin = { digits: '', check: o.check || null, ok: ok, cancel: cancel || null, focus: 0 };
    mode = 'pin';
    $('pinTitle').textContent = o.title;
    $('pinSub').textContent = o.sub || '';
    $('pinErr').textContent = o.err || '';
    var html = '';
    for (var i = 0; i < PAD.length; i++)
      html += '<div class="key' + (PAD[i].length > 1 ? ' fn' : '') + '" id="k' + i + '">' + (PAD[i] === 'del' ? '⌫' : PAD[i] === 'cancel' ? 'Cancelar' : PAD[i]) + '</div>';
    $('keypad').innerHTML = html;
    $('pinDlg').className = 'modal';
    paintPin();
  }
  function paintPin() {
    var dots = $('pinDots').children;
    for (var i = 0; i < 4; i++) dots[i].className = i < pin.digits.length ? 'on' : '';
    for (var k = 0; k < PAD.length; k++) $('k' + k).className = 'key' + (PAD[k].length > 1 ? ' fn' : '') + (k === pin.focus ? ' focus' : '');
  }
  function pinDigit(d) {
    if (!pin || pin.digits.length >= 4) return;
    pin.digits += d;
    $('pinErr').textContent = '';
    paintPin();
    if (pin.digits.length === 4) setTimeout(pinSubmit, 180); // deixa ver o 4.º ponto
  }
  function pinSubmit() {
    if (!pin || pin.digits.length !== 4) return;
    var err = pin.check ? pin.check(pin.digits) : null;
    if (err) {
      pin.digits = '';
      $('pinErr').textContent = err;
      var d = $('pinDots'); d.className = 'pin-dots shake'; setTimeout(function () { d.className = 'pin-dots'; }, 450);
      paintPin();
      return;
    }
    var p = pin, v = pin.digits;
    closePin();
    p.ok(v);
  }
  function closePin() { $('pinDlg').className = 'modal hidden'; pin = null; mode = 'grid'; }
  function cancelPin() { var p = pin; closePin(); if (p && p.cancel) p.cancel(); }
  function pinKey(k) {
    if (k >= 48 && k <= 57) { pinDigit(String(k - 48)); return; }
    if (k >= 96 && k <= 105) { pinDigit(String(k - 96)); return; }
    var f = pin.focus;
    if (k === KEY.LEFT && f % 3 > 0) f--;
    else if (k === KEY.RIGHT && f % 3 < 2) f++;
    else if (k === KEY.UP && f >= 3) f -= 3;
    else if (k === KEY.DOWN && f + 3 < PAD.length) f += 3;
    else if (k === KEY.ENTER) { pinPress(PAD[f]); return; }
    else if (k === KEY.BACK) { cancelPin(); return; }
    pin.focus = f;
    paintPin();
  }
  function pinPress(v) {
    if (v === 'cancel') cancelPin();
    else if (v === 'del') { pin.digits = pin.digits.slice(0, -1); paintPin(); }
    else pinDigit(v);
  }

  // pedir o PIN de uma pasta (abrir, mudar o PIN, tirar o PIN, apagar)
  function verifyPin(f, ok, cancel) {
    askPin({ title: f.name, sub: 'Introduz o PIN de 4 dígitos da pasta', err: lockMsg(f), check: function (p) {
      var lk = lockMsg(f);
      if (lk) return lk;
      if (pinHash(f.id, p) === f.pin) { delete pinFails[f.id]; store.set('pinFails', pinFails); return null; }
      var x = pinFails[f.id] || { n: 0 };
      x.n++;
      if (x.n >= 5) { x.n = 0; x.until = Date.now() + 30000; }
      pinFails[f.id] = x;
      store.set('pinFails', pinFails);
      return x.until > Date.now() ? 'PIN errado. Demasiadas tentativas: espera 30 s.' : 'PIN errado. ' + (5 - x.n) + (5 - x.n === 1 ? ' tentativa' : ' tentativas') + ' até ter de esperar.';
    } }, ok, cancel);
  }
  function lockMsg(f) {
    var x = pinFails[f.id];
    return x && x.until > Date.now() ? 'Demasiadas tentativas. Espera ' + Math.ceil((x.until - Date.now()) / 1000) + ' s.' : '';
  }
  // definir um PIN novo: escolher e confirmar (iguais) → hash
  function setNewPin(f, done, cancel, err) {
    askPin({ title: 'Escolhe um PIN', sub: '4 dígitos para a pasta «' + f.name + '»', err: err || '' }, function (p1) {
      askPin({ title: 'Confirma o PIN', sub: 'Introduz outra vez os mesmos 4 dígitos' }, function (p2) {
        if (p1 !== p2) { setNewPin(f, done, cancel, 'Os PINs não coincidem. Tenta outra vez.'); return; }
        done(pinHash(f.id, p1));
      }, cancel);
    }, cancel);
  }

  // ---------- lista de opções (genérica) ----------
  var menu = null; // { items, index }
  function showMenu(title, sub, items) {
    closeOverlays();
    menu = { items: items, index: 0 };
    mode = 'menu';
    $('menuTitle').textContent = title;
    $('menuSub').textContent = sub || '';
    $('menuSub').className = sub ? '' : 'hidden';
    var html = '';
    for (var i = 0; i < items.length; i++) html += '<div class="mitem' + (items[i].danger ? ' danger' : '') + '" id="m' + i + '">' + esc(items[i].text) + '</div>';
    $('menuList').innerHTML = html;
    $('menuList').scrollTop = 0;
    $('menuDlg').className = 'modal';
    paintMenu();
  }
  // item com "stay": muda sem fechar a lista (ex.: ☐/☑ de um vídeo da playlist); "label" dá o texto novo
  function paintMenu() {
    for (var i = 0; i < menu.items.length; i++) {
      var it = menu.items[i], el = $('m' + i);
      el.className = 'mitem' + (it.danger ? ' danger' : '') + (it.stay ? ' check' : '') + (i === menu.index ? ' focus' : '');
      if (it.label) el.textContent = it.label();
    }
    // listas compridas: o item com o foco fica à vista
    var box = $('menuList'), f = $('m' + menu.index);
    if (f) {
      if (f.offsetTop < box.scrollTop) box.scrollTop = f.offsetTop;
      else if (f.offsetTop + f.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = f.offsetTop + f.offsetHeight - box.clientHeight;
    }
  }
  function closeMenu(pick) {
    var it0 = pick && menu ? menu.items[menu.index] : null;
    if (it0 && it0.stay) { if (it0.fn) it0.fn(); paintMenu(); return; }
    $('menuDlg').className = 'modal hidden';
    var m = menu;
    menu = null; mode = 'grid';
    var it = pick && m ? m.items[m.index] : null;
    if (it && it.fn) it.fn();
  }
  function menuKey(k) {
    if (k === KEY.UP && menu.index > 0) menu.index--;
    else if (k === KEY.DOWN && menu.index < menu.items.length - 1) menu.index++;
    else if (k === KEY.ENTER) { closeMenu(true); return; }
    else if (k === KEY.BACK) { closeMenu(false); return; }
    paintMenu();
  }

  // ---------- nome de uma pasta (teclado da TV) ----------
  var nameDlg = null; // { ok, focus: 0 caixa · 1 OK · 2 Cancelar }
  function askName(title, value, ok, label) {
    closeOverlays();
    $('nameLabel').textContent = label || 'Nome da pasta';
    nameDlg = { ok: ok, focus: 0 };
    mode = 'name';
    $('nameTitle').textContent = title;
    $('nameInput').value = value || '';
    $('nameDlg').className = 'modal';
    paintName();
    setTimeout(function () { try { $('nameInput').focus(); } catch (e) { } }, 50); // abre o teclado da TV
  }
  function paintName() {
    $('nameInput').className = 'name-input' + (nameDlg.focus === 0 ? ' focus' : '');
    $('nameOk').className = 'btn' + (nameDlg.focus === 1 ? ' focus' : '');
    $('nameNo').className = 'btn' + (nameDlg.focus === 2 ? ' focus' : '');
  }
  function closeName(ok) {
    var d = nameDlg, v = $('nameInput').value.replace(/\s+/g, ' ').replace(/^ | $/g, '').slice(0, 40);
    try { $('nameInput').blur(); } catch (e) { }
    $('nameDlg').className = 'modal hidden';
    nameDlg = null; mode = 'grid';
    if (!ok || !d) return;
    if (!v) { toast('A pasta precisa de um nome.'); return; }
    d.ok(v);
  }
  function nameKey(e) {
    var k = e.keyCode, typing = document.activeElement === $('nameInput');
    if (typing) {
      // a escrever: as teclas vão para a caixa; "Feito" (ou OK/↓) passa para os botões
      if (k === 65376 || k === KEY.ENTER || k === KEY.DOWN) { $('nameInput').blur(); nameDlg.focus = 1; paintName(); e.preventDefault(); }
      else if (k === 65385 || k === KEY.BACK) { $('nameInput').blur(); nameDlg.focus = 1; paintName(); e.preventDefault(); }
      return;
    }
    e.preventDefault();
    if (k === KEY.BACK) { closeName(false); return; }
    if (nameDlg.focus === 0) {
      if (k === KEY.ENTER) { $('nameInput').focus(); return; }
      if (k === KEY.DOWN) nameDlg.focus = 1;
    } else {
      if (k === KEY.LEFT || k === KEY.RIGHT) nameDlg.focus = nameDlg.focus === 1 ? 2 : 1;
      else if (k === KEY.UP) nameDlg.focus = 0;
      else if (k === KEY.ENTER) { closeName(nameDlg.focus === 1); return; }
    }
    paintName();
  }

  function closeOverlays() {
    if (mode === 'menu') { $('menuDlg').className = 'modal hidden'; menu = null; }
    if (mode === 'pin') { $('pinDlg').className = 'modal hidden'; pin = null; }
    if (mode === 'name') { try { $('nameInput').blur(); } catch (e) { } $('nameDlg').className = 'modal hidden'; nameDlg = null; }
    if (mode === 'confirm') { $('confirm').className = 'modal hidden'; confirmFn = null; confirmId = null; }
    if (mode === 'resume') { $('resumeDlg').className = 'modal resume hidden'; resumeLink = null; }
    if (mode !== 'player') mode = 'grid';
  }

  // ---------- pastas: criar, opções, mover ----------
  function newFolder(after) {
    var n = lib.folders.length + 1;
    while (lib.folders.some(function (f) { return f.name === 'Pasta ' + n; })) n++;
    askName('Nova pasta', 'Pasta ' + n, function (name) {
      var f = { id: newId(), name: name, pin: null };
      var add = function () {
        changeLib(function (L) { L.folders.push(f); });
        toast('Pasta criada: ' + name + (f.pin ? ' (com PIN)' : ''));
        if (after) after(f.id);
      };
      var ask = function () {
        showMenu('Proteger «' + name + '» com PIN?', 'Com PIN, a pasta só mostra o nome e pede o PIN de 4 dígitos sempre que se entra.', [
          { text: 'Definir PIN de 4 dígitos', fn: function () { setNewPin(f, function (h) { f.pin = h; add(); }, ask); } },
          { text: 'Sem PIN', fn: add },
          { text: 'Cancelar' }]);
      };
      ask();
    });
  }
  function folderOptions() {
    var f = folderById(openFolder);
    if (!f) return;
    var o = [{ text: 'Mudar o nome', fn: function () {
      askName('Mudar o nome', f.name, function (name) { changeLib(function () { f.name = name; }); });
    } }];
    if (f.pin) {
      o.push({ text: 'Alterar o PIN', fn: function () {
        verifyPin(f, function () { setNewPin(f, function (h) { changeLib(function () { f.pin = h; }); toast('PIN alterado.'); }); });
      } });
      o.push({ text: 'Remover o PIN', fn: function () {
        verifyPin(f, function () { changeLib(function () { f.pin = null; }); toast('A pasta deixou de ter PIN.'); });
      } });
    } else o.push({ text: 'Definir PIN de 4 dígitos', fn: function () {
      setNewPin(f, function (h) { changeLib(function () { f.pin = h; }); toast('PIN definido. Vai ser pedido sempre que se entrar na pasta.'); });
    } });
    o.push({ text: 'Apagar a pasta', danger: true, fn: function () { askDeleteFolder(f); } });
    o.push({ text: 'Cancelar' });
    showMenu(f.name, isLocked(f) ? 'Pasta protegida com PIN' : 'Pasta sem PIN', o);
  }
  function askMove() {
    var ids = shownVideos().filter(function (l) { return selected[l.id]; }).map(function (l) { return l.id; });
    if (!ids.length) return;
    var moveTo = function (fid) {
      changeLib(function (L) { ids.forEach(function (id) { if (fid) L.folderOf[id] = fid; else delete L.folderOf[id]; }); });
      selected = {};
      render();
      var f = fid && folderById(fid);
      toast((ids.length === 1 ? '1 vídeo movido' : ids.length + ' vídeos movidos') + ' para ' + (f ? '«' + f.name + '»' : 'o início'));
    };
    var o = [];
    if (openFolder) o.push({ text: 'Início (sem pasta)', fn: function () { moveTo(null); } });
    lib.folders.slice().sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; }).forEach(function (f) {
      if (f.id !== openFolder) o.push({ text: f.name + (isLocked(f) ? '  (com PIN)' : ''), fn: function () { moveTo(f.id); } });
    });
    o.push({ text: '+ Nova pasta…', fn: function () { newFolder(moveTo); } });
    o.push({ text: 'Cancelar' });
    showMenu(ids.length === 1 ? 'Mover 1 vídeo para…' : 'Mover ' + ids.length + ' vídeos para…', '', o);
  }

  // ---------- playlists (geridas em janelas de diálogo) ----------
  function selectedIds() { return shownVideos().filter(function (l) { return selected[l.id]; }).map(function (l) { return l.id; }); }

  // "Reproduzir em loop" com vídeos selecionados: cria "Playlist N" com eles e começa a dar
  function playSelection() {
    var ids = selectedIds();
    if (!ids.length) return;
    var p = { id: newId(), name: nextPlaylistName(), folder: openFolder, ids: ids };
    changeLib(function (L) { L.playlists.push(p); });
    selected = {};
    render();
    toast('Criada a «' + p.name + '» — muda-lhe o nome nas opções da playlist.');
    playPlaylist(p);
  }
  // botão "Nova playlist": nome → escolher os vídeos (deste sítio)
  function newPlaylist() {
    askName('Nova playlist', nextPlaylistName(), function (name) {
      var p = { id: newId(), name: name, folder: openFolder, ids: selectedIds() };
      changeLib(function (L) { L.playlists.push(p); });
      selected = {};
      render();
      editPlaylist(p, true);
    }, 'Nome da playlist');
  }
  function addSelectionToPlaylist() {
    var ids = selectedIds();
    var o = playlistsHere().sort(byName).map(function (p) {
      return { text: p.name + '  (' + plVideos(p).length + ')', fn: function () {
        changeLib(function () { ids.forEach(function (id) { if (p.ids.indexOf(id) < 0) p.ids.push(id); }); });
        selected = {};
        render();
        toast((ids.length === 1 ? '1 vídeo juntado' : ids.length + ' vídeos juntados') + ' a «' + p.name + '»');
      } };
    });
    o.push({ text: '+ Nova playlist com estes', fn: function () {
      askName('Nova playlist', nextPlaylistName(), function (name) {
        changeLib(function (L) { L.playlists.push({ id: newId(), name: name, folder: openFolder, ids: ids }); });
        selected = {};
        render();
        toast('Playlist criada: ' + name);
      }, 'Nome da playlist');
    } });
    o.push({ text: 'Cancelar' });
    showMenu('Juntar ' + (ids.length === 1 ? '1 vídeo' : ids.length + ' vídeos') + ' a…', '', o);
  }
  // OK numa playlist: as opções dela
  function playlistMenu(p) {
    var v = plVideos(p), ids = v.map(function (l) { return l.id; }), at = ids.indexOf(plAt[p.id]);
    var o = [];
    if (at >= 0 && (at > 0 || positions[ids[at]])) {
      // ficou a meio: continuar (vídeo n, no ponto onde estava) ou recomeçar
      o.push({ text: '▶  Continuar — vídeo ' + (at + 1) + ' de ' + ids.length + (positions[ids[at]] ? ', aos ' + fmt(positions[ids[at]]) : ''), fn: function () { playPlaylist(p); } });
      o.push({ text: '⟲  Recomeçar do início', fn: function () { playPlaylist(p, true); } });
    } else o.push({ text: '▶  Reproduzir em loop', fn: function () { playPlaylist(p); } });
    showMenu(p.name, (v.length === 1 ? '1 vídeo' : v.length + ' vídeos') + ' · em loop: depois do último volta ao primeiro', o.concat([
      { text: 'Escolher os vídeos', fn: function () { editPlaylist(p, false); } },
      { text: 'Mudar o nome', fn: function () {
        askName('Mudar o nome', p.name, function (name) { changeLib(function () { p.name = name; }); }, 'Nome da playlist');
      } },
      { text: 'Apagar a playlist', danger: true, fn: function () { askDeletePlaylist(p); } },
      { text: 'Cancelar' }]));
  }
  // escolher os vídeos: lista de ☐/☑ com os vídeos deste sítio (OK marca/desmarca sem fechar)
  function editPlaylist(p, isNew) {
    var vids = allItems().filter(function (l) { return folderIdOf(l.id) === p.folder; });
    var on = {};
    p.ids.forEach(function (id) { on[id] = true; });
    var items = vids.map(function (l) {
      return { stay: true, text: '', label: function () { return (on[l.id] ? '☑  ' : '☐  ') + l.title; },
               fn: function () { if (on[l.id]) delete on[l.id]; else on[l.id] = true; } };
    });
    items.unshift({ text: '✔  Concluído', fn: function () {
      // a ordem: a que já tinha, e os novos pela ordem da grelha
      var ids = p.ids.filter(function (id) { return on[id]; });
      vids.forEach(function (l) { if (on[l.id] && ids.indexOf(l.id) < 0) ids.push(l.id); });
      changeLib(function () { p.ids = ids; });
      toast('«' + p.name + '»: ' + (ids.length === 1 ? '1 vídeo' : ids.length + ' vídeos'));
    } });
    items.forEach(function (it) { if (it.label) it.text = it.label(); });
    showMenu(isNew ? 'Vídeos da «' + p.name + '»' : 'Escolher os vídeos', vids.length ? 'OK marca ou desmarca · Concluído guarda' : 'Ainda não há vídeos aqui.', items);
  }
  function askDeletePlaylist(p) {
    askConfirm('Apagar a playlist?', '«' + p.name + '» — os vídeos não são apagados.', 'Apagar playlist', function () {
      changeLib(function (L) { L.playlists = L.playlists.filter(function (x) { return x.id !== p.id; }); });
      toast('Playlist apagada: ' + p.name);
    });
  }

  // Play pedido no PC: abre esse vídeo, uma só vez por pedido e só se for recente.
  var lastPlaySeq = store.get('lastPlaySeq', 0);
  function handlePlayRequest(p) {
    if (!p || p.seq === lastPlaySeq) return;
    lastPlaySeq = p.seq;
    store.set('lastPlaySeq', lastPlaySeq);
    if (p.ageSec > 60) return;
    var pid = movedTo(p.id) || p.id; // vídeo do PC que já passou para a pasta Movies
    for (var i = 0; i < shown.length; i++) if (shown[i].id === pid) { focus.index = i; focus.part = 'tile'; }
    var l = itemById(pid); // também filmes da pasta Movies (o separador "Como na TV" do PC pede-os)
    if (!l) return;
    closeOverlays();
    playlist = null;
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
  /// <param name="loop">{ loop: "2 de 5" } quando faz parte da reprodução em loop</param>
  function openLink(l, startAt, loop) {
    var f = fileOf(l);
    if (!f || !f.done || !f.uri) { toast(tileState(l).text || 'Este vídeo ainda não está no USB.'); return; }
    // como no TV Player: continua onde ficou (com aviso; o vermelho volta ao início)
    if (startAt === undefined) {
      var at = positions[l.id] || 0, dur = l.durationSec || 0;
      startAt = at > 10 && (!dur || at < dur - 60) ? at : 0;
    }
    mode = 'player';
    if (!loop) playlist = null;
    Player.open({
      link: l, file: f, startAt: startAt, server: online ? server : null, log: pcLog,
      // loop: título com "Loop 2 de 5" e ■ termina o loop (em vez de voltar ao início do vídeo)
      titlePrefix: loop ? '⟳ Loop ' + loop.loop + ' · ' : '', stopCloses: !!loop,
      onProgress: function (t, dur) { savePosition(l.id, t, dur, false); },
      onClose: function (t, dur, ended) {
        savePosition(l.id, t, dur, ended);
        if (!l.durationSec) learnDuration(l.id, dur);
        mode = 'grid';
        if (loop && playlist) {
          // acabou: o seguinte (depois do último, o primeiro outra vez); ■ / Voltar: fim do loop
          // abre logo o seguinte, no mesmo instante: o leitor nunca chega a sair do ecrã (sem mostrar a grelha entre vídeos)
          if (ended) { playAt(playlist.i + 1, 0); sendLibSoon(false); return; }
          playlist = null;
          toast('Reprodução em loop terminada.');
        }
        render();
        sendLibSoon(false);
      }
    });
    sendLibSoon(false);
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
    if (mode === 'pin') { pinKey(k); e.preventDefault(); return; }
    if (mode === 'menu') { menuKey(k); e.preventDefault(); return; }
    if (mode === 'name') { nameKey(e); return; }
    // separadores Vídeos · Downloads (por cima de tudo) e o ecrã dos downloads
    if (tabsFocused) { tabsKey(k); e.preventDefault(); return; }
    if (view === 'downloads') { dlKey(k); e.preventDefault(); return; }
    var it = shown[focus.index];
    if (k === KEY.LEFT || k === KEY.RIGHT || k === KEY.UP || k === KEY.DOWN) moveFocus(k);
    else if (k === KEY.ENTER) {
      if (focus.part === 'bar' || !shown.length) { if (barList[focus.bar]) barAction(barList[focus.bar].id); }
      else if (focus.part === 'del') askDelete();
      else if (focus.part === 'sel') toggleSel(it);
      else if (focus.part === 'out') removeFromFolder(it);
      else if (it && it.kind === 'folder') enterFolder(it.folder);
      else if (it && it.kind === 'playlist') playlistMenu(it.playlist);
      else if (it) openLink(it);
    }
    else if (k === KEY.YELLOW) { if (focus.part !== 'bar') toggleSel(it); }
    else if (k === KEY.GREEN) { if (openFolder && focus.part !== 'bar') removeFromFolder(it); }
    else if (k === KEY.PLAY || k === KEY.PLAYPAUSE) { if (selCount()) barAction('loop'); else if (isVideo(it) && focus.part !== 'bar') openLink(it); }
    else if (k === KEY.RED) { if (focus.part !== 'bar') askDelete(); }
    else if (k === KEY.BACK) { if (openFolder) leaveFolder(); else { try { tizen.application.getCurrentApplication().exit(); } catch (x) { } } }
    else return;
    e.preventDefault();
  });

  // rato / ponteiro do comando
  document.addEventListener('click', function (e) {
    var t = e.target;
    while (t && t !== document.body) {
      var id = t.id || '';
      if (mode === 'pin' && /^k\d+$/.test(id)) { pin.focus = +id.slice(1); paintPin(); pinPress(PAD[pin.focus]); return; }
      if (mode === 'menu' && /^m\d+$/.test(id)) { menu.index = +id.slice(1); closeMenu(true); return; }
      if (mode === 'name') {
        if (id === 'nameOk') { closeName(true); return; }
        if (id === 'nameNo') { closeName(false); return; }
        if (id === 'nameInput') { nameDlg.focus = 0; paintName(); return; }
      }
      if (mode === 'confirm') {
        if (id === 'confirmYes') { closeConfirm(true); return; }
        if (id === 'confirmNo') { closeConfirm(false); return; }
      }
      if (mode === 'grid' && (id === 'tabVideos' || id === 'tabDl')) { tabsFocused = false; setView(id === 'tabDl' ? 'downloads' : 'videos'); return; }
      if (mode === 'grid' && view === 'downloads') {
        var mt = /^dlt(\d+)$/.exec(id), mb = /^dlb(\d+)_(\d+)$/.exec(id);
        if (mt) { dlFocus = { row: -1, col: +mt[1] }; dlPaintFocus(); dlToolbar(DL_TOOLBAR[+mt[1]].id); return; }
        if (mb) {
          var jr = dlItems[+mb[1]], bb = jr && dlButtons(jr)[+mb[2]];
          dlFocus = { row: +mb[1], col: +mb[2] }; dlPaintFocus();
          if (bb) dlDo(jr, bb.id);
          return;
        }
      }
      if (mode === 'grid' && view === 'videos') {
        if (/^b\d+$/.test(id)) { focus.part = 'bar'; focus.bar = +id.slice(1); paintFocus(); barAction(barList[focus.bar].id); return; }
        if (/^o\d+$/.test(id)) { focus.index = +id.slice(1); removeFromFolder(shown[focus.index]); return; }
        if (/^c\d+$/.test(id)) { focus.index = +id.slice(1); focus.part = 'sel'; toggleSel(shown[focus.index]); return; }
        if (/^d\d+$/.test(id)) { focus.index = +id.slice(1); focus.part = 'del'; paintFocus(); askDelete(); return; }
        if (/^t\d+$/.test(id)) {
          focus.index = +id.slice(1); focus.part = 'tile'; paintFocus();
          var it = shown[focus.index];
          if (it && it.kind === 'folder') enterFolder(it.folder);
          else if (it && it.kind === 'playlist') playlistMenu(it.playlist);
          else if (it) openLink(it);
          return;
        }
      }
      t = t.parentNode;
    }
  });

  // a app vai para segundo plano (Home, outra app): uma pasta com PIN volta a ficar trancada
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden || !openFolder || !isLocked(folderById(openFolder))) return;
    closeOverlays();
    openFolder = null; selected = {};
    render();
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
   'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].forEach(function (k) {
    try { tizen.tvinputdevice.registerKey(k); } catch (e) { }
  });
  window.addEventListener('appcontrol', function () { readLaunchData(); });

  // downloads interrompidos (a app fechou a meio): recomeçam do zero
  for (var id in files) if (files.hasOwnProperty(id) && !files[id].done) delete files[id];
  store.set('files', files);

  readLaunchData();
  dlBoot();
  paintTabs();
  lib = normLib(store.get(store.get('lastLibKey', 'lib:'), null)); // pastas da última pen, até a pen ser lida
  render();
  setOnline(false);
  readUsb(function () { poll(); });
  pumpRemote();
  setInterval(function () { readUsb(); }, 30000);
  scanDisks();
  setInterval(scanDisks, 120000);
  try { tizen.filesystem.addStorageStateChangeListener(function () { setTimeout(function () { readUsb(); scanDisks(); }, 1500); }); } catch (e) { }
})();
