/* Transkrip chord LIVE dari audio tab browser (PC, Chrome/Edge) untuk transkrip.html.
   Alurnya: pengguna membagikan tab (atau tab ini dengan video YouTube tertanam) beserta audionya lewat dialog resmi browser.
   Suara diambil per potongan, setiap beberapa detik 12 detik terakhir dianalisis oleh jaringan Chord-CNN-LSTM yang sama dengan
   halaman Transkrip (satu model, satu Worker yang tetap hidup), lalu chord terbaru ditampilkan dengan jeda sekitar 3-5 detik.
   Semua dihitung di perangkat. Suara tidak diputar ulang, tidak diunggah, dan tidak ditulis ke berkas: hanya ada di memori
   selama sesi, dipakai untuk "Rapikan" (analisis penuh), lalu dibuang. Yang bisa disimpan hanya daftar chord (.json). */
(function (root) {
    'use strict';
    var C = {
        SR: 22050,      /* laju sampel CQT model: tanpa resampling */
        WIN: 12,        /* detik suara terakhir yang dianalisis tiap putaran */
        TICK: 2,        /* jarak antar putaran (detik suara) */
        MIN: 4,         /* analisis mulai setelah sekian detik suara terkumpul */
        MINPCM: 20,     /* rekaman lebih pendek dari ini (detik) tidak dianalisis penuh */
        TAHAN: 4,       /* chord yang lebih tua dari ini dibekukan; ujung jendela masih boleh berubah */
        LAG: 2,         /* chord "sekarang" dibaca sekian detik sebelum ujung jendela (ujung kurang pasti: tidak ada konteks sesudahnya) */
        MAKS: 600,      /* batas rekaman, sama dengan batas lagu di halaman ini (10 menit) */
        GERBANG: 0.003  /* RMS 1 detik terakhir di bawah ini dianggap hening: tampil "-", bukan menebak */
    };

    /* ---------- fungsi murni (diuji di Node) ---------- */
    function jendela(total, sr) { return { mulai: Math.max(0, total - Math.round(C.WIN * sr)), akhir: total }; }
    function rms(a, i0, i1) {
        i0 = Math.max(0, i0 | 0); i1 = Math.min(a.length, i1 | 0);
        if (i1 <= i0) return 0;
        var s = 0, i; for (i = i0; i < i1; i++) s += a[i] * a[i];
        return Math.sqrt(s / (i1 - i0));
    }
    function tambah(list, g) {
        var last = list[list.length - 1];
        if (last && last.r === g.r && last.k === g.k && g.t0 - last.t1 < 0.05) last.t1 = g.t1;
        else list.push({ r: g.r, k: g.k, t0: g.t0, t1: g.t1 });
        return list;
    }
    /* st = {frozen, upto}; winSegs waktu relatif jendela. Chord yang cukup tua dibekukan, sisanya ("live") diganti tiap putaran. */
    function susun(st, winSegs, winStart, tEnd) {
        var freezeTo = Math.max(st.upto, tEnd - C.TAHAN), frozen = st.frozen.map(function (g) { return { r: g.r, k: g.k, t0: g.t0, t1: g.t1 }; }), live = [];
        winSegs.forEach(function (w) {
            var t0 = w.t0 + winStart, t1 = w.t1 + winStart;
            var a = Math.max(t0, st.upto), b = Math.min(t1, freezeTo), c = Math.max(t0, freezeTo);
            if (b - a > 0.001) tambah(frozen, { r: w.r, k: w.k, t0: a, t1: b });
            if (t1 - c > 0.001) tambah(live, { r: w.r, k: w.k, t0: c, t1: t1 });
        });
        return { frozen: frozen, upto: freezeTo, live: live };
    }
    /* bekuan + ujung jadi satu daftar; chord sama yang bersebelahan digabung */
    function gabung(frozen, live) { var out = []; frozen.concat(live).forEach(function (g) { tambah(out, g); }); return out; }
    function cari(list, t) {
        var i; for (i = list.length - 1; i >= 0; i--) if (t >= list[i].t0 && t < list[i].t1) return list[i];
        return null;
    }
    /* chord "sekarang": dibaca LAG detik sebelum ujung rekaman; kosong bila belum ada */
    function saatIni(frozen, live, tEnd) {
        var t = tEnd - C.LAG;
        return cari(live, t) || cari(frozen, t);
    }
    function sepi(pcm, n, sr) { return rms(pcm, n - sr, n) < C.GERBANG; }
    /* Rekaman mentah -> suara yang sejajar dengan waktu video: buang sebelum video mulai (nStart) dan tiap henti/buffering (cuts = [[dari, sampai]]
       dalam nomor sampel, saat itu tidak ada suara), lalu bila masih lebih panjang dari video (iklan di depan), ambil bagian akhirnya saja. */
    function susunPCM(pcm, sr, nStart, cuts, durSec) {
        var drop = [[0, Math.max(0, nStart | 0)]].concat((cuts || []).map(function (c) { return [c[0] | 0, c[1] | 0]; })).sort(function (x, y) { return x[0] - y[0]; });
        var parts = [], pos = 0, total = 0;
        drop.forEach(function (d) {
            var a = Math.max(pos, Math.min(pcm.length, d[0])), b = Math.min(pcm.length, Math.max(d[1], a));
            if (a > pos) { parts.push(pcm.subarray(pos, a)); total += a - pos; }
            pos = Math.max(pos, b);
        });
        if (pos < pcm.length) { parts.push(pcm.subarray(pos)); total += pcm.length - pos; }
        var out = new Float32Array(total), o = 0;
        parts.forEach(function (p) { out.set(p, o); o += p.length; });
        var maks = Math.round(durSec * sr);
        return durSec > 0 && out.length > maks + 3 * sr ? out.subarray(out.length - maks) : out;
    }
    /* id video dari berbagai bentuk tautan YouTube; null bila bukan YouTube */
    function idYoutube(teks) {
        var s = String(teks || '').trim(), m, u;
        if (/^[\w-]{11}$/.test(s)) return s;
        if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
        try { u = new URL(s); } catch (e) { return null; }
        var h = u.hostname.replace(/^www\.|^m\.|^music\./, '');
        if (h === 'youtu.be') { m = u.pathname.match(/^\/([\w-]{11})(?:$|\/)/); return m ? m[1] : null; }
        if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
            if (u.pathname === '/watch') { m = (u.searchParams.get('v') || '').match(/^[\w-]{11}$/); return m ? m[0] : null; }
            m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})(?:$|\/)/); return m ? m[1] : null;
        }
        return null;
    }
    function mmss(s) { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }

    var api = { C: C, jendela: jendela, rms: rms, susun: susun, gabung: gabung, cari: cari, saatIni: saatIni, sepi: sepi, susunPCM: susunPCM, idYoutube: idYoutube, mmss: mmss };
    if (typeof module === 'object' && module.exports) { module.exports = api; }
    if (typeof document === 'undefined') return;
    root.TranskripLive = api;

    /* ---------- mesin: tangkap suara + analisis berkala ---------- */
    var BASE = (function () { var s = document.currentScript; return s ? s.src.replace(/[^/]*$/, '') : ''; })();
    var table = null;
    function tabel() {
        if (table) return Promise.resolve(table);
        return fetch(BASE + 'transkrip-ai/chords.json').then(function (r) { return r.json(); }).then(function (t) { table = t; return t; });
    }
    function tanya(w, msg, transfer) {
        return new Promise(function (ok, gagal) {
            w.onmessage = function (e) { if (e.data.progress !== undefined) return; if (e.data.ok) ok(e.data); else gagal(new Error(e.data.error || 'worker')); };
            w.onerror = function (e) { gagal(new Error(e.message || 'worker')); };
            w.postMessage(msg, transfer || []);
        });
    }
    function bisa() {
        return !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia && root.AudioWorkletNode && root.Worker && root.WebAssembly && root.ChordNet && !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent));
    }

    /* cb: status(teks), hasil({frozen, live, now, tEnd, hening}), selesai(alasan), galat(teks). Mengembalikan {stop, pcm, lepas, detik}. */
    async function mulai(stream, cb) {
        var tracks = stream.getAudioTracks();
        if (!tracks.length) { stream.getTracks().forEach(function (t) { t.stop(); }); throw new Error('tanpa-audio'); }
        stream.getVideoTracks().forEach(function (t) { try { t.applyConstraints({ frameRate: 1, width: 320, height: 180 }).catch(function () {}); } catch (e) {} });
        var ctx;
        try { ctx = new root.AudioContext({ sampleRate: C.SR }); } catch (e) { ctx = new root.AudioContext(); }
        var sr = ctx.sampleRate;
        await ctx.audioWorklet.addModule(BASE + 'transkrip-live-worklet.js');
        var src = ctx.createMediaStreamSource(new MediaStream(tracks)), node = new root.AudioWorkletNode(ctx, 'ayri-tangkap'), diam = ctx.createGain();
        diam.gain.value = 0; /* simpul harus tersambung agar diproses; gain 0 = tidak ada suara ganda */
        src.connect(node); node.connect(diam); diam.connect(ctx.destination);
        var chunks = [], n = 0, terakhir = 0, sibuk = false, henti = false, st = { frozen: [], upto: 0 }, w = null, modelSiap = false, tLabel = -1;
        var maks = Math.round(C.MAKS * sr);

        function ambil(a, b) {
            var out = new Float32Array(b - a), pos = 0, i, ch, s0, s1;
            for (i = 0; i < chunks.length && pos < out.length; i++) {
                ch = chunks[i]; s0 = i * 4096; s1 = s0 + ch.length;
                if (s1 <= a || s0 >= b) continue;
                var from = Math.max(a, s0) - s0, to = Math.min(b, s1) - s0;
                out.set(ch.subarray(from, to), Math.max(a, s0) - a);
            }
            return out;
        }
        async function putaran() {
            if (sibuk || henti || n < C.MIN * sr || n - terakhir < C.TICK * sr) return;
            sibuk = true; terakhir = n;
            var j = jendela(n, sr), y = ambil(j.mulai, j.akhir), tEnd = n / sr;
            try {
                if (sepi(y, y.length, sr)) { cb.hasil({ frozen: st.frozen, live: [], now: null, tEnd: tEnd, hening: true }); }
                else {
                    if (!w) w = new Worker(BASE + 'transkrip-ai/worker.js');
                    if (!modelSiap) cb.status('Memuat model chord (sekali saja, ±4,7 MB)…');
                    var c = await tanya(w, { cmd: 'cqt', y: y, sr: sr }, [y.buffer]);
                    var r = await tanya(w, { cmd: 'models', cqt: c.cqt, frames: c.frames, m: [0] }, [c.cqt.buffer]);
                    if (!modelSiap) { modelSiap = true; cb.status(''); }
                    var tb = await tabel();
                    var segs = root.ChordNet.toSegs(tb, root.ChordNet.decode(tb, r.sum, c.frames), 512 / 22050);
                    if (!henti) {
                        st = susun(st, segs, j.mulai / sr, tEnd);
                        cb.hasil({ frozen: st.frozen, live: st.live, now: saatIni(st.frozen, st.live, tEnd), tEnd: tEnd, hening: false });
                    }
                }
            } catch (e) { if (!henti) { cb.galat('Mesin chord gagal jalan: ' + (e && e.message || e)); akhiri('galat'); } }
            sibuk = false;
        }
        function akhiri(alasan) {
            if (henti) return;
            henti = true;
            try { src.disconnect(); node.disconnect(); } catch (e) {}
            try { ctx.close(); } catch (e) {}
            stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
            if (w) { w.terminate(); w = null; }
            cb.selesai(alasan);
        }
        node.port.onmessage = function (e) {
            if (henti) return;
            chunks.push(e.data); n += e.data.length;
            var d = Math.floor(n / sr); if (d !== tLabel) { tLabel = d; if (cb.waktu) cb.waktu(d); }
            if (n >= maks) { akhiri('batas'); return; }
            putaran(); /* digerakkan oleh aliran suara, bukan timer: tab ini di latar belakang dan timernya dilambatkan browser */
        };
        tracks[0].addEventListener('ended', function () { akhiri('berhenti'); });
        return {
            stop: function () { akhiri('stop'); },
            detik: function () { return n / sr; },
            nomor: function () { return n; },
            sr: sr,
            pcm: function () { return ambil(0, n); },
            lepas: function () { chunks = []; n = 0; st = { frozen: [], upto: 0 }; }
        };
    }

    /* dialog resmi browser: pengguna memilih sendiri; tab ini disorot lebih dulu (preferCurrentTab).
       senyap: tab yang dibagikan tidak terdengar dari speaker selama dibagikan, tapi suaranya tetap tertangkap (suppressLocalAudioPlayback, Chrome/Edge 109+) */
    async function tangkap(senyap) {
        return navigator.mediaDevices.getDisplayMedia({ video: true, audio: senyap ? { suppressLocalAudioPlayback: true } : true, selfBrowserSurface: 'include', preferCurrentTab: true });
    }
    function bisaSenyap() { try { return !!navigator.mediaDevices.getSupportedConstraints().suppressLocalAudioPlayback; } catch (e) { return false; } }
    /* tombol YouTube tampil di komputer; browser yang tidak bisa membagikan suara tab mendapat penjelasan di panel (transkrip-yt.js) */
    function bisaTampil() { return !!(root.Worker && root.WebAssembly && root.ChordNet && !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)); }
    api.bisa = bisa; api.bisaTampil = bisaTampil; api.bisaSenyap = bisaSenyap; api.mulai = mulai; api.tangkap = tangkap;

})(typeof window !== 'undefined' ? window : globalThis);
