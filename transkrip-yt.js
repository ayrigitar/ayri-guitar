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
    function bangunPop() {
        var d = document.createElement('div'); d.className = 'yt-pop'; d.id = 'ytpop'; d.hidden = true;
        d.setAttribute('role', 'group'); d.setAttribute('aria-label', 'Pemutar video YouTube');
        d.innerHTML = '<div class="yt-bar"><span class="yt-ttl">Video</span><button type="button" class="yt-x" aria-label="Tutup video">&times;</button></div><div class="yt-body"></div><div class="yt-blok" hidden role="status"></div>';
        document.body.appendChild(d);
        pop = { el: d, bar: d.firstChild, body: d.children[1], blok: d.children[2], ttl: d.querySelector('.yt-ttl'), x: d.querySelector('.yt-x') };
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
    }
    function bukaPop(on) { pop.el.hidden = !on; }
    function blok(teks) { pop.blok.hidden = !teks; pop.blok.innerHTML = teks ? '<span></span>' : ''; if (teks) pop.blok.firstChild.textContent = teks; }
    function bersihPop() {
        hand = { state: function () {}, error: function () {} };
        if (player) { try { player.destroy(); } catch (e) {} player = null; }
        pop.body.innerHTML = ''; blok(''); bukaPop(false);
    }
    function tutupVideo() {
        if (sibuk) { batal = true; if (rekam) rekam.stop(); }
        AT.lepasPemutar(); bersihPop();
        if (!sibuk) { $('app').hidden = true; $('drop').hidden = false; tampil(els.wrap, true); }
    }

    /* ---------- hasil tersimpan ---------- */
    function kunci(id) { return 'ayri-yt:' + id; }
    function ambil(id) { try { var j = JSON.parse(localStorage.getItem(kunci(id)) || 'null'); return j && Array.isArray(j.segs) && j.segs.length ? j : null; } catch (e) { return null; } }
    function simpan(id) { try { localStorage.setItem(kunci(id), JSON.stringify(AT.hasil())); } catch (e) {} }

    /* ---------- panel ---------- */
    function tampil(el, on) { if (el) el.hidden = !on; }
    function pesan(t) { els.msg.textContent = t || ''; }
    function nama(g) { return AT.nama(g); }
    function catatan(t) { var e = $('adjm'); if (e) e.textContent = t; } /* baris status di bawah chord besar */
    function bukaPanel() { tampil(els.panel, true); tampil(els.wrap, false); tampil(els.drop, false); pesan(''); ulangDicek(); }
    function tutupPanel() { tampil(els.panel, false); tampil(els.live, false); els.mulai.disabled = false; }
    function ulangDicek() { var id = TL.idYoutube(els.url.value); tampil(els.ulang, !!(id && ambil(id))); els.mulai.textContent = id && ambil(id) ? 'Buka hasil tersimpan' : 'Analisis video'; }

    async function bukaTersimpan(id) {
        var c = ambil(id); if (!c) return false;
        pesan('Membuka hasil tersimpan…'); els.mulai.disabled = true;
        try {
            AT.lepasPemutar();
            player = await bikinPemutar(id);
            var be = Backend(player); hand = { state: be.state, error: function (code) { pesan(galatVideo(code)); } };
            AT.pakaiPemutar(be); AT.bukaTersimpan(c, c.name || 'Video ' + id);
            pop.ttl.textContent = c.name || 'Video'; tutupPanel();
        } catch (e) { pesan(e && e.message || 'Gagal membuka video.'); tutupVideo(); }
        els.mulai.disabled = false; return true;
    }

    function lajuPilihan() { var el = document.querySelector('input[name="lvlaju"]:checked'); return el && el.value === '2' ? 2 : 1; }
    /* tab ini sedang tidak dilihat saat chord siap: judul tab berubah dan (bila diizinkan) notifikasi */
    function kabari(judul) {
        if (!document.hidden) return;
        var t0 = document.title; document.title = '✓ Chord siap · ' + t0;
        document.addEventListener('visibilitychange', function f() { if (!document.hidden) { document.title = t0; document.removeEventListener('visibilitychange', f); } });
        try { if (root.Notification && root.Notification.permission === 'granted') new root.Notification('Chord siap', { body: judul, icon: 'icon-192.png', tag: 'ayri-transkrip' }); } catch (e) {}
    }

    async function analisis(id) {
        if (sibuk) return;
        pesan(''); batal = false;
        var laju = lajuPilihan(), stream;
        try { localStorage.setItem('ayri-yt-laju', String(laju)); } catch (e) {}
        try { stream = await TL.tangkap(); }
        catch (e) { pesan(e && e.name === 'NotAllowedError' ? 'Pembagian dibatalkan.' : 'Browser tidak bisa membagikan tab: ' + (e && e.message || e)); return; }
        try { if (root.Notification && root.Notification.permission === 'default') root.Notification.requestPermission().catch(function () {}); } catch (e) {}
        sibuk = true; els.mulai.disabled = true; els.ulang.hidden = true; els.panel.classList.add('lv--jalan');
        var nStart = null, stall = null, cuts = [], videoSelesai = false, selesai, tunggu = new Promise(function (r) { selesai = r; }), total = 0, sr = 22050;
        /* waktu rekaman (detik sejak tangkap mulai) -> waktu video: buang sebelum video mulai dan bagian henti, lalu kali laju */
        function keVideo(t) {
            var s = t * sr - (nStart || 0);
            cuts.forEach(function (c) { if (c[1] <= t * sr) s -= c[1] - c[0]; });
            return Math.max(0, s / sr * laju);
        }
        tampil(els.live, true); els.bar.value = 0; els.t.textContent = '0:00'; els.stat.textContent = '';
        try {
            rekam = await TL.mulai(stream, {
                status: function (t) { els.stat.textContent = t; },
                waktu: function () { var v = nStart === null ? 0 : keVideo(rekam ? rekam.detik() : 0); els.t.textContent = TL.mmss(v) + (total ? ' / ' + TL.mmss(total) : ''); if (total) els.bar.value = Math.min(100, 100 * v / total); },
                hasil: function (h) { if (nStart === null) return; AT.isiLive(TL.gabung(h.frozen, h.live).map(function (g) { return { r: g.r, k: g.k, t0: keVideo(g.t0), t1: keVideo(g.t1) }; }).filter(function (g) { return g.t1 > g.t0; })); },
                galat: pesan, selesai: function (a) { selesai(a); }
            });
            sr = rekam.sr;
        } catch (e) {
            sibuk = false; tampil(els.live, false); els.mulai.disabled = false; els.panel.classList.remove('lv--jalan');
            pesan(e && e.message === 'tanpa-audio' ? 'Audionya tidak ikut terbagi. Ulangi, pilih tab ini, lalu centang "Bagikan audio tab" di dialog browser.' : 'Gagal memulai: ' + (e && e.message || e));
            return;
        }
        var nomor = function () { return rekam ? rekam.nomor() : 0; };
        AT.lepasPemutar();
        try { player = await bikinPemutar(id); }
        catch (e) { rekam.stop(); await tunggu; rekam.lepas(); rekam = null; sibuk = false; tampil(els.live, false); els.panel.classList.remove('lv--jalan'); els.mulai.disabled = false; tutupVideo(); pesan(e && e.message || 'Video gagal dimuat.'); return; }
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
            error: function (c) { pesan(galatVideo(c)); batal = true; if (rekam) rekam.stop(); }
        };
        /* tampilan transkrip langsung terbuka; chord terisi sambil video berjalan */
        AT.pakaiPemutar(be); AT.mulaiLive(judul, total);
        AT.catat(laju === 2 ? 'Menganalisis cepat (2×)… chord terisi sambil video berjalan.' : 'Menganalisis… chord terisi sambil video berjalan (tertinggal 3–5 detik). Silakan ikut main.', 8000);
        blok(laju === 2 ? 'Menganalisis 2× · jangan dijeda' : 'Menganalisis · jangan dijeda atau digeser');
        try { player.seekTo(0, true); player.setPlaybackRate(laju); player.playVideo(); } catch (e) {}
        await tunggu;
        var mentah = rekam.pcm(); rekam.lepas(); rekam = null;
        tampil(els.live, false); be.kunci(false);
        if (batal) { sibuk = false; els.mulai.disabled = false; els.panel.classList.remove('lv--jalan'); tutupVideo(); return; }
        var pcm = TL.susunPCM(mentah, sr, nStart === null ? 0 : nStart, cuts, total / laju); mentah = null;
        if (pcm.length * laju < TL.C.MINPCM * sr) { sibuk = false; els.mulai.disabled = false; els.panel.classList.remove('lv--jalan'); tutupVideo(); pesan('Rekaman terlalu singkat (kurang dari ' + TL.C.MINPCM + ' detik) untuk dianalisis.'); return; }
        var durasi = Math.min(total || 1e9, pcm.length / sr * laju), geser = videoSelesai && total ? Math.abs(pcm.length / sr * laju - total) : 0;
        blok('Merapikan chord…'); pesan('');
        try { player.pauseVideo(); player.setPlaybackRate(1); player.seekTo(0, true); } catch (e) {}
        try {
            await AT.bukaPCM(pcm, sr, judul, durasi, laju);
            pcm = null; simpan(id);
            tutupPanel(); kabari(judul);
            if (!videoSelesai) catatan('Dihentikan sebelum video selesai: chord hanya sampai ' + TL.mmss(durasi) + '.');
            else if (geser > 3) catatan('Panjang rekaman berbeda ' + Math.round(geser) + ' detik dari video (mungkin ada iklan). Bila chord terasa bergeser, pakai tombol Waktu atau Analisis ulang.');
            else AT.catat('Chord sudah dirapikan. Tekan putar untuk mulai dari awal.', 5000);
        } catch (e) { pesan('Analisis gagal: ' + (e && e.message || e)); }
        blok(''); sibuk = false; els.mulai.disabled = false; els.panel.classList.remove('lv--jalan');
    }

    function pasang() {
        els = { wrap: $('livewrap'), btn: $('livebtn'), panel: $('livep'), url: $('lvurl'), mulai: $('lvmulai'), ulang: $('lvulang'), live: $('lvlive'), t: $('lvt'), bar: $('lvbar'), stat: $('lvstat'), stop: $('lvstop'), batal: $('lvbatal'), tutup: $('lvx'), msg: $('lvm'), drop: $('drop') };
        if (!els.btn || !TL.bisa()) return;
        bangunPop(); tampil(els.wrap, true);
        try { if (localStorage.getItem('ayri-yt-laju') === '2') { var r2 = document.querySelector('input[name="lvlaju"][value="2"]'); if (r2) r2.checked = true; } } catch (e) {}
        els.btn.addEventListener('click', bukaPanel);
        els.tutup.addEventListener('click', function () { if (sibuk) { batal = true; if (rekam) rekam.stop(); } tutupPanel(); tampil(els.wrap, true); if ($('app').hidden) tampil(els.drop, true); });
        els.url.addEventListener('input', ulangDicek);
        els.url.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); els.mulai.click(); } });
        els.mulai.addEventListener('click', function () {
            var id = TL.idYoutube(els.url.value);
            if (!id) { pesan('Tautan YouTube tidak dikenali. Tempel alamat video, misalnya https://www.youtube.com/watch?v=…'); return; }
            if (ambil(id)) bukaTersimpan(id); else analisis(id);
        });
        els.ulang.addEventListener('click', function () { var id = TL.idYoutube(els.url.value); if (id) { try { localStorage.removeItem(kunci(id)); } catch (e) {} ulangDicek(); analisis(id); } });
        els.stop.addEventListener('click', function () { if (rekam) rekam.stop(); });
        els.batal.addEventListener('click', function () { batal = true; if (rekam) rekam.stop(); });
    }
    pasang();
})(window);
