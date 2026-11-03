// Teste de fumaça no navegador (Playwright, 390 px) contra o Supabase REAL, só leitura.
// - track_event é interceptado (não polui a medição real); cadastro é interceptado (não cria conta).
// Rodar: python3 -m http.server 8123 (na raiz do repo) e depois: node tests/e2e-smoke.js [pasta-das-capturas]
'use strict';
const { chromium } = require('playwright');
const crypto = require('crypto');
const assert = require('assert');

const BASE = process.env.BASE_URL || 'http://localhost:8123/app.html';
const SHOTS = process.argv[2] || '.';
const results = [];
const ok = (name, cond, extra) => { results.push({ name, pass: !!cond, extra }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'pt-BR', serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  // o 500 do cadastro é a nossa resposta simulada (signup interceptado): não conta como erro do site
  page.on('console', m => { if (m.type() === 'error' && !/\/auth\/v1\/signup/.test((m.location() || {}).url || '')) errors.push(m.text() + ' @ ' + ((m.location() || {}).url || '')); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('popup', p => p.close().catch(() => {})); // links externos abrem em outra aba: fecha

  const tracked = [];
  await context.route('**/rest/v1/rpc/track_event', async r => { tracked.push(JSON.parse(r.request().postData() || '{}')); await r.fulfill({ status: 204, body: '' }); });
  await context.route(/https:\/\/(wa\.me|www\.instagram\.com|www\.google\.com\/maps|altezza\.barbeiro\.app)\/.*/, r => r.fulfill({ status: 200, body: 'ok' }));
  let signupCalls = 0;
  await context.route('**/auth/v1/signup**', async r => { signupCalls++; await r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'unexpected_failure', message: 'Database error saving new user' }) }); });

  // 1. início
  await page.goto(BASE + '#home');
  await page.waitForSelector('.tile', { timeout: 20000 });
  const tiles = await page.$$eval('.tile', els => els.map(e => ({ wide: e.classList.contains('tile--wide'), name: e.querySelector('.tile__name').textContent })));
  ok('início: parceiros vindos de v_public_partners', tiles.length >= 6, tiles.map(t => t.name).join(', '));
  ok('início: destaque ocupa a linha inteira', tiles[0] && tiles[0].wide, tiles[0] && tiles[0].name);
  ok('início: duas portas (membro e parceiro)', await page.locator('.door').count() === 2 && await page.getByText('Sou parceiro').count() > 0 && await page.getByRole('link', { name: 'Já sou membro' }).count() > 0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  ok('início: sem rolagem horizontal a 390 px', !overflow);
  await page.screenshot({ path: `${SHOTS}/01-inicio.png`, fullPage: true });

  // 2. página da Titan
  await page.goto(BASE + '#p/titan-ferramentas');
  await page.waitForSelector('.coupon', { timeout: 20000 });
  ok('Titan: cupom renderizado de v_public_offers', /15% OFF/.test(await page.textContent('.coupon')));
  const offerNames = await page.$$eval('.offer__name', els => els.map(e => e.textContent));
  ok('Titan: produtos renderizados', offerNames.length >= 3, offerNames.join(' | '));
  await page.waitForTimeout(400);
  const views = tracked.filter(t => t.p_kind === 'view');
  ok('Titan: track_event(view) uma vez com id anônimo', views.length === 1 && /^[0-9a-f-]{36}$/.test(views[0].p_anon || ''), JSON.stringify(views[0] || {}));
  await page.screenshot({ path: `${SHOTS}/02-titan.png`, fullPage: true });
  const couponHref = await page.getAttribute('.coupon', 'href');
  ok('Titan: cupom abre WhatsApp com mensagem pronta', /^https:\/\/wa\.me\/5566999073812\?text=/.test(couponHref || ''), decodeURIComponent(couponHref || '').slice(0, 120));
  await page.click('.coupon');
  await page.waitForTimeout(500);
  const coup = tracked.find(t => t.p_kind === 'coupon');
  ok('Titan: clique no cupom chama track_event(coupon, oferta)', coup && /^[0-9a-f-]{36}$/.test(coup.p_offer || ''), JSON.stringify(coup || {}));
  await page.click('a[data-track="whatsapp"]');
  await page.click('a[data-track="route"]');
  await page.waitForTimeout(500);
  ok('Titan: cliques em WhatsApp e rota medidos', tracked.some(t => t.p_kind === 'whatsapp') && tracked.some(t => t.p_kind === 'route'));
  // voltar e entrar de novo na mesma página não conta outra visualização no mesmo carregamento
  await page.goto(BASE + '#home'); await page.goto(BASE + '#p/titan-ferramentas'); await page.waitForSelector('.coupon');
  await page.waitForTimeout(300);
  ok('Titan: visualização conta 1 vez por carregamento', tracked.filter(t => t.p_kind === 'view').length === 1);

  // 2b. clínica: sem preço e sem %
  await page.goto(BASE + '#p/extreme-odontologia');
  await page.waitForSelector('.hero__name');
  const odonto = await page.textContent('#view');
  ok('Odontologia: sem preço e sem percentual', !/%|R\$/.test(odonto.replace(/Membro do clube/, '')), '');
  ok('Odontologia: mostra bloco de registro (CRO)', /Registro profissional/.test(odonto));
  await page.screenshot({ path: `${SHOTS}/03-odonto.png`, fullPage: true });

  // 2c. Altezza: preço com desconto
  await page.goto(BASE + '#p/altezza');
  await page.waitForSelector('.offer__new');
  const altezza = await page.textContent('#view');
  ok('Altezza: Corte Social R$ 70,00 → R$ 63,00', /R\$\s?70,00/.test(altezza) && /R\$\s?63,00/.test(altezza));

  // 3. cadastro
  await page.goto(BASE + '#cadastro');
  await page.waitForSelector('#signup');
  for (const n of ['full_name', 'phone', 'email', 'password', 'city_id', 'origin_partner_id', 'adult', 'terms', 'marketing_opt_in']) ok(`cadastro: campo ${n}`, await page.locator(`[name="${n}"]`).count() === 1);
  ok('cadastro: texto "Declaro ter 18 anos ou mais"', await page.getByText('Declaro ter 18 anos ou mais').count() === 1);
  ok('cadastro: cidade preenchida (sem ler a tabela cities como visitante)', (await page.$eval('[name=city_id]', s => s.options.length)) >= 1);
  await page.fill('[name=full_name]', 'Teste Silva');
  await page.fill('[name=phone]', '66 99999-0000');
  await page.fill('[name=email]', 'nao-cria@example.com');
  await page.fill('[name=password]', '123456');
  await page.click('#signup [type=submit]');
  ok('cadastro: exige declaração de 18+', /maiores de 18/.test(await page.textContent('#signup .form__error')) && signupCalls === 0);
  await page.check('[name=adult]');
  await page.click('#signup [type=submit]');
  ok('cadastro: exige aceite dos termos', /aceite os termos/.test(await page.textContent('#signup .form__error')) && signupCalls === 0);
  await page.check('[name=terms]');
  await page.click('#signup [type=submit]');
  await page.waitForFunction(() => /WhatsApp já tem cadastro|concluir o cadastro/.test(document.querySelector('#signup .form__error').textContent), null, { timeout: 10000 });
  ok('cadastro: erro do trigger vira mensagem amigável (signup interceptado, nenhuma conta criada)', signupCalls === 1, await page.textContent('#signup .form__error'));
  await page.screenshot({ path: `${SHOTS}/04-cadastro.png`, fullPage: true });

  // 4. termos e privacidade
  await page.goto(BASE + '#termos');
  await page.waitForSelector('.prose');
  const terms = await page.textContent('#view');
  ok('termos: controlador pelo nome (club_settings)', /Rafael Mateus de Almeida Oliveira/.test(terms));
  ok('termos: nenhum número de CPF', !/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/.test(terms));
  await page.goto(BASE + '#privacidade');
  await page.waitForSelector('.prose');
  const priv = await page.textContent('#view');
  ok('privacidade: medição de cliques, satisfação, 18+, LGPD por WhatsApp, só primeiro nome', /Medição de cliques/i.test(priv) && /satisfação/i.test(priv) && /18 anos/.test(priv) && /LGPD/.test(priv) && /\(66\) 99726-2555/.test(priv) && /primeiro nome/.test(priv));
  ok('privacidade: link de WhatsApp 5566997262555', await page.locator('a[href^="https://wa.me/5566997262555"]').count() > 0);

  // 5. validação com código falso (verify_member real)
  await page.goto(BASE + '#v/1001/deadbeef');
  await page.waitForSelector('.member--bad', { timeout: 20000 });
  ok('validação: #v/1001/deadbeef -> inválido (verify_member real)', /vencido ou inválido/i.test(await page.textContent('#view')));
  await page.screenshot({ path: `${SHOTS}/05-validacao.png`, fullPage: true });
  await page.goto(BASE + '#v/1001/<script>');
  await page.waitForSelector('.member--bad');
  ok('validação: código malformado rejeitado sem chamar o banco', /formato/.test(await page.textContent('#view')));

  // 6. área do parceiro e convite (sem login)
  await page.goto(BASE + '#parceiro');
  await page.waitForSelector('#plogin');
  ok('parceiro: só login, sem cadastro', await page.locator('#plogin [name=email]').count() === 1 && !(await page.textContent('#view')).includes('Cadastre sua empresa'));
  await page.goto(BASE + '#convite/' + 'ab'.repeat(24));
  await page.waitForSelector('#inv-new');
  ok('convite: tela de criar acesso / entrar', await page.locator('[data-inv]').count() === 2);
  await page.goto(BASE + '#convite/javascript:alert(1)');
  await page.waitForSelector('.notice--bad');
  ok('convite: token inválido rejeitado', /inválido/.test(await page.textContent('#view')));

  // 7. carteirinha (sem conta): segredo falso injetado + aparelho "sem internet"
  const secret = crypto.randomBytes(20).toString('hex');
  const p2 = await context.newPage();
  p2.on('console', m => { if (m.type() === 'error') errors.push('[card] ' + m.text()); });
  p2.on('pageerror', e => errors.push('[card] pageerror: ' + e.message));
  await p2.addInitScript(([s]) => {
    localStorage.setItem('clube.card', JSON.stringify({ uid: 'u-teste', member_no: 1001, first_name: 'Maria', status: 'active' }));
    localStorage.setItem('clube.qr', JSON.stringify({ uid: 'u-teste', secret: s }));
    Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false });
  }, [secret]);
  await p2.goto(BASE + '#carteirinha');
  await p2.waitForSelector('#qr svg', { timeout: 20000 });
  const shown = (await p2.textContent('#qr-code')).replace(/\s/g, '');
  const win = Math.floor(Date.now() / 1000 / 30);
  const expect = [win - 1, win, win + 1].map(w => crypto.createHmac('sha256', secret).update(String(w)).digest('hex').slice(0, 8));
  ok('carteirinha: código do navegador = HMAC(chave=segredo, msg=janela) do Node/Postgres', expect.includes(shown), `${shown} ∈ ${expect.join(',')}`);
  const qrUrl = await p2.$eval('#qr', el => el.dataset.url);
  ok('carteirinha: QR aponta para #v/<nº>/<código>', qrUrl === `${BASE}#v/1001/${shown}`, qrUrl);
  ok('carteirinha: contagem regressiva', /Novo código em \d+s/.test(await p2.textContent('#qr-left')));
  await p2.screenshot({ path: `${SHOTS}/06-carteirinha.png`, fullPage: true });
  await p2.close();

  // console
  const real = errors.filter(e => !/favicon/.test(e));
  ok('sem erros no console', real.length === 0, real.join(' || '));

  await browser.close();
  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passaram.`);
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
