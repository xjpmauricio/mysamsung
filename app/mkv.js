/* mysamsung (TV) — lê as faixas de um ficheiro MKV (só o cabeçalho): língua, nome, forçadas, codec.
 * A TV (AVPlay) mostra as faixas de legendas sem a língua; esta informação está no próprio ficheiro.
 * Mkv.parse(bytes) → { tracks: [...], seekTracks } (usado também nos testes no PC, em Node).
 * Mkv.read(path, cb) → cb([{ type: 'video'|'audio'|'subtitle', num, lang, name, forced, def, codec, channels, width, height, dispW, dispH }]) ou cb(null). */
(function (root) {
  'use strict';

  var ID = {
    EBML: 0x1A45DFA3, SEGMENT: 0x18538067, SEEKHEAD: 0x114D9B74, SEEK: 0x4DBB, SEEKID: 0x53AB, SEEKPOS: 0x53AC,
    TRACKS: 0x1654AE6B, ENTRY: 0xAE, NUM: 0xD7, TYPE: 0x83, CODEC: 0x86, LANG: 0x22B59C, LANG_IETF: 0x22B59D,
    NAME: 0x536E, FORCED: 0x55AA, DEFAULT: 0x88, AUDIO: 0xE1, CHANNELS: 0x9F, VIDEO: 0xE0, PIXW: 0xB0, PIXH: 0xBA, DISPW: 0x54B0, DISPH: 0x54BA, DISPUNIT: 0x54B2, CLUSTER: 0x1F43B675
  };
  var TYPES = { 1: 'video', 2: 'audio', 17: 'subtitle' };

  // número de tamanho variável do EBML; keepMarker = true para os IDs
  function vint(b, p, keepMarker) {
    var first = b[p];
    if (first === undefined) return null;
    var len = 1, mask = 0x80;
    while (len <= 8 && !(first & mask)) { len++; mask >>= 1; }
    if (len > 8 || p + len > b.length) return null;
    var v = keepMarker ? first : first & (mask - 1), unknown = (first & (mask - 1)) === mask - 1;
    for (var i = 1; i < len; i++) { v = v * 256 + b[p + i]; if (b[p + i] !== 0xFF) unknown = false; }
    return { v: v, len: len, unknown: !keepMarker && unknown };
  }
  function uint(b, p, n) { var v = 0; for (var i = 0; i < n; i++) v = v * 256 + b[p + i]; return v; }
  function str(b, p, n) {
    var s = '';
    for (var i = 0; i < n; i++) { if (!b[p + i]) break; s += String.fromCharCode(b[p + i]); }
    try { return decodeURIComponent(escape(s)); } catch (e) { return s; } // UTF-8
  }

  // percorre os elementos entre [p, end): cb(id, dataStart, size) — devolve false para parar
  function each(b, p, end, cb) {
    while (p < end) {
      var id = vint(b, p, true); if (!id) return;
      var sz = vint(b, p + id.len, false); if (!sz) return;
      var data = p + id.len + sz.len, size = sz.unknown ? end - data : sz.v;
      if (cb(id.v, data, size) === false) return;
      if (sz.unknown) return;
      p = data + size;
    }
  }

  function parseTracks(b, p, end) {
    var out = [];
    each(b, p, Math.min(end, b.length), function (id, d, n) {
      if (id !== ID.ENTRY) return;
      var t = { type: null, num: 0, lang: 'eng', name: '', forced: false, def: true, codec: '', channels: 0 };
      each(b, d, d + n, function (cid, cd, cn) {
        if (cid === ID.NUM) t.num = uint(b, cd, cn);
        else if (cid === ID.TYPE) t.type = TYPES[uint(b, cd, cn)] || 'other';
        else if (cid === ID.CODEC) t.codec = str(b, cd, cn);
        else if (cid === ID.LANG) t.lang = str(b, cd, cn);           // por omissão "eng" (regra do Matroska)
        else if (cid === ID.LANG_IETF) t.ietf = str(b, cd, cn);
        else if (cid === ID.NAME) t.name = str(b, cd, cn);
        else if (cid === ID.FORCED) t.forced = uint(b, cd, cn) === 1;
        else if (cid === ID.DEFAULT) t.def = uint(b, cd, cn) === 1;
        else if (cid === ID.AUDIO) each(b, cd, cd + cn, function (aid, ad, an) { if (aid === ID.CHANNELS) t.channels = uint(b, ad, an); });
        else if (cid === ID.VIDEO) {
          var unit = 0;
          each(b, cd, cd + cn, function (vid, vd, vn) {
            if (vid === ID.PIXW) t.width = uint(b, vd, vn); else if (vid === ID.PIXH) t.height = uint(b, vd, vn);
            else if (vid === ID.DISPW) t.dispW = uint(b, vd, vn); else if (vid === ID.DISPH) t.dispH = uint(b, vd, vn);
            else if (vid === ID.DISPUNIT) unit = uint(b, vd, vn);
          });
          if (unit !== 0 && unit !== 3) { t.dispW = 0; t.dispH = 0; } // só píxeis ou rácio servem para o rácio da imagem
        }
      });
      if (t.ietf) t.lang = t.ietf;
      out.push(t);
    });
    return out;
  }

  // bytes do início do ficheiro → faixas; se as faixas estiverem mais à frente, diz onde (seekTracks)
  function parse(b) {
    var res = { tracks: null, seekTracks: null };
    each(b, 0, b.length, function (id, d, n) {
      if (id !== ID.SEGMENT) return;
      var segStart = d;
      each(b, d, Math.min(d + n, b.length), function (sid, sd, sn) {
        if (sid === ID.TRACKS) {
          if (sd + sn <= b.length) res.tracks = parseTracks(b, sd, sd + sn);
          else res.seekTracks = sd - 12; // começou mas não cabe: ler a partir daqui (com margem para o cabeçalho)
          return false;
        }
        if (sid === ID.SEEKHEAD) each(b, sd, sd + sn, function (kid, kd, kn) {
          if (kid !== ID.SEEK) return;
          var target = 0, pos = -1;
          each(b, kd, kd + kn, function (x, xd, xn) { if (x === ID.SEEKID) target = uint(b, xd, xn); if (x === ID.SEEKPOS) pos = uint(b, xd, xn); });
          if (target === ID.TRACKS && pos >= 0) res.seekTracks = segStart + pos;
        });
        if (sid === ID.CLUSTER) return false;
      });
      return false;
    });
    return res;
  }

  // a partir de uma posição onde começa o elemento Tracks
  function parseAt(b) {
    var id = vint(b, 0, true), sz = id && vint(b, id.len, false);
    if (!id || id.v !== ID.TRACKS || !sz) return null;
    return parseTracks(b, id.len + sz.len, id.len + sz.len + sz.v);
  }

  // ---------- na TV: ler o ficheiro ----------
  var cache = {};
  function read(path, cb) {
    if (cache[path]) { cb(cache[path]); return; }
    if (!/\.(mkv|mka|webm)$/i.test(path) || !root.tizen) { cb(null); return; }
    function done(t) { if (t && t.length) cache[path] = t; cb(t && t.length ? t : null); }
    try {
      tizen.filesystem.resolve(path, function (f) {
        f.openStream('r', function (fs) {
          try {
            var head = fs.readBytes(Math.min(f.fileSize, 1048576)), r = parse(head);
            if (r.tracks) { fs.close(); done(r.tracks); return; }
            if (r.seekTracks !== null && r.seekTracks < f.fileSize) {
              fs.position = r.seekTracks;
              var more = fs.readBytes(Math.min(262144, f.fileSize - r.seekTracks));
              fs.close();
              done(parseAt(more));
              return;
            }
            fs.close();
            done(null);
          } catch (e) { try { fs.close(); } catch (e2) { } done(null); }
        }, function () { done(null); }, 'UTF-8');
      }, function () { done(null); }, 'r');
    } catch (e) { done(null); }
  }

  // ---------- duração (segundos) de um MKV (Segment Info) ou MP4/MOV (caixa mvhd) ----------
  function float(b, p, n) {
    var buf = new ArrayBuffer(n), u = new Uint8Array(buf);
    for (var i = 0; i < n; i++) u[i] = b[p + i];
    var dv = new DataView(buf);
    return n === 4 ? dv.getFloat32(0) : n === 8 ? dv.getFloat64(0) : 0;
  }
  function mkvDuration(b) {
    var out = 0;
    each(b, 0, b.length, function (id, d, n) {
      if (id !== ID.SEGMENT) return;
      each(b, d, Math.min(d + n, b.length), function (sid, sd, sn) {
        if (sid === 0x1549A966) { // Info
          var scale = 1000000, dur = 0;
          each(b, sd, Math.min(sd + sn, b.length), function (iid, idd, inn) {
            if (iid === 0x2AD7B1) scale = uint(b, idd, inn);       // TimecodeScale (ns)
            else if (iid === 0x4489) dur = float(b, idd, inn);     // Duration (em unidades de TimecodeScale)
          });
          out = dur * scale / 1e9;
          return false;
        }
        if (sid === ID.CLUSTER) return false;
      });
      return false;
    });
    return out > 0 && isFinite(out) ? out : 0;
  }
  function mp4Duration(b) {
    // procura "mvhd" (o cabeçalho do filme: escala de tempo e duração)
    for (var i = 4; i + 32 < b.length; i++) {
      if (b[i] !== 0x6D || b[i + 1] !== 0x76 || b[i + 2] !== 0x68 || b[i + 3] !== 0x64) continue;
      var p = i + 4, v = b[p], scale, dur;
      if (v === 1) { scale = uint(b, p + 20, 4); dur = uint(b, p + 24, 8); }
      else { scale = uint(b, p + 12, 4); dur = uint(b, p + 16, 4); }
      if (scale > 0 && dur > 0) return dur / scale;
    }
    return 0;
  }
  var durCache = {};
  function duration(path, cb) {
    if (durCache[path]) { cb(durCache[path]); return; }
    var isMkv = /\.(mkv|mka|webm)$/i.test(path), isMp4 = /\.(mp4|m4v|mov|3gp)$/i.test(path);
    if ((!isMkv && !isMp4) || !root.tizen) { cb(0); return; }
    function done(s) { if (s > 0) durCache[path] = s; cb(s || 0); }
    try {
      tizen.filesystem.resolve(path, function (f) {
        f.openStream('r', function (fs) {
          try {
            var size = f.fileSize, head = fs.readBytes(Math.min(size, isMkv ? 262144 : 1048576));
            var s = isMkv ? mkvDuration(head) : mp4Duration(head);
            // MP4 sem "faststart": o mvhd está no fim do ficheiro
            if (!s && isMp4 && size > head.length) {
              var n = Math.min(size, 4194304);
              fs.position = size - n;
              s = mp4Duration(fs.readBytes(n));
            }
            fs.close();
            done(s);
          } catch (e) { try { fs.close(); } catch (e2) { } done(0); }
        }, function () { done(0); }, 'UTF-8');
      }, function () { done(0); }, 'r');
    } catch (e) { done(0); }
  }

  root.Mkv = { parse: parse, parseAt: parseAt, read: read, duration: duration, mkvDuration: mkvDuration, mp4Duration: mp4Duration };
})(typeof window !== 'undefined' ? window : this);
