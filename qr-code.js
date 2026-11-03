/* Código rotativo da carteirinha, gerado no próprio aparelho (funciona sem internet).
 *
 * Tem que bater com o banco (0001_clube.sql):
 *   qr_code_at(p_secret, p_window) = substr(encode(extensions.hmac(p_window::text, p_secret, 'sha256'), 'hex'), 1, 8)
 * No pgcrypto, hmac(data, key, type): data = janela em texto, key = segredo em texto.
 * Aqui: chave HMAC = bytes UTF-8 do segredo (o texto hex, sem decodificar); mensagem = String(janela).
 * Janela = floor(segundos unix / 30). O servidor aceita ±2 janelas.
 */
(function (root) {
  'use strict';
  const WINDOW_SECONDS = 30;

  function currentWindow(nowMs) {
    return Math.floor((nowMs == null ? Date.now() : nowMs) / 1000 / WINDOW_SECONDS);
  }

  function toHex(buf) {
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function qrCode(secret, windowNo) {
    const subtle = (root.crypto && root.crypto.subtle) || null;
    if (!subtle) throw new Error('Este navegador não gera o código (sem WebCrypto).');
    const enc = new TextEncoder();
    const key = await subtle.importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await subtle.sign('HMAC', key, enc.encode(String(windowNo)));
    return toHex(sig).slice(0, 8);
  }

  const api = { qrCode, currentWindow, WINDOW_SECONDS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ClubeQR = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
