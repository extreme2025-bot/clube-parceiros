// Teste puro em Node: o código gerado no navegador (WebCrypto, qr-code.js) tem que ser igual ao do banco.
// Banco: substr(encode(extensions.hmac('100', 'abc', 'sha256'), 'hex'), 1, 8)  -> hmac(data='100', key='abc')
// Node:  crypto.createHmac('sha256', 'abc').update('100')                       -> mesma orientação (chave = segredo)
// Rodar: node tests/qr-code.test.js
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const { qrCode, currentWindow } = require('../qr-code.js');

const ref = (secret, win) => crypto.createHmac('sha256', secret).update(String(win)).digest('hex').slice(0, 8);
const wrongOrientation = (secret, win) => crypto.createHmac('sha256', String(win)).update(secret).digest('hex').slice(0, 8);

(async () => {
  // caso pedido: segredo 'abc', janela 100
  const expected = ref('abc', 100);
  const got = await qrCode('abc', 100);
  console.log(`segredo 'abc', janela 100 -> node=${expected} navegador(WebCrypto)=${got}`);
  assert.strictEqual(got, expected);
  assert.notStrictEqual(got, wrongOrientation('abc', 100), 'orientação chave/mensagem invertida');
  assert.match(got, /^[0-9a-f]{8}$/);

  // segredo real tem 40 hex (gen_random_bytes(20)) e é usado como TEXTO, não decodificado
  const secret = crypto.randomBytes(20).toString('hex');
  for (const w of [0, 1, 99999999, currentWindow(), currentWindow() + 2]) {
    assert.strictEqual(await qrCode(secret, w), ref(secret, w), `janela ${w}`);
  }
  // janela de 30 s
  assert.strictEqual(currentWindow(0), 0);
  assert.strictEqual(currentWindow(29999), 0);
  assert.strictEqual(currentWindow(30000), 1);
  assert.strictEqual(currentWindow(1700000000000), Math.floor(1700000000 / 30));
  console.log('OK: qr-code.js confere com HMAC-SHA256(chave=segredo, mensagem=janela).');
})().catch(e => { console.error('FALHOU:', e.message); process.exit(1); });
