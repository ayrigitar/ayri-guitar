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

test('halaman: panel live terpasang, memakai pemroses suara sendiri, dan tidak menyambungkan suara ke speaker', () => {
    const html = baca('transkrip.html'), js = baca('transkrip-live.js'), wk = baca('transkrip-live-worklet.js');
    for (const id of ['livewrap', 'livebtn', 'livep', 'lvurl', 'lvtampil', 'lvvid', 'lvmulai', 'lvlain', 'lvlive', 'lvn', 'lvs', 'lvh', 'lvt', 'lvstop', 'lvdone', 'lvdt', 'lvr', 'lvj', 'lvl', 'lvm', 'lvstat', 'lvx'])
        assert.ok(html.includes('id="' + id + '"'), id);
    assert.ok(html.indexOf('transkrip-ai/nn.js') < html.indexOf('transkrip-live.js'), 'setelah mesin chord');
    assert.match(html, /window\.AyriTranskrip = /);
    assert.match(wk, /registerProcessor\('ayri-tangkap'/);
    assert.match(js, /new root\.AudioWorkletNode\(ctx, 'ayri-tangkap'\)/);
    assert.match(js, /diam\.gain\.value = 0/, 'simpul diam: tidak ada suara ganda');
    assert.ok(!/src\.connect\(ctx\.destination\)/.test(js), 'sumber tidak langsung ke speaker');
    assert.ok(!/MediaRecorder|decodeAudioData|new Blob\(\[[^\]]*pcm|createObjectURL\(new Blob\(\[y/.test(js), 'suara tidak dibuat jadi berkas');
    assert.ok(!/fetch\([^)]*(upload|post)/i.test(js), 'tidak ada pengiriman suara');
});
