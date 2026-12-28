/* Thin wrapper around the piper-wasm worker: phonemise with espeak-ng (wasm),
   run the VITS model with onnxruntime-web (wasm, single thread). */
(function () {
  const SELF = (document.currentScript && document.currentScript.src) || (new URL('tts/piper.js', document.baseURI).href);
  const DIR = SELF.replace(/[^/]*$/, '');
  const blobs = {};
  let worker = null;
  let pending = null;

  function base() {
    return DIR;
  }

  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker(base() + 'piper_worker.js');
    worker.addEventListener('message', ev => {
      const d = ev.data;
      if (!pending) return;
      if (d.kind === 'fetch') {
        if (d.blob) blobs[d.url] = d.blob;
        if (pending.onProgress) pending.onProgress({url: d.url, loaded: d.loaded || 0, total: d.total || 0, done: !!d.blob});
      } else if (d.kind === 'output') {
        const p = pending;
        pending = null;
        p.resolve(d);
      } else if (d.kind === 'stderr') {
        const p = pending;
        pending = null;
        p.reject(new Error(d.message || 'phonemiser error'));
      }
    });
    worker.addEventListener('error', ev => {
      if (!pending) return;
      const p = pending;
      pending = null;
      p.reject(new Error('worker error: ' + (ev.message || '?') + ' @' + (ev.filename || '') + ':' + (ev.lineno || 0)));
    });
    return worker;
  }

  function synth(opts) {
    return new Promise((resolve, reject) => {
      if (pending) return reject(new Error('busy'));
      const w = ensureWorker();
      pending = {resolve, reject, onProgress: opts.onProgress};
      const b = base();
      w.postMessage({
        kind: 'init',
        input: opts.text,
        speakerId: 0,
        blobs: blobs,
        piperPhonemizeJsUrl: b + 'piper_phonemize.js',
        piperPhonemizeWasmUrl: b + 'piper_phonemize.wasm',
        piperPhonemizeDataUrl: b + 'piper_phonemize.data',
        modelUrl: new URL(opts.modelUrl, document.baseURI).href,
        modelConfigUrl: new URL(opts.configUrl, document.baseURI).href,
        phonemeIds: null,
        onnxruntimeUrl: b,
        lengthScale: opts.lengthScale,
        noiseScale: opts.noiseScale,
        noiseW: opts.noiseW,
      });
    });
  }

  function terminate() {
    if (worker) worker.terminate();
    worker = null;
    pending = null;
  }

  window.Piper = {synth: synth, terminate: terminate, base: base};
})();
