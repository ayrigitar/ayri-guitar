/* Pemroses suara untuk mode live di transkrip.html (AudioWorklet, berjalan di jalur audio browser).
   Mengubah suara tab yang dibagikan menjadi mono dan mengirimnya ke halaman dalam potongan 4096 sampel.
   Tidak ada suara yang diputar ulang dan tidak ada yang dikirim ke luar perangkat. */
class TangkapAyri extends AudioWorkletProcessor {
    constructor() { super(); this.b = new Float32Array(4096); this.n = 0; }
    process(inputs) {
        const inp = inputs[0];
        if (!inp || !inp.length) return true;
        const len = inp[0].length, ch = inp.length;
        for (let i = 0; i < len; i++) {
            let x = 0;
            for (let c = 0; c < ch; c++) x += inp[c][i];
            this.b[this.n++] = x / ch;
            if (this.n === this.b.length) {
                const o = this.b.slice();
                this.port.postMessage(o, [o.buffer]);
                this.n = 0;
            }
        }
        return true;
    }
}
registerProcessor('ayri-tangkap', TangkapAyri);
