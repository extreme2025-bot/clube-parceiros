// Área do parceiro e validação logada com sessão FALSA: toda chamada autenticada é simulada aqui.
// Catálogo público continua vindo do Supabase real (só leitura). Nada é gravado no banco real.
// Rodar: python3 -m http.server 8123 e depois: node tests/e2e-panel-mock.js [pasta-das-capturas]
'use strict';
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'http://localhost:8123/app.html';
const SHOTS = process.argv[2] || '.';
const REF = 'otmioncaxvmiwhshumys';
const results = [];
const ok = (name, cond, extra) => { results.push(!!cond); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'pt-BR', serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text() + ' @ ' + ((m.location() || {}).url || '')); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));

  // catálogo real para descobrir o id da Titan
  const pub = await (await fetch(`https://${REF}.supabase.co/rest/v1/v_public_partners?select=id,slug,name`, { headers: { apikey: 'sb_publishable_sST5jROb8LgwRhNF11UHHg_cXm0QYX_' } })).json();
  const titan = pub.find(p => p.slug === 'titan-ferramentas');
  const UID = '11111111-2222-4333-8444-555555555555';
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, role: 'authenticated', exp, email: 'dono@example.com' })}.c2ln`;
  const user = { id: UID, aud: 'authenticated', role: 'authenticated', email: 'dono@example.com', app_metadata: {}, user_metadata: {}, identities: [] };
  await page.addInitScript(([key, sess]) => { localStorage.setItem(key, sess); }, [`sb-${REF}-auth-token`, JSON.stringify({ access_token: jwt, refresh_token: 'x', expires_in: 3600, expires_at: exp, token_type: 'bearer', user })]);

  const calls = [];
  let termsOk = false;
  const offers = [{ id: 'aaaaaaaa-0000-4000-8000-000000000001', partner_id: titan.id, kind: 'coupon', name: 'Cupom 15% em qualquer produto', description: null, price: null, discount_pct: null, external_url: null, cta_label: 'Usar cupom', starts_at: new Date(Date.now() - 86400000).toISOString(), ends_at: new Date(Date.now() + 20 * 86400000).toISOString(), max_redemptions: 50, redemptions_count: 7, active: true, sort_order: 5 },
    { id: 'aaaaaaaa-0000-4000-8000-000000000002', partner_id: titan.id, kind: 'product', name: 'Martelo antigo', description: null, price: 40, discount_pct: 20, external_url: null, cta_label: null, starts_at: new Date(Date.now() - 40 * 86400000).toISOString(), ends_at: new Date(Date.now() - 86400000).toISOString(), max_redemptions: null, redemptions_count: 0, active: true, sort_order: 10 }];
  const days = Array.from({ length: 30 }, (_, i) => { const d = new Date(Date.now() - (29 - i) * 86400000); return { day: d.toISOString().slice(0, 10), views: (i * 7) % 11, clicks: (i * 3) % 6, redemptions: i % 9 === 0 ? 2 : 0 }; });
  const json = (r, body, status) => r.fulfill({ status: status || 200, contentType: 'application/json', body: JSON.stringify(body) });

  await context.route(`https://${REF}.supabase.co/**`, async r => {
    const u = new URL(r.request().url()); const m = r.request().method();
    const auth = r.request().headers()['authorization'] || '';
    const isFake = auth.includes(jwt);
    const path = u.pathname;
    if (path.startsWith('/auth/v1/')) return json(r, user);
    if (!isFake) return r.continue(); // leitura pública real
    if (/\/rest\/v1\/(v_public_partners|v_public_offers|club_settings)$/.test(path)) { // leitura pública real, sem a sessão falsa
      const h = { apikey: 'sb_publishable_sST5jROb8LgwRhNF11UHHg_cXm0QYX_' }; const acc = r.request().headers()['accept']; if (acc) h.accept = acc;
      const res = await fetch(u.toString(), { headers: h }); return r.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() });
    }
    calls.push(`${m} ${path}${u.search}`);
    const body = r.request().postData();
    if (path.endsWith('/rpc/track_event')) return r.fulfill({ status: 204, body: '' });
    if (path.endsWith('/rpc/my_partners')) return json(r, [{ partner_id: titan.id, slug: 'titan-ferramentas', name: 'Titan Ferramentas', role: 'owner', terms_ok: termsOk }]);
    if (path.endsWith('/rpc/accept_partner_terms')) { termsOk = true; return r.fulfill({ status: 204, body: '' }); }
    if (path.endsWith('/rpc/partner_totals')) return json(r, [{ views: 412, clicks: 97, redemptions: 23, members_brought: 5, active_offers: 4 }]);
    if (path.endsWith('/rpc/partner_stats')) return json(r, days);
    if (path.endsWith('/rpc/verify_member')) return json(r, [{ valid: true, active: true, first_name: 'Maria', member_no: 1001 }]);
    if (path.endsWith('/rpc/register_redemption')) { calls.push('BODY ' + body); return json(r, [{ code: 'A1B2C3', created_at: new Date().toISOString() }]); }
    if (path.endsWith('/rest/v1/profiles')) return json(r, { id: UID, member_no: 1050, full_name: 'Dono Titan', email: 'dono@example.com', phone: null, city_id: null, status: 'active', marketing_opt_in: false, created_at: new Date().toISOString() });
    if (path.endsWith('/rest/v1/cities')) return json(r, []);
    if (path.endsWith('/rest/v1/partners') && m === 'GET') return json(r, { id: titan.id, slug: 'titan-ferramentas', name: 'Titan Ferramentas', category: 'ferramentas', is_health: false, tagline: 'A ferramenta certa para cada desafio.', logo_path: 'assets/titan.jpg', brand_color: '#f2b632', whatsapp: '5566999073812', instagram: null, website: null, booking_url: null, maps_url: 'https://www.google.com/maps/search/?api=1&query=Av.%20Joaquim%20Socreppa', address: 'Av. Joaquim Socreppa, 564, Sinop - MT', phone: null, default_discount_pct: 15, status: 'active' });
    if (path.endsWith('/rest/v1/partners') && m === 'PATCH') { calls.push('BODY ' + body); return r.fulfill({ status: 204, body: '' }); }
    if (path.endsWith('/rest/v1/offers') && m === 'GET') return json(r, offers);
    if (path.endsWith('/rest/v1/offers') && m === 'POST') { calls.push('BODY ' + body); return r.fulfill({ status: 201, body: '' }); }
    if (path.endsWith('/rest/v1/activity_log')) return json(r, [
      { id: 2, actor_kind: 'partner', table_name: 'offers', action: 'update', before: { name: 'Silicone', price: null }, after: { name: 'Silicone', price: 19.9 }, undone_at: null, created_at: new Date().toISOString() },
      { id: 1, actor_kind: 'admin', table_name: 'partners', action: 'update', before: { tagline: 'a' }, after: { tagline: 'b' }, undone_at: new Date().toISOString(), created_at: new Date(Date.now() - 3600e3).toISOString() }]);
    if (path.endsWith('/storage/v1/object/logos/' + titan.id) || path.includes('/storage/v1/object/logos/')) return json(r, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' }, 400);
    return json(r, []);
  });

  // termo pendente
  await page.goto(BASE + '#parceiro');
  await page.waitForSelector('#accept', { timeout: 20000 });
  const t = await page.textContent('.terms-box');
  ok('termo de adesão aparece quando terms_ok=false', /base de membros/i.test(t) && /taxa/i.test(t) && /até essa data/.test(t) && /sem multa/.test(t));
  await page.check('#accept [name=ok]'); await page.click('#accept [type=submit]');
  await page.waitForSelector('#ptotals .stat__n', { timeout: 10000 });
  ok('aceite chama accept_partner_terms e abre a visão geral', calls.some(c => c.includes('accept_partner_terms')));
  await page.waitForSelector('#pchart svg');
  ok('visão geral: totais e gráfico SVG de 30 dias', (await page.$$('.stat')).length === 5 && (await page.$$('#pchart rect')).length > 5);
  await page.screenshot({ path: `${SHOTS}/07-parceiro-visao.png`, fullPage: true });

  // minha página + logo sem bucket
  await page.goto(BASE + '#parceiro/pagina/' + titan.id);
  await page.waitForSelector('#pageform');
  await page.fill('[name=website]', 'http://inseguro.com');
  await page.click('#pageform [type=submit]');
  ok('minha página: recusa http://', /https/.test(await page.textContent('#pageform .form__error')));
  await page.fill('[name=website]', 'javascript:alert(1)');
  await page.click('#pageform [type=submit]');
  ok('minha página: recusa javascript:', /inválido/.test(await page.textContent('#pageform .form__error')));
  await page.fill('[name=website]', 'titanferramentas.com.br');
  await page.fill('[name=default_discount_pct]', '5');
  await page.click('#pageform [type=submit]');
  ok('minha página: recusa desconto abaixo do piso', /mínimo/.test(await page.textContent('#pageform .form__error')));
  await page.fill('[name=default_discount_pct]', '15');
  await page.fill('[name=instagram]', '@titan.ferramentas');
  await page.click('#pageform [type=submit]');
  await page.waitForTimeout(800);
  const patch = calls.find(c => c.startsWith('BODY {"tagline"'));
  ok('minha página: salva com https e Instagram sem @', patch && patch.includes('"website":"https://titanferramentas.com.br"') && patch.includes('"instagram":"titan.ferramentas"'), patch);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.setInputFiles('#logo-file', { name: 'logo.png', mimeType: 'image/png', buffer: png });
  await page.waitForFunction(() => /ainda não foi ativado|não foi possível/i.test(document.getElementById('logo-msg').textContent), null, { timeout: 10000 });
  ok('logo: bucket inexistente -> mensagem clara e logo mantida', /ainda não foi ativado/.test(await page.textContent('#logo-msg')) && !calls.some(c => c.startsWith('BODY') && c.includes('logo_path')), await page.textContent('#logo-msg'));
  await page.screenshot({ path: `${SHOTS}/08-parceiro-pagina.png`, fullPage: true });

  // ofertas
  await page.goto(BASE + '#parceiro/ofertas/' + titan.id);
  await page.waitForSelector('#olist .row');
  const ol = await page.textContent('#olist');
  ok('ofertas: mostra restante e vencida', /restam 43 de 50/.test(ol) && /Encerrada/.test(ol) && /faltam 20 dias/.test(ol));
  await page.click('[data-act=offer-new]');
  await page.waitForSelector('.modal [name=ends_at]');
  const ends = await page.inputValue('.modal [name=ends_at]');
  const d30 = new Date(Date.now() + 30 * 86400000); const exp30 = `${d30.getFullYear()}-${String(d30.getMonth() + 1).padStart(2, '0')}-${String(d30.getDate()).padStart(2, '0')}`;
  ok('nova oferta: fim padrão +30 dias', ends === exp30, ends);
  ok('nova oferta: tipo inclui cupom', await page.locator('.modal [name=kind] option[value=coupon]').count() === 1);
  await page.fill('.modal [name=name]', 'Trena 5m');
  await page.fill('.modal [name=price]', '30');
  await page.click('.modal [type=submit]');
  await page.waitForTimeout(800);
  const ins = calls.find(c => c.startsWith('BODY {"kind"'));
  ok('nova oferta: insert com ends_at e partner_id', ins && ins.includes('"ends_at"') && ins.includes(titan.id), ins);
  await page.screenshot({ path: `${SHOTS}/09-parceiro-ofertas.png`, fullPage: true });

  // histórico
  await page.goto(BASE + '#parceiro/historico/' + titan.id);
  await page.waitForSelector('#hist .row');
  const h = await page.textContent('#hist');
  ok('histórico legível', /Oferta alterada: Silicone/.test(h) && /Preço/.test(h) && /desfeito pelo clube/.test(h));

  // validação logada -> registrar uso
  await page.goto(BASE + '#v/1001/0a1b2c3d');
  await page.waitForSelector('#redeem');
  ok('validação: mostra só primeiro nome e nº', /Maria/.test(await page.textContent('.member')) && /1001/.test(await page.textContent('.member')));
  await page.selectOption('#redeem [name=offer]', { index: 1 }).catch(() => {});
  await page.fill('#redeem [name=amount]', '85.5');
  await page.screenshot({ path: `${SHOTS}/10-validar-registrar.png`, fullPage: true });
  await page.click('#redeem [type=submit]');
  await page.waitForSelector('.member--good .mono');
  const reg = calls.find(c => c.startsWith('BODY {"p_partner"'));
  ok('registrar uso: register_redemption com parceiro, nº, código, valor', reg && reg.includes(titan.id) && reg.includes('"p_member_no":1001') && reg.includes('"p_code":"0a1b2c3d"') && reg.includes('"p_amount":85.5'), reg);
  ok('registrar uso: mostra código do registro', /A1B2C3/.test(await page.textContent('#view')));

  const real = errors.filter(e => !/storage\/v1\/object\/logos/.test(e));
  ok('sem erros no console (fora as respostas de erro simuladas)', real.length === 0, real.join(' || '));
  await browser.close();
  console.log(`\n${results.filter(Boolean).length}/${results.length} passaram.`);
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
