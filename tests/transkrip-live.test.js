'use strict';
/* Transkrip live (transkrip-live.js): jendela, penyusunan chord antar putaran, hening, tautan YouTube, dan pemasangan di halaman. */
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path');
const { baca, REPO } = require('./helper');
const L = require(path.join(REPO, 'transkrip-live.js'));
const C = L.C;
const g = (r, k, t0, t1) => ({ r, k, t0, t1 });

test('jendela: 12 detik terakhir, atau semuanya bila rekaman masih pendek', () => {
    const sr = 22050;
    assert.deepEqual(L.jendela(5 * sr, sr), { mulai: 0, akhir: 5 * sr });
    assert.deepEqual(L.jendela(30 * sr, sr), { mulai: 18 * sr, akhir: 30 * sr });
});

test('susun: yang tua dibekukan, ujung jendela boleh berubah di putaran berikutnya', () => {
    let st = { frozen: [], upto: 0 };
    /* putaran 1: rekaman 6 detik, C 0-3, G 3-6 */
    let h = L.susun(st, [g(0, 'maj', 0, 3), g(7, 'maj', 3, 6)], 0, 6);
    assert.equal(h.upto, 6 - C.TAHAN);
    assert.deepEqual(h.frozen.map(x => [x.r, x.t0, x.t1]), [[0, 0, 2]]);
    assert.deepEqual(h.live.map(x => [x.r, x.t0, x.t1]), [[0, 2, 3], [7, 3, 6]]);
    /* putaran 2: ujung tadi ternyata salah dengar; jendela baru (mulai 0, akhir 8.5) mengoreksinya */
    h = L.susun({ frozen: h.frozen, upto: h.upto }, [g(0, 'maj', 0, 3), g(9, 'min', 3, 6), g(5, 'maj', 6, 8.5)], 0, 8.5);
    assert.deepEqual(h.frozen.map(x => [x.r, x.k, +x.t0.toFixed(2), +x.t1.toFixed(2)]), [[0, 'maj', 0, 3], [9, 'min', 3, 4.5]]);
    assert.deepEqual(h.live.map(x => [x.r, x.t0, x.t1]), [[9, 4.5, 6], [5, 6, 8.5]]);
    assert.equal(h.live[h.live.length - 1].t1, 8.5);
    /* bekuan tidak menumpuk dua kali dan tidak ada celah/tumpang tindih */
    for (let i = 1; i < h.frozen.length; i++) assert.ok(Math.abs(h.frozen[i].t0 - h.frozen[i - 1].t1) < 1e-9, 'tanpa celah');
});

test('susun: chord sama yang bersambung antar putaran digabung jadi satu', () => {
    let h = L.susun({ frozen: [], upto: 0 }, [g(0, 'maj', 0, 12)], 0, 12);
    h = L.susun({ frozen: h.frozen, upto: h.upto }, [g(0, 'maj', 0, 14.5)], 2.5, 17);
    const semua = L.gabung(h.frozen, h.live);
    assert.equal(semua.length, 1);
    assert.equal(semua[0].t0, 0);
});

test('saatIni: dibaca LAG detik sebelum ujung rekaman; kosong bila belum ada chord', () => {
    const frozen = [g(0, 'maj', 0, 4)], live = [g(7, 'maj', 4, 10)];
    assert.equal(L.saatIni(frozen, live, 10).r, 7);
    assert.equal(L.saatIni(frozen, live, 5.5).r, 0, 'ujung 5.5 - LAG 2 = 3.5 masih chord C');
    assert.equal(L.saatIni([], [], 10), null);
});

test('sepi: suara sangat pelan dianggap hening, suara biasa tidak', () => {
    const sr = 22050, hening = new Float32Array(sr * 3), nada = new Float32Array(sr * 3);
    for (let i = 0; i < nada.length; i++) nada[i] = 0.2 * Math.sin(2 * Math.PI * 220 * i / sr);
    assert.equal(L.sepi(hening, hening.length, sr), true);
    assert.equal(L.sepi(nada, nada.length, sr), false);
    const campur = new Float32Array(sr * 3); campur.set(nada.subarray(0, sr * 2)); /* detik terakhir hening */
    assert.equal(L.sepi(campur, campur.length, sr), true);
});

test('idYoutube: mengenali bentuk tautan umum dan menolak yang bukan YouTube', () => {
    const id = 'dQw4w9WgXcQ';
    for (const u of ['https://www.youtube.com/watch?v=' + id, 'https://youtube.com/watch?v=' + id + '&t=30s', 'https://m.youtube.com/watch?v=' + id, 'https://youtu.be/' + id + '?si=abc',
        'https://www.youtube.com/shorts/' + id, 'https://www.youtube.com/embed/' + id, 'https://www.youtube.com/live/' + id, 'youtube.com/watch?v=' + id, id, 'https://music.youtube.com/watch?v=' + id])
        assert.equal(L.idYoutube(u), id, u);
    for (const u of ['', null, 'https://example.com/watch?v=' + id, 'https://evil.com/?u=youtube.com/watch?v=' + id, 'https://www.youtube.com/watch?v=pendek', 'https://youtube.com.evil.com/watch?v=' + id, 'bukan tautan'])
        assert.equal(L.idYoutube(u), null, String(u));
});

