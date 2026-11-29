/* Video YouTube di transkrip.html (PC, Chrome/Edge).
   Pengguna menempel tautan; video tertanam (pemutar resmi YouTube, IFrame API) tampil di jendela kecil yang bisa digeser, lalu diputar
   otomatis SEKALI dari awal sementara suara tab ditangkap lewat dialog berbagi browser dan dianalisis (transkrip-live.js). Setelah itu
   tampilan transkrip lengkap yang sama dengan file lagu terbuka, dan video itu menjadi pemutarnya (putar, jeda, geser, loop A-B, kecepatan).
   Suara hanya ada di memori selama analisis lalu dibuang; yang disimpan di browser hanya daftar chord (localStorage), sehingga tautan yang
   sama lain kali langsung terbuka tanpa analisis ulang. Tidak ada yang diunggah. */
(function (root) {
    'use strict';
    if (typeof document === 'undefined') return;
    var TL = root.TranskripLive, AT = root.AyriTranskrip;
    if (!TL || !AT) return;
    function $(id) { return document.getElementById(id); }
    var els = null, pop = null, player = null, hand = { state: function () {}, error: function () {} }, rekam = null, sibuk = false, batal = false;

    /* ---------- pemutar YouTube ---------- */
    var apiP = null;
    function muatAPI() {
        if (root.YT && root.YT.Player) return Promise.resolve();
        if (apiP) return apiP;
        apiP = new Promise(function (ok, gagal) {
            var prev = root.onYouTubeIframeAPIReady;
            root.onYouTubeIframeAPIReady = function () { try { if (prev) prev(); } catch (e) {} ok(); };
            var s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.async = true;
            s.onerror = function () { apiP = null; gagal(new Error('Pemutar YouTube tidak bisa dimuat. Periksa koneksi internet.')); };
            document.head.appendChild(s);
        });
        return apiP;
    }
    function galatVideo(c) {
        return c === 101 || c === 150 ? 'Pemilik video tidak mengizinkan video ini ditanam di halaman lain. Pakai file audio lagunya sebagai gantinya.'
            : c === 100 ? 'Video tidak ditemukan atau bersifat pribadi.' : c === 2 ? 'Tautan video tidak valid.' : 'Pemutar YouTube gagal memutar video ini (kode ' + c + ').';
    }
    function bikinPemutar(id) {
        return muatAPI().then(function () {
            return new Promise(function (ok, gagal) {
                pop.body.innerHTML = '<div id="ytel"></div>'; bukaPop(true);
                var siap = false, p = new root.YT.Player('ytel', {
                    videoId: id, host: 'https://www.youtube-nocookie.com',
                    playerVars: { rel: 0, playsinline: 1, origin: root.location.origin },
                    events: {
                        onReady: function () { siap = true; ok(p); },
                        onStateChange: function (e) { hand.state(e.data); },
                        onError: function (e) { if (!siap) gagal(new Error(galatVideo(e.data))); else hand.error(e.data); }
                    }
                });
            });
        });
    }
    /* `au` di transkrip.html memakai ini seperti elemen audio. Selama analisis dikunci: putar/jeda/geser/kecepatan dari halaman diabaikan
       supaya rekaman tetap sejajar dengan waktu video. */
    function Backend(p) {
        var emit = function () {}, state = -1, want = false, terkunci = false;
        function bisaRate() { try { return p.getAvailablePlaybackRates() || [0.5, 0.75, 1, 1.25, 1.5]; } catch (e) { return [0.5, 0.75, 1, 1.25, 1.5]; } }
        return {
            pasang: function (fn) { emit = fn; emit('loadedmetadata'); },
            lepas: function () { emit = function () {}; bersihPop(); }, /* sumber diganti (mis. pilih file): jendela video ikut ditutup */
            t: function () { try { return p.getCurrentTime() || 0; } catch (e) { return 0; } },
            kunci: function (on) { terkunci = on; },
            seek: function (t) { if (terkunci) return; try { p.seekTo(Math.max(0, t), true); } catch (e) {} setTimeout(function () { emit('seeked'); }, 150); },
            paused: function () { return !(state === 1 || (state === 3 && want)); },
            dur: function () { try { return p.getDuration() || 0; } catch (e) { return 0; } },
            play: function () { if (terkunci) return; want = true; try { p.playVideo(); } catch (e) {} },
            pause: function () { if (terkunci) return; want = false; try { p.pauseVideo(); } catch (e) {} },
            rate: function (v) {
                if (v === undefined) { try { return p.getPlaybackRate() || 1; } catch (e) { return 1; } }
                if (terkunci) return;
                var rs = bisaRate(), best = rs[0]; rs.forEach(function (r) { if (Math.abs(r - v) < Math.abs(best - v)) best = r; });
                try { p.setPlaybackRate(best); } catch (e) {}
            },
            state: function (s) { if (s === 1) want = true; state = s; if (s === 1) emit('play'); else if (s === 2) emit('pause'); else if (s === 0) { want = false; emit('ended'); } }
        };
    }

    /* ---------- jendela video mengambang ---------- */
    /* Selama analisis, kemajuan dan tombol Hentikan/Batal ada di jendela ini (bukan di atas tampilan transkrip), supaya tata letak
       transkrip sama persis dengan saat memakai file lagu. */
    function bangunPop() {
        var d = document.createElement('div'); d.className = 'yt-pop'; d.id = 'ytpop'; d.hidden = true;
        d.setAttribute('role', 'group'); d.setAttribute('aria-label', 'Pemutar video YouTube');
        d.innerHTML = '<div class="yt-bar"><span class="yt-ttl">Video</span><button type="button" class="yt-x" aria-label="Tutup video">&times;</button></div>'
            + '<div class="yt-prog" hidden><div class="yt-pr"><span class="yt-pt" role="status">Menyiapkan…</span><button type="button" class="yt-b yt-stop" title="Hentikan sekarang dan rapikan chord yang sudah terekam">Hentikan</button><button type="button" class="yt-b yt-batal">Batal</button></div><i class="yt-pbar"><b></b></i></div>'
            + '<div class="yt-body"></div><div class="yt-blok" hidden title="Video sedang dianalisis: jangan dijeda atau digeser"></div>';
        document.body.appendChild(d);
        pop = { el: d, bar: d.querySelector('.yt-bar'), body: d.querySelector('.yt-body'), blok: d.querySelector('.yt-blok'), ttl: d.querySelector('.yt-ttl'), x: d.querySelector('.yt-x'),
            prog: d.querySelector('.yt-prog'), pt: d.querySelector('.yt-pt'), pbar: d.querySelector('.yt-pbar b'), stop: d.querySelector('.yt-stop'), batal: d.querySelector('.yt-batal') };
        var dx = 0, dy = 0, geser = false;
        pop.bar.addEventListener('pointerdown', function (e) {
            if (e.target.closest('button')) return;
            var r = d.getBoundingClientRect(); dx = e.clientX - r.left; dy = e.clientY - r.top; geser = true;
            d.style.right = 'auto'; d.style.bottom = 'auto'; d.style.left = r.left + 'px'; d.style.top = r.top + 'px';
            try { pop.bar.setPointerCapture(e.pointerId); } catch (x) {}
        });
        pop.bar.addEventListener('pointermove', function (e) {
            if (!geser) return;
            var w = d.offsetWidth, h = d.offsetHeight;
            d.style.left = Math.max(0, Math.min(root.innerWidth - w, e.clientX - dx)) + 'px';
            d.style.top = Math.max(0, Math.min(root.innerHeight - h, e.clientY - dy)) + 'px';
        });
        ['pointerup', 'pointercancel'].forEach(function (n) { pop.bar.addEventListener(n, function () { geser = false; }); });
        pop.x.addEventListener('click', tutupVideo);
        pop.stop.addEventListener('click', function () { if (rekam) rekam.stop(); });
        pop.batal.addEventListener('click', function () { batal = true; if (rekam) rekam.stop(); });
    }
    function bukaPop(on) { pop.el.hidden = !on; }
    function blok(on) { pop.blok.hidden = !on; }
    function kemajuan(teks, persen, tombol) {
        pop.prog.hidden = teks === null;
        if (teks === null) return;
        pop.pt.textContent = teks; pop.pbar.style.width = Math.max(0, Math.min(100, persen || 0)) + '%';
        pop.stop.hidden = pop.batal.hidden = !tombol;
    }
    function bersihPop() {
        hand = { state: function () {}, error: function () {} };
        if (player) { try { player.destroy(); } catch (e) {} player = null; }
        pop.body.innerHTML = ''; blok(false); kemajuan(null); bukaPop(false);
    }
    function tutupVideo() {
        if (sibuk) { batal = true; if (rekam) rekam.stop(); return; } /* analisis berhenti; sisanya dibereskan oleh analisis() */
        AT.lepasPemutar(); bersihPop(); keadaan('awal');
    }

    /* ---------- hasil tersimpan ---------- */
    function kunci(id) { return 'ayri-yt:' + id; }
    function ambil(id) { try { var j = JSON.parse(localStorage.getItem(kunci(id)) || 'null'); return j && Array.isArray(j.segs) && j.segs.length ? j : null; } catch (e) { return null; } }
    function simpan(id) { try { localStorage.setItem(kunci(id), JSON.stringify(AT.hasil())); } catch (e) {} }

    /* ---------- keadaan halaman ----------
       awal  : kotak "Pilih file lagu" + tombol YouTube
       panel : hanya panel YouTube (halaman boleh digulir)
       app   : tampilan transkrip (juga selama analisis); panel tersembunyi */
    function tampil(el, on) { if (el) el.hidden = !on; }
    function keadaan(k) {
        tampil(els.panel, k === 'panel');
        tampil(els.wrap, k === 'awal');
        if (k === 'awal') { $('app').hidden = true; tampil(els.drop, true); }
        if (k === 'panel') { $('app').hidden = true; tampil(els.drop, false); $('prog').hidden = true; }
        if (k === 'app') { $('app').hidden = false; tampil(els.drop, false); }
        var m = document.querySelector('main.app'); if (m) m.classList.toggle('lv-gulir', k === 'panel');
    }
    function pesan(t) { els.msg.textContent = t || ''; }
    function galat(t) { if (els.panel.hidden) keadaan('panel'); pesan(t); }
    function catatan(t) { var e = $('adjm'); if (e) e.textContent = t; } /* baris status di bawah chord besar */
    function bukaPanel() { keadaan('panel'); pesan(''); ulangDicek(); setTimeout(function () { els.url.focus(); }, 0); }
    function ulangDicek() {
        var id = TL.idYoutube(els.url.value), ada = !!(id && ambil(id));
        tampil(els.ulang, ada && chromium()); els.mulai.textContent = ada ? 'Buka hasil tersimpan' : 'Analisis video';
        els.mulai.disabled = sibuk || (!ada && !chromium());
    }
    /* menangkap suara tab hanya bisa di Chrome dan Edge (dan browser Chromium lain); Firefox dan Safari hanya membagikan gambar */
    function chromium() {
        var b = navigator.userAgentData && navigator.userAgentData.brands;
        if (b && b.some(function (x) { return /Chromium|Google Chrome|Microsoft Edge/.test(x.brand); })) return true;
        return /Chrome\/\d+|Edg\/\d+/.test(navigator.userAgent) && !/Firefox|FxiOS|OPR\/|SamsungBrowser/.test(navigator.userAgent);
    }

    async function bukaTersimpan(id) {
        var c = ambil(id); if (!c) return false;
        pesan('Membuka hasil tersimpan…'); els.mulai.disabled = true;
        try {
            AT.lepasPemutar();
            player = await bikinPemutar(id);
            var be = Backend(player); hand = { state: be.state, error: function (code) { catatan(galatVideo(code)); } };
            AT.pakaiPemutar(be); AT.bukaTersimpan(c, c.name || 'Video ' + id);
            pop.ttl.textContent = c.name || 'Video'; keadaan('app'); pesan('');
        } catch (e) { AT.lepasPemutar(); bersihPop(); keadaan('panel'); pesan(e && e.message || 'Gagal membuka video.'); }
        ulangDicek(); return true;
    }

    function senyapDipilih() { var el = document.querySelector('input[name="lvsuara"]:checked'); return !!(el && el.value === 'senyap'); }
    /* tab ini sedang tidak dilihat saat chord siap: judul tab berubah dan (bila diizinkan) notifikasi */
    function kabari(judul) {
        if (!document.hidden) return;
        var t0 = document.title; document.title = '✓ Chord siap · ' + t0;
        document.addEventListener('visibilitychange', function f() { if (!document.hidden) { document.title = t0; document.removeEventListener('visibilitychange', f); } });
        try { if (root.Notification && root.Notification.permission === 'granted') new root.Notification('Chord siap', { body: judul, icon: 'icon-192.png', tag: 'ayri-transkrip' }); } catch (e) {}
    }

    async function analisis(id) {
        if (sibuk) return;
        if (!chromium()) { pesan(PESAN_BROWSER); return; }
        pesan(''); batal = false;
        var senyap = senyapDipilih(), stream;
        try { localStorage.setItem('ayri-yt-suara', senyap ? 'senyap' : 'ya'); } catch (e) {}
        try { stream = await TL.tangkap(senyap); }
        catch (e) { pesan(e && e.name === 'NotAllowedError' ? 'Pembagian dibatalkan.' : 'Browser tidak bisa membagikan tab: ' + (e && e.message || e)); return; }
        try { if (root.Notification && root.Notification.permission === 'default') root.Notification.requestPermission().catch(function () {}); } catch (e) {}
        sibuk = true; ulangDicek();
        var nStart = null, stall = null, cuts = [], videoSelesai = false, selesai, tunggu = new Promise(function (r) { selesai = r; }), total = 0, sr = 22050, status = '';
        /* waktu rekaman (detik sejak tangkap mulai) -> waktu video: buang sebelum video mulai dan bagian henti */
        function keVideo(t) {
            var s = t * sr - (nStart || 0);
            cuts.forEach(function (c) { if (c[1] <= t * sr) s -= c[1] - c[0]; });
            return Math.max(0, s / sr);
        }
        function maju() {
            var v = nStart === null ? 0 : keVideo(rekam ? rekam.detik() : 0);
            kemajuan(status || ((senyap ? 'Menganalisis tanpa suara · ' : 'Menganalisis · ') + TL.mmss(v) + (total ? ' / ' + TL.mmss(total) : '')), total ? 100 * v / total : 0, true);
        }
        function akhiri(teks) { sibuk = false; AT.lepasPemutar(); bersihPop(); galat(teks || ''); ulangDicek(); }
        try {
            rekam = await TL.mulai(stream, {
                status: function (t) { status = t; maju(); },
                waktu: maju,
                hasil: function (h) { if (nStart === null) return; AT.isiLive(TL.gabung(h.frozen, h.live).map(function (g) { return { r: g.r, k: g.k, t0: keVideo(g.t0), t1: keVideo(g.t1) }; }).filter(function (g) { return g.t1 > g.t0; })); },
                galat: function (t) { catatan(t); }, selesai: function (a) { selesai(a); }
            });
            sr = rekam.sr;
        } catch (e) {
            sibuk = false; ulangDicek();
            pesan(e && e.message === 'tanpa-audio' ? 'Audionya tidak ikut terbagi. Ulangi, pilih tab ini, lalu centang "Bagikan audio tab" di dialog browser.' : 'Gagal memulai: ' + (e && e.message || e));
            return;
        }
        var nomor = function () { return rekam ? rekam.nomor() : 0; };
        AT.lepasPemutar();
        try { player = await bikinPemutar(id); }
        catch (e) { rekam.stop(); await tunggu; rekam.lepas(); rekam = null; akhiri(e && e.message || 'Video gagal dimuat.'); return; }
        total = player.getDuration() || 0;
        var judul = ''; try { judul = player.getVideoData().title || ''; } catch (e) {}
        judul = judul || 'Video ' + id; pop.ttl.textContent = judul;
        var be = Backend(player); be.kunci(true);
        hand = {
            state: function (s) {
                if (s === 1) { if (nStart === null) nStart = nomor(); else if (stall !== null) { cuts.push([stall, nomor()]); stall = null; } }
                else if ((s === 2 || s === 3) && nStart !== null && stall === null) stall = nomor();
                else if (s === 0) { videoSelesai = true; if (rekam) rekam.stop(); }
                be.state(s);
            },
            error: function (c) { batal = true; galatAkhir = galatVideo(c); if (rekam) rekam.stop(); }
        };
        var galatAkhir = '';
        /* tampilan transkrip langsung terbuka; chord terisi sambil video berjalan */
        AT.pakaiPemutar(be); AT.mulaiLive(judul, total); keadaan('app');
        AT.catat(senyap ? 'Menganalisis tanpa suara: chord terisi sambil video berjalan. Suara kembali setelah selesai.' : 'Menganalisis: chord terisi sambil video berjalan (tertinggal 3–5 detik). Silakan ikut main.', 8000);
        blok(true); maju();
        try { player.seekTo(0, true); player.setPlaybackRate(1); player.playVideo(); } catch (e) {}
        await tunggu;
        var mentah = rekam.pcm(); rekam.lepas(); rekam = null;
        be.kunci(false);
        if (batal) { akhiri(galatAkhir); return; }
        var pcm = TL.susunPCM(mentah, sr, nStart === null ? 0 : nStart, cuts, total); mentah = null;
        if (pcm.length < TL.C.MINPCM * sr) { akhiri('Rekaman terlalu singkat (kurang dari ' + TL.C.MINPCM + ' detik) untuk dianalisis.'); return; }
        var durasi = Math.min(total || 1e9, pcm.length / sr), geser = videoSelesai && total ? Math.abs(pcm.length / sr - total) : 0;
        kemajuan('Merapikan chord…', 100, false);
        try { player.pauseVideo(); player.setPlaybackRate(1); player.seekTo(0, true); } catch (e) {}
        try {
            await AT.bukaPCM(pcm, sr, judul, durasi);
            pcm = null; simpan(id); kabari(judul);
            if (!videoSelesai) catatan('Dihentikan sebelum video selesai: chord hanya sampai ' + TL.mmss(durasi) + '.');
            else if (geser > 3) catatan('Panjang rekaman berbeda ' + Math.round(geser) + ' detik dari video (mungkin ada iklan). Bila chord terasa bergeser, pakai tombol Waktu atau Analisis ulang.');
            else AT.catat('Chord sudah dirapikan. Tekan putar untuk mulai dari awal.', 5000);
        } catch (e) { catatan('Analisis gagal: ' + (e && e.message || e)); }
        blok(false); kemajuan(null); sibuk = false; ulangDicek();
    }

    var PESAN_BROWSER = 'Browser ini belum bisa membagikan suara tab (Firefox dan Safari hanya membagikan gambar layar). Buka halaman ini di Chrome atau Edge di komputer untuk menganalisis video.';
    function pasang() {
        els = { wrap: $('livewrap'), btn: $('livebtn'), panel: $('livep'), url: $('lvurl'), mulai: $('lvmulai'), ulang: $('lvulang'), tutup: $('lvx'), msg: $('lvm'), drop: $('drop'), info: $('lvbrowser'), lain: $('ytlain') };
        if (!els.btn || !TL.bisaTampil()) return;
        bangunPop(); tampil(els.wrap, true);
        if (!chromium() && els.info) { els.info.textContent = PESAN_BROWSER; els.info.hidden = false; }
        try { if (localStorage.getItem('ayri-yt-suara') === 'senyap') { var r2 = document.querySelector('input[name="lvsuara"][value="senyap"]'); if (r2) r2.checked = true; } } catch (e) {}
        /* browser tanpa dukungan senyap (suppressLocalAudioPlayback): pilihan itu disembunyikan */
        if (!TL.bisaSenyap()) { var rs = document.querySelector('input[name="lvsuara"][value="senyap"]'); if (rs) { rs.closest('label').hidden = true; } var ry = document.querySelector('input[name="lvsuara"][value="ya"]'); if (ry) ry.checked = true; }
        els.btn.addEventListener('click', bukaPanel);
        els.tutup.addEventListener('click', function () { keadaan(player ? 'app' : 'awal'); });
        els.url.addEventListener('input', ulangDicek);
        els.url.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); if (!els.mulai.disabled) els.mulai.click(); } });
        els.mulai.addEventListener('click', function () {
            var id = TL.idYoutube(els.url.value);
            if (!id) { pesan('Tautan YouTube tidak dikenali. Tempel alamat video, misalnya https://www.youtube.com/watch?v=…'); return; }
            if (ambil(id)) bukaTersimpan(id); else analisis(id);
        });
        els.ulang.addEventListener('click', function () { var id = TL.idYoutube(els.url.value); if (id) { try { localStorage.removeItem(kunci(id)); } catch (e) {} ulangDicek(); analisis(id); } });
        /* dari daftar chord: buka panel untuk video lain (video yang sedang terbuka dijeda, tetap bisa kembali lewat Tutup) */
        if (els.lain) { els.lain.hidden = false; els.lain.addEventListener('click', function () { var d = $('dr-list'); if (d) d.hidden = true; if (player) { try { player.pauseVideo(); } catch (e) {} } bukaPanel(); }); }
    }
    pasang();
})(window);