test('susunPCM: buang bagian sebelum video mulai dan tiap henti, dan potong iklan di depan', () => {
    const sr = 100, mk = (n) => Float32Array.from({ length: n }, (_, i) => i);
    /* 10 detik direkam; video mulai di detik 1; berhenti detik 4-5 (buffering); video 6 detik */
    let out = L.susunPCM(mk(10 * sr), sr, 1 * sr, [[4 * sr, 5 * sr]], 8);
    assert.equal(out.length, 8 * sr, 'detik 1-4 dan 5-10 = 8 detik');
    assert.equal(out[0], 1 * sr); assert.equal(out[3 * sr], 5 * sr, 'setelah bagian henti, lanjut dari detik 5');
    /* iklan 5 detik di depan: rekaman 11 detik, video 6 detik -> ambil 6 detik terakhir */
    out = L.susunPCM(mk(11 * sr), sr, 0, [], 6);
    assert.equal(out.length, 6 * sr); assert.equal(out[0], 5 * sr);
    /* selisih kecil (<3 detik) tidak dipotong; durasi tak diketahui dibiarkan */
    assert.equal(L.susunPCM(mk(7 * sr), sr, 0, [], 6).length, 7 * sr);
    assert.equal(L.susunPCM(mk(7 * sr), sr, 0, [], 0).length, 7 * sr);
    /* rentang buang yang bertumpuk atau melewati ujung tidak merusak */
    assert.equal(L.susunPCM(mk(5 * sr), sr, 0, [[1 * sr, 3 * sr], [2 * sr, 4 * sr], [4 * sr, 9 * sr]], 0).length, 1 * sr, 'hanya detik 0-1 tersisa');
});

test('halaman: panel YouTube terpasang, jendela video, pemutar menggantikan <audio>, dan suara tidak disambung ke speaker', () => {
    const html = baca('transkrip.html'), js = baca('transkrip-live.js'), yt = baca('transkrip-yt.js'), wk = baca('transkrip-live-worklet.js');
    for (const id of ['livewrap', 'livebtn', 'livep', 'lvurl', 'lvmulai', 'lvulang', 'lvm', 'lvx', 'lvbrowser', 'ytlain', 'lvlangkah', 'lvbagi'])
        assert.ok(html.includes('id="' + id + '"'), id);
    assert.ok(html.indexOf('transkrip-ai/nn.js') < html.indexOf('transkrip-live.js') && html.indexOf('transkrip-live.js') < html.indexOf('transkrip-yt.js'), 'urutan skrip');
    assert.match(html, /window\.AyriTranskrip = /);
    assert.match(html, /var au = Sumber\(\$\('au'\)\)/, 'sisa halaman memakai pembungkus yang bisa diganti pemutar YouTube');
    assert.match(html, /async function analyzeBuf\(/);
    assert.match(wk, /registerProcessor\('ayri-tangkap'/);
    assert.match(js, /new root\.AudioWorkletNode\(ctx, 'ayri-tangkap'\)/);
    assert.match(js, /diam\.gain\.value = 0/, 'simpul diam: tidak ada suara ganda');
    assert.ok(!/src\.connect\(ctx\.destination\)/.test(js), 'sumber tidak langsung ke speaker');
    assert.ok(!/MediaRecorder|decodeAudioData|createObjectURL\(new Blob\(\[y/.test(js + yt), 'suara tidak dibuat jadi berkas');
    assert.ok(!/fetch\(/.test(yt) && !/XMLHttpRequest|sendBeacon/.test(js + yt), 'tidak ada pengiriman data');
    assert.match(yt, /youtube-nocookie\.com/);
    assert.match(html, /name="lvsuara" value="senyap"/, 'pilihan tanpa suara');
    assert.match(html, /name="lvsuara" value="jendela" checked/, 'Live (jendela terpisah) jadi bawaan');
    assert.equal((html.match(/name="lvsuara"/g) || []).length, 2, 'hanya dua pilihan: Live dan Senyap');
    const an = baca('transkrip-analis.html');
    assert.match(an, /e\.origin !== location\.origin \|\| e\.source !== op/, 'jendela analisis hanya menurut halaman pembukanya');
    assert.match(an, /postMessage\(o, location\.origin\)/, 'pesan hanya ke asal yang sama');
    assert.match(an, /name="robots" content="noindex"/);
    assert.match(yt, /e\.origin !== root\.location\.origin \|\| e\.source !== jendela\.w/, 'halaman hanya menerima pesan dari jendela analisisnya');
    assert.match(yt, /audio: \{ suppressLocalAudioPlayback: true \}, selfBrowserSurface: 'exclude'/, 'jendela analisis dibagikan senyap; tab ini tidak bisa dipilih');
    assert.ok(!/lvlaju|opts\.laju/.test(html + yt), 'pilihan 2x sudah dihapus');
    assert.match(js, /audio: senyap \? \{ suppressLocalAudioPlayback: true \} : true/, 'senyap: suara tab tidak keluar speaker tapi tetap tertangkap');
    assert.match(yt, /selesai: function \(a\) \{ lepasTinggi\(\); selesai\(a\); \}/, 'tinggi halaman dilepas saat berbagi berhenti');
    assert.match(baca('tools.css'), /html\.lv-tetap main\.app \{ height: var\(--lv-h\); \}/, 'tinggi halaman dikunci selama berbagi');
    assert.match(yt, /be\.kunci\(true\)/, 'putar\/jeda\/geser dari halaman dikunci selama analisis');
    assert.match(yt, /localStorage\.setItem\(kunci\(id\), JSON\.stringify\(AT\.hasil\(\)\)\)/, 'yang tersimpan hanya daftar chord');
});

test('tingkat kesulitan chord muncul begitu chord live pertama masuk, tidak menunggu analisis selesai', () => {
    const html = baca('transkrip.html');
    const isi = html.match(/AT\.isiLive = function \(list\) \{[^\n]*/);
    assert.ok(isi, 'AT.isiLive ada');
    assert.match(isi[0], /\$\('modew'\)\.hidden = !segs\.length/);
});
