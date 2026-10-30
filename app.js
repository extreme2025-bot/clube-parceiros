/* Clube de Parceiros — aplicativo (catálogo, cadastro, carteirinha, validação, painéis) */
(function () {
  'use strict';

  const CFG = window.CLUBE_CONFIG;
  const SITE_URL = location.origin + location.pathname;
  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' }
  });

  const S = {
    session: null, user: null, profile: null,
    cities: [], partners: [], offers: [],
    catalogLoaded: false, catalogError: null,
    adminTab: 'membros', partnerTab: 'visao', scanner: null
  };

  const $view = document.getElementById('view');
  const $nav = document.getElementById('nav');
  const $app = document.getElementById('app');
  const $toast = document.getElementById('toast');

  // ------------------------------------------------------------------ utilidades
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const attr = s => esc(s);
  const brl = v => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const digits = s => String(s || '').replace(/\D/g, '');
  const normPhone = s => { let d = digits(s); if (d.length === 10 || d.length === 11) d = '55' + d; return d; };
  const fmtPhone = d => { d = digits(d); const m = d.match(/^55(\d{2})(\d{4,5})(\d{4})$/); if (m) return `(${m[1]}) ${m[2]}-${m[3]}`; const n = d.match(/^(\d{2})(\d{4,5})(\d{4})$/); return n ? `(${n[1]}) ${n[2]}-${n[3]}` : d; };
  const fmtDate = s => s ? new Date(s).toLocaleDateString('pt-BR') : '—';
  const fmtDateTime = s => s ? new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
  const monthYear = s => s ? new Date(s).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }) : '—';
  const firstName = s => String(s || '').trim().split(/\s+/)[0] || '';
  const slugify = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  const waLink = (phone, text) => `https://wa.me/${digits(phone)}${text ? '?text=' + encodeURIComponent(text) : ''}`;
  const pctOf = (offer, partner) => Number(offer.discount_pct ?? partner.default_discount_pct ?? 10);
  const withDiscount = (price, p) => Math.round(Number(price) * (1 - p / 100) * 100) / 100;
  const offerOpen = o => !!o.active
    && (!o.starts_at || new Date(o.starts_at) <= new Date())
    && (!o.ends_at || new Date(o.ends_at) >= new Date())
    && (o.max_redemptions == null || Number(o.redemptions_count) < Number(o.max_redemptions));
  const isAdmin = () => !!S.profile && S.profile.role === 'admin' && S.profile.status === 'active';
  const isPartner = () => !!S.profile && S.profile.status === 'active' && (S.profile.role === 'partner' || (S.profile.role === 'admin' && !!S.profile.partner_id));
  const myPartnerId = () => (S.profile && S.profile.partner_id) || null;
  const partnerBySlug = slug => S.partners.find(p => p.slug === slug);
  const partnerById = id => S.partners.find(p => p.id === id);
  const offersOf = pid => S.offers.filter(o => o.partner_id === pid);
  const cityName = id => (S.cities.find(c => c.id === id) || {}).name || '';
  const logoFit = p => (p.logo_path || '').includes('extreme-truck') ? ' tile__logo--contain' : '';
  const heroFit = p => (p.logo_path || '').includes('extreme-truck') ? ' hero__logo--contain' : '';

  function tint(color) {
    if (!color || !/^#([0-9a-f]{6})$/i.test(color)) return '';
    const r = parseInt(color.slice(1, 3), 16), g = parseInt(color.slice(3, 5), 16), b = parseInt(color.slice(5, 7), 16);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const ink = lum > 0.55 ? '#15110a' : '#fff6f0';
    return `--accent:${color};--accent-2:${color};--accent-ink:${ink}`;
  }

  let toastTimer = null;
  function toast(msg, kind) {
    $toast.textContent = msg;
    $toast.className = 'toast' + (kind ? ' toast--' + kind : '');
    $toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $toast.hidden = true; }, 3800);
  }
  const go = hash => { if (location.hash === '#' + hash) route(); else location.hash = hash; };
  function render(html, wide) {
    stopScanner();
    $app.classList.toggle('app--wide', !!wide);
    $view.innerHTML = html;
    window.scrollTo(0, 0);
  }
  function authError(err) {
    const m = (err && err.message) || '';
    if (/already registered|already exists/i.test(m)) return 'Este e-mail já tem cadastro. Entre ou recupere a senha.';
    if (/Database error saving new user|Cadastro não permitido/i.test(m)) return 'Cadastro não permitido. Fale com o clube.';
    if (/Password should be at least/i.test(m)) return 'A senha precisa ter pelo menos 6 caracteres.';
    if (/Invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.';
    if (/Email not confirmed/i.test(m)) return 'Confirme seu e-mail antes de entrar (veja a caixa de entrada e o spam).';
    if (/rate limit|too many/i.test(m)) return 'Muitas tentativas. Aguarde alguns minutos.';
    if (/invalid.*email|Unable to validate email/i.test(m)) return 'E-mail inválido.';
    return m || 'Algo deu errado. Tente de novo.';
  }
  const ICON = {
    wa: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 1.8a8.2 8.2 0 0 1 0 16.4 8 8 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 0 1 12 3.8zm-3.3 4.3c-.2 0-.5 0-.7.3-.3.3-1 1-1 2.4s1 2.8 1.2 3c.1.2 2 3.1 4.9 4.3 2.4 1 2.9.8 3.4.7.5 0 1.7-.7 1.9-1.3.3-.7.3-1.2.2-1.3l-.6-.3-2-1c-.3-.1-.5-.2-.7.2l-.9 1.1c-.2.2-.3.2-.6.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.4 0-.5l-.9-2.2c-.2-.5-.4-.5-.6-.5z"/></svg>',
    ig: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>'
  };

  // ------------------------------------------------------------------ dados
  async function loadCatalog() {
    const [c, p, o] = await Promise.all([
      sb.from('cities').select('*').order('name'),
      sb.from('partners').select('*').order('sort_order').order('name'),
      sb.from('offers').select('*').order('sort_order').order('name')
    ]);
    const err = c.error || p.error || o.error;
    if (err) { S.catalogError = err; }
    else { S.cities = c.data || []; S.partners = p.data || []; S.offers = o.data || []; S.catalogError = null; }
    S.catalogLoaded = true;
  }
  async function loadProfile() {
    if (!S.user) { S.profile = null; return; }
    const { data } = await sb.from('profiles').select('*').eq('id', S.user.id).maybeSingle();
    S.profile = data || null;
  }
  async function refreshAll() { await Promise.all([loadCatalog(), loadProfile()]); renderNav(); }

  // ------------------------------------------------------------------ navegação
  function renderNav() {
    if (!S.user) {
      $nav.innerHTML = `<a class="btn btn--sm btn--ghost" href="#entrar">Entrar</a><a class="btn btn--sm btn--primary" href="#cadastro">Cadastre-se</a>`;
      return;
    }
    let h = `<a class="btn btn--sm" href="#carteirinha">Carteirinha</a>`;
    if (isPartner()) h += `<a class="btn btn--sm" href="#parceiro">Painel</a>`;
    if (isAdmin()) h += `<a class="btn btn--sm btn--primary" href="#admin">Admin</a>`;
    $nav.innerHTML = h;
  }

  function route() {
    const raw = location.hash.replace(/^#\/?/, '');
    if (/^(access_token|refresh_token|error|type=)/.test(raw) || /type=recovery/.test(raw)) return; // o Supabase trata
    const [seg, a, b] = raw.split('/');
    switch (seg) {
      case '': case 'home': return viewHome();
      case 'p': return viewPartner(a);
      case 'cadastro': return viewSignup();
      case 'entrar': return viewLogin();
      case 'recuperar': return viewForgot();
      case 'nova-senha': return viewNewPassword();
      case 'carteirinha': return viewCard();
      case 'v': return viewVerify(a, b);
      case 'admin': return viewAdmin(a);
      case 'parceiro': return viewPartnerPanel(a);
      case 'termos': return viewTerms();
      case 'privacidade': return viewPrivacy();
      case 'sair': return signOut();
      default: return viewHome();
    }
  }
  window.addEventListener('hashchange', route);

  sb.auth.onAuthStateChange((event, session) => {
    S.session = session; S.user = (session && session.user) || null;
    setTimeout(async () => {
      await loadProfile();
      renderNav();
      if (event === 'PASSWORD_RECOVERY') { history.replaceState(null, '', SITE_URL + '#nova-senha'); route(); return; }
      if (event === 'SIGNED_OUT') { go('home'); return; }
      if (event === 'SIGNED_IN' && /^#?(access_token|type=)/.test(location.hash)) { history.replaceState(null, '', SITE_URL + '#carteirinha'); }
      route();
    }, 0);
  });

  async function signOut() {
    await sb.auth.signOut();
    toast('Você saiu.');
    go('home');
  }

  // ------------------------------------------------------------------ pedaços de tela
  function footer() {
    return `<p class="foot">${esc(CFG.CLUB_NAME)} · <a href="#termos">Termos de uso</a> · <a href="#privacidade">Privacidade</a>${CFG.CONTACT_WHATSAPP ? ` · <a href="${waLink(CFG.CONTACT_WHATSAPP, 'Olá! Tenho uma dúvida sobre o Clube de Parceiros.')}" target="_blank" rel="noopener">Fale com o clube</a>` : ''}</p>`;
  }
  function catalogState() {
    if (!S.catalogLoaded) return `<div class="skeleton" style="margin-top:16px;height:92px;border-radius:14px"></div>`;
    if (S.catalogError) return `<div class="notice notice--bad" style="margin-top:16px">O catálogo está em preparação. Tente de novo em instantes.<br><span class="small muted">${esc(S.catalogError.message)}</span></div>`;
    return '';
  }
  function partnerTile(p, wide) {
    const n = offersOf(p.id).filter(offerOpen).length;
    const badge = p.status !== 'active' ? `<span class="tile__badge">${p.status === 'paused' ? 'Pausado' : 'Pendente'}</span>`
      : n ? `<span class="tile__badge tile__badge--on">${n} ${n === 1 ? 'oferta' : 'ofertas'}</span>` : `<span class="tile__badge">Em breve</span>`;
    return `<a class="tile${wide ? ' tile--wide' : ''}" href="#p/${attr(p.slug)}" style="--tile-accent:${attr(p.brand_color || '#d9b35b')}">
      ${badge}
      <span class="tile__logo${logoFit(p)}" style="border-color:${attr(p.brand_color || '#3a3a44')}">${p.logo_path ? `<img src="${attr(p.logo_path)}" alt="Logo ${attr(p.name)}">` : `<span class="h1" style="font-size:22px">${esc(p.name.slice(0, 2).toUpperCase())}</span>`}</span>
      <span><span class="tile__name">${esc(p.name)}</span><br><span class="tile__kind">${esc(p.tagline || p.category)}</span></span>
    </a>`;
  }
  function offerCard(o, p, opts) {
    opts = opts || {};
    const pc = pctOf(o, p);
    const open = offerOpen(o);
    const memberTxt = S.profile ? ` Sou membro nº ${S.profile.member_no} do ${CFG.CLUB_NAME}.` : '';
    const msg = `Olá! Quero ${o.kind === 'plan' ? 'assinar' : o.kind === 'product' ? 'comprar' : 'agendar'} ${o.name} com ${pc}% de desconto do ${CFG.CLUB_NAME}.${memberTxt}`;
    const href = o.external_url || (p.whatsapp ? waLink(p.whatsapp, msg) : (p.booking_url || p.website || ''));
    const cta = o.cta_label || (o.external_url ? 'Abrir' : 'Falar no WhatsApp');
    const meta = [o.description];
    if (o.ends_at) meta.push(`até ${fmtDate(o.ends_at)}`);
    if (o.max_redemptions != null) meta.push(`restam ${Math.max(0, o.max_redemptions - o.redemptions_count)}`);
    const price = o.price != null
      ? `<div class="offer__old">${brl(o.price)}</div><div class="offer__new">${brl(withDiscount(o.price, pc))}</div>`
      : `<div class="offer__new offer__new--text">${o.external_url && !/wa\.me/.test(o.external_url) ? 'Valor no app' : 'Valor no WhatsApp'}</div>`;
    return `<article class="offer${open ? '' : ' offer--off'}">
      <div class="offer__main"><div class="offer__name">${esc(o.name)}</div><div class="offer__meta">${esc(meta.filter(Boolean).join(' · '))}</div></div>
      <div class="offer__price">${price}<div class="offer__pill">−${pc}% membro</div></div>
      <div class="offer__cta">${opts.actions || (open && href ? `<a class="btn btn--primary btn--sm" href="${attr(href)}" target="_blank" rel="noopener">${esc(cta)}</a>` : `<span class="chip">Encerrada</span>`)}</div>
    </article>`;
  }
  function formField(f, v) {
    const val = v == null ? '' : v;
    const base = `name="${attr(f.name)}" id="f-${attr(f.name)}"${f.required ? ' required' : ''}${f.placeholder ? ` placeholder="${attr(f.placeholder)}"` : ''}`;
    let input;
    if (f.type === 'select') input = `<select ${base}>${(f.options || []).map(o => `<option value="${attr(o.value)}"${String(o.value) === String(val) ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
    else if (f.type === 'textarea') input = `<textarea ${base}>${esc(val)}</textarea>`;
    else if (f.type === 'checkbox') return `<label class="check"><input type="checkbox" name="${attr(f.name)}" id="f-${attr(f.name)}"${val ? ' checked' : ''}><span>${f.label}</span></label>`;
    else input = `<input type="${f.type || 'text'}" ${base} value="${attr(f.type === 'datetime-local' && val ? toLocalInput(val) : val)}"${f.step ? ` step="${f.step}"` : ''}${f.min != null ? ` min="${f.min}"` : ''}${f.autocomplete ? ` autocomplete="${f.autocomplete}"` : ''}${f.inputmode ? ` inputmode="${f.inputmode}"` : ''}>`;
    return `<label class="field"><span>${esc(f.label)}${f.required ? ' *' : ''}</span>${input}${f.hint ? `<span class="small muted" style="text-transform:none;letter-spacing:0;font-family:var(--font-body)">${f.hint}</span>` : ''}</label>`;
  }
  function toLocalInput(iso) { const d = new Date(iso); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }
  function readForm(form, fields) {
    const out = {};
    fields.forEach(f => {
      const el = form.elements[f.name]; if (!el) return;
      if (f.type === 'checkbox') out[f.name] = !!el.checked;
      else if (f.type === 'number') out[f.name] = el.value === '' ? null : Number(el.value);
      else if (f.type === 'datetime-local') out[f.name] = el.value ? new Date(el.value).toISOString() : null;
      else out[f.name] = el.value === '' ? null : el.value.trim();
    });
    return out;
  }
  function openModal({ title, fields, values, submitLabel, onSubmit, danger }) {
    const wrap = document.createElement('div');
    wrap.className = 'modal';
    wrap.innerHTML = `<div class="modal__card"><div class="topbar"><h2 class="h2">${esc(title)}</h2><button class="back" type="button" data-close>Fechar</button></div>
      <form class="form" novalidate>${fields.map(f => formField(f, values ? values[f.name] : f.default)).join('')}
      <div class="form__error" hidden></div>
      <div class="actions"><button class="btn ${danger ? 'btn--danger' : 'btn--primary'}" type="submit">${esc(submitLabel || 'Salvar')}</button></div></form></div>`;
    document.body.appendChild(wrap);
    const close = () => wrap.remove();
    wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
    const form = wrap.querySelector('form');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const err = form.querySelector('.form__error');
      const missing = fields.find(f => f.required && !String(form.elements[f.name].value || '').trim());
      if (missing) { err.textContent = `Preencha: ${missing.label}`; err.hidden = false; return; }
      const btn = form.querySelector('[type=submit]'); btn.disabled = true;
      try { await onSubmit(readForm(form, fields)); close(); }
      catch (ex) { err.textContent = ex.message || String(ex); err.hidden = false; btn.disabled = false; }
    });
    return wrap;
  }

  // ------------------------------------------------------------------ telas públicas
  function viewHome() {
    const me = S.profile;
    const active = S.partners.filter(p => p.status === 'active');
    const featured = active.filter(p => p.featured), rest = active.filter(p => !p.featured);
    const grid = active.length ? `<div class="partners">${featured.map(p => partnerTile(p, true)).join('')}${rest.map(p => partnerTile(p)).join('')}</div>` : (S.catalogLoaded && !S.catalogError ? `<div class="notice">Os parceiros aparecem aqui assim que forem cadastrados.</div>` : '');
    const hero = me ? `
      <div class="member">
        <div class="member__head"><div><div class="eyebrow">Carteirinha</div><h1 class="h1">${esc(firstName(me.full_name) || 'Membro')}</h1><div class="small muted" style="margin-top:4px">${esc(cityName(me.city_id) || '')}</div></div>
          <span class="chip ${me.status === 'active' ? 'chip--good' : 'chip--bad'}">${me.status === 'active' ? 'Ativo' : 'Bloqueado'}</span></div>
        <div class="member__rows"><div class="member__row"><div class="member__label">Membro nº</div><div class="member__value member__value--big">${esc(me.member_no)}</div></div>
          <div class="member__row"><div class="member__label">Desconto</div><div class="member__value member__value--big">10%</div></div></div>
        <div class="actions" style="margin-top:0"><a class="btn btn--primary" href="#carteirinha">Abrir carteirinha com QR</a></div>
      </div>` : `
      <div class="member">
        <div class="eyebrow">Grátis · ${esc(S.cities[0] ? S.cities[0].name : 'Sinop')}</div>
        <h1 class="h1" style="margin-top:6px">Desconto em quem você já usa.</h1>
        <p class="lead">Barbearia, academia, dentista, peças e rádio. Entre no clube, mostre sua carteirinha e pague menos.</p>
        <div class="actions" style="margin-top:4px"><a class="btn btn--primary" href="#cadastro">Entrar no clube</a><a class="btn" href="#entrar">Já sou membro</a></div>
      </div>`;
    render(`
      <div class="topbar"><span class="eyebrow">${esc(CFG.CLUB_NAME)}</span><span class="chip chip--accent">10% nos parceiros</span></div>
      ${hero}
      <div class="section"><div class="section__head"><h2 class="h2">Parceiros</h2><span class="section__note">Toque para ver os descontos</span></div>${catalogState()}${grid}</div>
      <div class="section"><div class="section__head"><h2 class="h2">Como funciona</h2></div>
        <div class="steps">
          <div class="step"><span class="step__n">1</span><span class="step__t"><b>Cadastre-se</b> uma vez, de graça. Você recebe uma carteirinha digital com QR.</span></div>
          <div class="step"><span class="step__n">2</span><span class="step__t"><b>Escolha o parceiro</b> e veja o preço já com o desconto de membro.</span></div>
          <div class="step"><span class="step__n">3</span><span class="step__t"><b>Mostre a carteirinha</b> no balcão ou no WhatsApp. O parceiro valida em segundos.</span></div>
        </div></div>
      ${footer()}`);
  }

  function viewPartner(slug) {
    const p = partnerBySlug(slug);
    if (!p) return render(`<div class="topbar"><a class="back" href="#home">‹ Clube</a></div>${catalogState() || `<div class="notice" style="margin-top:16px">Parceiro não encontrado.</div>`}`);
    const offers = offersOf(p.id).filter(o => o.active || isAdmin());
    const services = offers.filter(o => o.kind !== 'plan'), plans = offers.filter(o => o.kind === 'plan');
    const memberTxt = S.profile ? ` Sou membro nº ${S.profile.member_no} do ${CFG.CLUB_NAME}.` : '';
    const acts = [];
    if (p.whatsapp) acts.push(`<a class="btn" href="${waLink(p.whatsapp, `Olá! Vim pelo ${CFG.CLUB_NAME}.${memberTxt}`)}" target="_blank" rel="noopener">${ICON.wa} WhatsApp</a>`);
    if (p.instagram) acts.push(`<a class="btn" href="https://www.instagram.com/${attr(p.instagram)}" target="_blank" rel="noopener">${ICON.ig} Instagram</a>`);
    if (p.booking_url) acts.push(`<a class="btn btn--primary" href="${attr(p.booking_url)}" target="_blank" rel="noopener">Abrir app / site</a>`);
    else if (p.website) acts.push(`<a class="btn btn--primary" href="${attr(p.website)}" target="_blank" rel="noopener">Abrir site</a>`);
    if (p.maps_url) acts.push(`<a class="btn" href="${attr(p.maps_url)}" target="_blank" rel="noopener">Ver rota</a>`);
    const info = [];
    if (p.phone) info.push(`<div class="info__row"><div><div class="info__label">Telefone</div><div class="info__value info__value--num" id="copy-phone">${esc(fmtPhone(p.phone))}</div></div><button class="btn btn--sm" type="button" data-act="copy" data-target="copy-phone">Copiar</button></div>`);
    if (p.address) info.push(`<div class="info__row"><div><div class="info__label">Endereço</div><div class="info__value" id="copy-addr">${esc(p.address)}</div></div><button class="btn btn--sm" type="button" data-act="copy" data-target="copy-addr">Copiar</button></div>`);
    const gate = S.profile ? `<div class="notice notice--good" style="margin-top:16px">Você é membro nº <b class="mono">${esc(S.profile.member_no)}</b>. Mostre sua <a href="#carteirinha">carteirinha</a> para usar o desconto.</div>`
      : `<div class="notice" style="margin-top:16px">Para usar o desconto, <a href="#cadastro">entre no clube</a> (grátis) e apresente sua carteirinha.</div>`;
    render(`<div style="${tint(p.brand_color)}">
      <div class="topbar"><a class="back" href="#home">‹ Clube</a><span class="chip chip--accent">${Number(p.default_discount_pct)}% membro</span></div>
      <div class="hero"><div class="hero__logo${heroFit(p)}">${p.logo_path ? `<img src="${attr(p.logo_path)}" alt="Logo ${attr(p.name)}">` : ''}</div>
        <div><h1 class="h1">${esc(p.name)}</h1><div class="hero__kind">${esc(p.category)}${p.city_id ? ' · ' + esc(cityName(p.city_id)) : ''}</div></div></div>
      ${p.tagline ? `<p class="hero__tag">${esc(p.tagline)}</p>` : ''}
      ${acts.length ? `<div class="actions">${acts.join('')}</div>` : ''}
      ${info.length ? `<div class="info">${info.join('')}</div>` : ''}
      ${gate}
      ${services.length ? `<div class="section"><div class="section__head"><h2 class="h2">${plans.length ? 'Serviços e produtos' : 'Ofertas'}</h2><span class="section__note">preço de membro</span></div><div class="offers">${services.map(o => offerCard(o, p)).join('')}</div></div>` : ''}
      ${plans.length ? `<div class="section"><div class="section__head"><h2 class="h2">Assinaturas</h2><span class="section__note">o cliente assina sozinho</span></div><div class="offers">${plans.map(o => offerCard(o, p)).join('')}</div></div>` : ''}
      ${!offers.length ? `<div class="section"><div class="notice">As ofertas deste parceiro entram em breve. O desconto de membro já vale no balcão.</div></div>` : ''}
      ${footer()}</div>`);
  }

  function viewSignup() {
    if (S.user) return go('carteirinha');
    const cityOpts = S.cities.map(c => ({ value: c.id, label: `${c.name} · ${c.state}` }));
    const def = S.cities.find(c => c.slug === CFG.CITY_DEFAULT_SLUG) || S.cities[0];
    const originOpts = [{ value: '', label: 'Prefiro não dizer' }].concat(S.partners.filter(p => p.status === 'active').map(p => ({ value: p.id, label: p.name })));
    const fields = [
      { name: 'full_name', label: 'Nome completo', required: true, autocomplete: 'name' },
      { name: 'phone', label: 'WhatsApp', required: true, type: 'tel', inputmode: 'tel', placeholder: '(66) 99999-9999', autocomplete: 'tel' },
      { name: 'email', label: 'E-mail', required: true, type: 'email', autocomplete: 'email' },
      { name: 'password', label: 'Senha', required: true, type: 'password', autocomplete: 'new-password', hint: 'Mínimo de 6 caracteres.' },
      { name: 'city_id', label: 'Cidade', type: 'select', options: cityOpts, default: def ? def.id : '' },
      { name: 'origin_partner_id', label: 'Onde conheceu o clube?', type: 'select', options: originOpts, default: '' },
      { name: 'terms', label: `Li e aceito os <a href="#termos" target="_blank">termos de uso</a> e a <a href="#privacidade" target="_blank">política de privacidade</a>.`, type: 'checkbox' },
      { name: 'marketing_opt_in', label: 'Quero receber novidades e promoções dos parceiros pelo WhatsApp.', type: 'checkbox' }
    ];
    render(`<div class="topbar"><a class="back" href="#home">‹ Clube</a><span class="chip chip--accent">Grátis</span></div>
      <h1 class="h1" style="margin-top:12px">Entrar no clube</h1>
      <p class="lead">Leva um minuto. Você recebe sua carteirinha digital na hora.</p>
      ${S.catalogError ? catalogState() : ''}
      <form class="form" id="signup" novalidate>${fields.map(f => formField(f, f.default)).join('')}
        <div class="form__error" hidden></div>
        <button class="btn btn--primary btn--block" type="submit">Criar minha carteirinha</button>
        <p class="small muted center" style="margin:0">Já é membro? <a href="#entrar">Entrar</a></p>
      </form>${footer()}`);
    const form = document.getElementById('signup');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const err = form.querySelector('.form__error'); err.hidden = true;
      const v = readForm(form, fields);
      const phone = normPhone(v.phone);
      if (!v.full_name || v.full_name.length < 3) return showErr(err, 'Informe seu nome completo.');
      if (phone.length < 12) return showErr(err, 'Informe um WhatsApp válido com DDD.');
      if (!v.email) return showErr(err, 'Informe seu e-mail.');
      if (!v.password || v.password.length < 6) return showErr(err, 'A senha precisa ter pelo menos 6 caracteres.');
      if (!v.terms) return showErr(err, 'Para entrar, aceite os termos e a política de privacidade.');
      const btn = form.querySelector('[type=submit]'); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Criando…';
      const { data, error } = await sb.auth.signUp({
        email: v.email, password: v.password,
        options: { emailRedirectTo: SITE_URL, data: { full_name: v.full_name, phone, city_id: v.city_id || null, origin_partner_id: v.origin_partner_id || null, terms_accepted: true, marketing_opt_in: !!v.marketing_opt_in } }
      });
      if (error) { btn.disabled = false; btn.textContent = 'Criar minha carteirinha'; return showErr(err, authError(error)); }
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        btn.disabled = false; btn.textContent = 'Criar minha carteirinha';
        return showErr(err, 'Este e-mail já tem cadastro. Entre ou recupere a senha.');
      }
      if (data.session) { toast('Bem-vindo ao clube!', 'good'); return; } // onAuthStateChange leva à carteirinha
      render(`<div class="topbar"><a class="back" href="#home">‹ Clube</a></div>
        <h1 class="h1" style="margin-top:12px">Falta confirmar seu e-mail</h1>
        <p class="lead">Enviamos um link para <b>${esc(v.email)}</b>. Abra o e-mail e toque no link para ativar a carteirinha. Se não chegar em alguns minutos, veja o spam.</p>
        <div class="actions"><a class="btn btn--primary" href="#entrar">Já confirmei, entrar</a></div>${footer()}`);
    });
  }
  function showErr(el, msg) { el.textContent = msg; el.hidden = false; el.scrollIntoView({ block: 'nearest' }); }

  function viewLogin() {
    if (S.user) return go('carteirinha');
    render(`<div class="topbar"><a class="back" href="#home">‹ Clube</a></div>
      <h1 class="h1" style="margin-top:12px">Entrar</h1>
      <form class="form" id="login" novalidate>
        <label class="field"><span>E-mail</span><input type="email" name="email" autocomplete="email" required></label>
        <label class="field"><span>Senha</span><input type="password" name="password" autocomplete="current-password" required></label>
        <div class="form__error" hidden></div>
        <button class="btn btn--primary btn--block" type="submit">Entrar</button>
        <p class="small muted center" style="margin:0"><a href="#recuperar">Esqueci a senha</a> · Novo aqui? <a href="#cadastro">Cadastre-se</a></p>
      </form>${footer()}`);
    const form = document.getElementById('login');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const err = form.querySelector('.form__error'); err.hidden = true;
      const btn = form.querySelector('[type=submit]'); btn.disabled = true;
      const { error } = await sb.auth.signInWithPassword({ email: form.email.value.trim(), password: form.password.value });
      if (error) { btn.disabled = false; return showErr(err, authError(error)); }
      history.replaceState(null, '', SITE_URL + '#carteirinha');
    });
  }

  function viewForgot() {
    render(`<div class="topbar"><a class="back" href="#entrar">‹ Entrar</a></div>
      <h1 class="h1" style="margin-top:12px">Recuperar senha</h1>
      <p class="lead">Enviamos um link para você criar uma senha nova.</p>
      <form class="form" id="forgot" novalidate>
        <label class="field"><span>E-mail do cadastro</span><input type="email" name="email" autocomplete="email" required></label>
        <div class="form__error" hidden></div><div class="form__ok" hidden></div>
        <button class="btn btn--primary btn--block" type="submit">Enviar link</button>
      </form>${footer()}`);
    const form = document.getElementById('forgot');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const err = form.querySelector('.form__error'), ok = form.querySelector('.form__ok');
      const btn = form.querySelector('[type=submit]'); btn.disabled = true;
      const { error } = await sb.auth.resetPasswordForEmail(form.email.value.trim(), { redirectTo: SITE_URL });
      if (error) { btn.disabled = false; return showErr(err, authError(error)); }
      ok.textContent = 'Se este e-mail tiver cadastro, o link chega em instantes (veja também o spam).'; ok.hidden = false;
    });
  }

  function viewNewPassword() {
    if (!S.user) return render(`<div class="topbar"><a class="back" href="#entrar">‹ Entrar</a></div><div class="notice" style="margin-top:16px">O link de recuperação expirou ou já foi usado. <a href="#recuperar">Peça outro</a>.</div>`);
    render(`<div class="topbar"><span class="eyebrow">Nova senha</span></div>
      <h1 class="h1" style="margin-top:12px">Crie uma senha nova</h1>
      <form class="form" id="newpass" novalidate>
        <label class="field"><span>Nova senha</span><input type="password" name="p1" autocomplete="new-password" required minlength="6"></label>
        <label class="field"><span>Repita a senha</span><input type="password" name="p2" autocomplete="new-password" required minlength="6"></label>
        <div class="form__error" hidden></div>
        <button class="btn btn--primary btn--block" type="submit">Salvar senha</button>
      </form>`);
    const form = document.getElementById('newpass');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const err = form.querySelector('.form__error'); err.hidden = true;
      if (form.p1.value.length < 6) return showErr(err, 'Mínimo de 6 caracteres.');
      if (form.p1.value !== form.p2.value) return showErr(err, 'As senhas não conferem.');
      const { error } = await sb.auth.updateUser({ password: form.p1.value });
      if (error) return showErr(err, authError(error));
      toast('Senha atualizada.', 'good'); go('carteirinha');
    });
  }

  // ------------------------------------------------------------------ carteirinha
  async function viewCard() {
    if (!S.user) return go('entrar');
    if (!S.profile) { await loadProfile(); if (!S.profile) return render(`<div class="notice" style="margin-top:16px">Seu perfil ainda está sendo criado. Atualize a página em instantes.</div>`); }
    const me = S.profile;
    const url = `${SITE_URL}#v/${me.member_no}/${me.card_token}`;
    const blocked = me.status !== 'active';
    render(`<div class="topbar"><a class="back" href="#home">‹ Clube</a><button class="btn btn--sm btn--ghost" type="button" data-act="signout">Sair</button></div>
      <div class="member">
        <div class="member__head"><div><div class="eyebrow">${esc(CFG.CLUB_NAME)}</div><h1 class="h1">${esc(me.full_name || 'Membro')}</h1><div class="small muted" style="margin-top:4px">${esc(cityName(me.city_id) || '')}${me.role !== 'member' ? ` · ${me.role === 'admin' ? 'Administrador' : 'Parceiro'}` : ''}</div></div>
          <span class="chip ${blocked ? 'chip--bad' : 'chip--good'}">${blocked ? 'Bloqueado' : 'Ativo'}</span></div>
        ${blocked ? `<div class="notice notice--bad">Sua conta está bloqueada${me.blocked_reason ? `: ${esc(me.blocked_reason)}` : ''}. Fale com o clube para regularizar.</div>` : `<div class="qr" id="qr"></div>`}
        <div class="member__rows">
          <div class="member__row"><div class="member__label">Membro nº</div><div class="member__value member__value--big">${esc(me.member_no)}</div></div>
          <div class="member__row"><div class="member__label">Desde</div><div class="member__value">${esc(monthYear(me.created_at))}</div></div>
          <div class="member__row"><div class="member__label">WhatsApp</div><div class="member__value">${esc(fmtPhone(me.phone) || '—')}</div></div>
          <div class="member__row"><div class="member__label">E-mail</div><div class="member__value small">${esc(me.email)}</div></div>
        </div>
      </div>
      <div class="section"><div class="section__head"><h2 class="h2">Como usar</h2></div>
        <div class="steps">
          <div class="step"><span class="step__n">1</span><span class="step__t">No balcão, mostre este QR. O parceiro lê com a câmera e vê que você é membro.</span></div>
          <div class="step"><span class="step__n">2</span><span class="step__t">No WhatsApp, diga seu número de membro: <b class="mono">${esc(me.member_no)}</b>.</span></div>
          <div class="step"><span class="step__n">3</span><span class="step__t">Adicione esta página à tela inicial do celular para abrir em um toque.</span></div>
        </div></div>
      <div class="section"><div class="section__head"><h2 class="h2">Meus usos</h2></div><div class="list" id="my-uses"><div class="skeleton"></div></div></div>
      <div class="section"><div class="section__head"><h2 class="h2">Meus dados</h2></div>
        <div class="actions" style="margin-top:0"><button class="btn" type="button" data-act="edit-me">Editar nome e WhatsApp</button><a class="btn" href="#recuperar">Trocar senha</a></div>
        <p class="small muted">Para excluir sua conta e seus dados, fale com o clube. Seus dados ficam só com o clube; o parceiro vê apenas seu primeiro nome e número ao validar.</p></div>
      ${footer()}`);
    if (!blocked && window.qrcode) {
      try { const qr = window.qrcode(0, 'M'); qr.addData(url); qr.make(); document.getElementById('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); } catch (e) { document.getElementById('qr').textContent = url; }
    }
    const { data } = await sb.from('redemptions').select('id, created_at, code, amount, partners(name), offers(name)').eq('member_id', me.id).order('created_at', { ascending: false }).limit(30);
    const el = document.getElementById('my-uses'); if (!el) return;
    el.innerHTML = (data && data.length) ? data.map(r => `<div class="row"><div class="row__main"><div class="row__t">${esc(r.partners ? r.partners.name : 'Parceiro')}</div><div class="row__s">${esc(r.offers ? r.offers.name : 'Desconto de membro')} · ${esc(fmtDateTime(r.created_at))}</div></div><span class="chip mono">${esc(r.code)}</span></div>`).join('')
      : `<div class="notice">Nenhum uso registrado ainda. Seu primeiro desconto aparece aqui.</div>`;
  }

  // ------------------------------------------------------------------ validação pública (QR)
  async function viewVerify(no, token) {
    render(`<div class="topbar"><a class="back" href="#home">‹ Clube</a><span class="chip chip--accent">Validação</span></div><div class="skeleton" style="margin-top:16px;height:120px;border-radius:14px"></div>`);
    const { data, error } = await sb.rpc('verify_member', { p_member_no: Number(no), p_token: String(token || '') });
    const m = Array.isArray(data) ? data[0] : data;
    if (error || !m) return render(`<div class="topbar"><a class="back" href="#home">‹ Clube</a><span class="chip chip--accent">Validação</span></div>
      <div class="member" style="border-color:rgba(255,107,107,.5)"><div class="eyebrow" style="color:var(--bad)">Carteirinha inválida</div><h1 class="h1">Não encontrada</h1><p class="lead">Este QR não corresponde a nenhum membro. Peça para a pessoa abrir a carteirinha pelo app e mostrar de novo.</p></div>`);
    const ok = m.status === 'active';
    let partnerBlock = '';
    if (isPartner() || isAdmin()) {
      const pid = myPartnerId();
      const partnerOpts = isAdmin() && !pid ? S.partners.filter(p => p.status === 'active') : (pid ? [partnerById(pid)].filter(Boolean) : []);
      const offersFor = p => offersOf(p.id).filter(offerOpen);
      partnerBlock = `<div class="section"><div class="section__head"><h2 class="h2">Registrar uso</h2><span class="section__note">conta como desconto usado</span></div>
        ${ok ? `<form class="form" id="redeem" style="margin-top:0">
          ${partnerOpts.length !== 1 ? `<label class="field"><span>Parceiro</span><select name="partner_id" id="redeem-partner">${partnerOpts.map(p => `<option value="${attr(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>` : `<input type="hidden" name="partner_id" value="${attr(partnerOpts[0].id)}">`}
          <label class="field"><span>Oferta</span><select name="offer_id" id="redeem-offer"></select></label>
          <label class="field"><span>Valor cobrado (opcional)</span><input type="number" name="amount" step="0.01" min="0" inputmode="decimal" placeholder="0,00"></label>
          <div class="form__error" hidden></div>
          <button class="btn btn--primary btn--block" type="submit">Confirmar desconto</button></form>` : `<div class="notice notice--bad">Membro bloqueado: não aplique o desconto.</div>`}
      </div>`;
      setTimeout(() => {
        const sel = document.getElementById('redeem-offer'), ps = document.getElementById('redeem-partner');
        const fill = () => { const p = partnerById(ps ? ps.value : partnerOpts[0].id); if (!sel || !p) return; sel.innerHTML = `<option value="">Desconto de membro (geral)</option>` + offersFor(p).map(o => `<option value="${attr(o.id)}">${esc(o.name)}${o.price != null ? ` · ${brl(withDiscount(o.price, pctOf(o, p)))}` : ''}</option>`).join(''); };
        fill(); if (ps) ps.addEventListener('change', fill);
        const form = document.getElementById('redeem');
        if (form) form.addEventListener('submit', async e => {
          e.preventDefault();
          const err = form.querySelector('.form__error'); err.hidden = true;
          const btn = form.querySelector('[type=submit]'); btn.disabled = true;
          const { data: r, error: er } = await sb.rpc('register_redemption', { p_member_no: Number(no), p_token: String(token), p_offer_id: form.offer_id.value || null, p_amount: form.amount.value ? Number(form.amount.value) : null, p_partner_id: form.partner_id.value || null });
          if (er) { btn.disabled = false; return showErr(err, er.message); }
          toast(`Desconto registrado · código ${r.code}`, 'good');
          await loadCatalog();
          render(`<div class="topbar"><a class="back" href="#parceiro">‹ Painel</a></div><div class="member" style="border-color:rgba(88,200,143,.5)"><div class="eyebrow" style="color:var(--good)">Registrado</div><h1 class="h1">${esc(m.first_name)} · nº ${esc(m.member_no)}</h1><p class="lead">Uso confirmado. Código <b class="mono">${esc(r.code)}</b>.</p><div class="actions"><a class="btn btn--primary" href="#parceiro/validar">Validar outro</a><a class="btn" href="#parceiro">Painel</a></div></div>`);
        });
      }, 0);
    }
    render(`<div class="topbar"><a class="back" href="#home">‹ Clube</a><span class="chip chip--accent">Validação</span></div>
      <div class="member" style="border-color:${ok ? 'rgba(88,200,143,.5)' : 'rgba(255,107,107,.5)'}">
        <div class="eyebrow" style="color:${ok ? 'var(--good)' : 'var(--bad)'}">${ok ? 'Membro ativo' : 'Membro bloqueado'}</div>
        <h1 class="h1">${esc(m.first_name)}</h1>
        <div class="member__rows">
          <div class="member__row"><div class="member__label">Membro nº</div><div class="member__value member__value--big">${esc(m.member_no)}</div></div>
          <div class="member__row"><div class="member__label">Desde</div><div class="member__value">${esc(monthYear(m.member_since))}</div></div>
          <div class="member__row"><div class="member__label">Cidade</div><div class="member__value">${esc(m.city || '—')}</div></div>
          <div class="member__row"><div class="member__label">Desconto</div><div class="member__value member__value--big">${ok ? '10%' : '—'}</div></div>
        </div>
        ${ok ? `<p class="small muted" style="margin:0">Confira se o nome bate com a pessoa. O desconto é pessoal.</p>` : ''}
      </div>
      ${partnerBlock || (ok ? `<p class="small muted" style="margin-top:14px">É parceiro? <a href="#entrar">Entre</a> para registrar o uso.</p>` : '')}
      ${footer()}`);
    if (partnerBlock) { /* o setTimeout acima liga o formulário depois do render */ }
  }

  // ------------------------------------------------------------------ painel do parceiro
  async function viewPartnerPanel(tab) {
    if (!S.user) return go('entrar');
    if (!S.profile) await loadProfile();
    const pid = myPartnerId();
    if (!isPartner() || !pid) return render(`<div class="topbar"><a class="back" href="#home">‹ Clube</a></div><div class="notice" style="margin-top:16px">${isAdmin() ? 'Como administrador, vincule sua conta a um parceiro em Admin › Membros para usar este painel.' : 'Este painel é para parceiros do clube.'}</div>`);
    const p = partnerById(pid);
    if (!p) return render(`<div class="notice" style="margin-top:16px">Parceiro não encontrado.</div>`);
    tab = tab || S.partnerTab || 'visao'; S.partnerTab = tab;
    const tabs = [['visao', 'Visão geral'], ['validar', 'Validar'], ['ofertas', 'Ofertas'], ['dados', 'Meus dados'], ['usos', 'Usos']];
    const head = `<div class="topbar"><a class="back" href="#home">‹ Clube</a><span class="chip chip--accent">${esc(p.name)}</span></div>
      <h1 class="h1" style="margin-top:10px">Painel do parceiro</h1>
      <div class="tabs">${tabs.map(([k, l]) => `<a class="tab" href="#parceiro/${k}" aria-selected="${k === tab}">${l}</a>`).join('')}</div>`;
    if (tab === 'visao') {
      render(head + `<div class="stats" id="pstats"><div class="skeleton" style="height:70px"></div></div>
        <div class="section"><div class="section__head"><h2 class="h2">Sua página no clube</h2></div>
          <div class="actions" style="margin-top:0"><a class="btn btn--primary" href="#p/${attr(p.slug)}">Ver como o membro vê</a><button class="btn" type="button" data-act="copy-text" data-text="${attr(SITE_URL + '#p/' + p.slug)}">Copiar link</button></div></div>
        <div class="section"><div class="section__head"><h2 class="h2">No balcão</h2></div>
          <div class="steps"><div class="step"><span class="step__n">1</span><span class="step__t">O membro mostra o QR da carteirinha.</span></div>
          <div class="step"><span class="step__n">2</span><span class="step__t">Leia com a câmera do celular (ou pela aba Validar). A tela confirma se está ativo.</span></div>
          <div class="step"><span class="step__n">3</span><span class="step__t">Toque em <b>Confirmar desconto</b>. Fica registrado para você e para o clube.</span></div></div></div>`, true);
      const { data } = await sb.from('v_admin_partner_stats').select('*').eq('id', pid).maybeSingle();
      const el = document.getElementById('pstats'); if (!el) return;
      const s = data || {};
      el.innerHTML = [['Usos do desconto', s.redemptions], ['Membros atendidos', s.unique_members], ['Membros que você trouxe', s.members_brought], ['Ofertas ativas', s.active_offers]].map(([l, n]) => `<div class="stat"><div class="stat__n">${esc(n ?? 0)}</div><div class="stat__l">${l}</div></div>`).join('');
      return;
    }
    if (tab === 'validar') {
      render(head + `<div class="section"><div class="section__head"><h2 class="h2">Ler QR da carteirinha</h2></div>
        <div id="scan-area"><button class="btn btn--primary btn--block" type="button" data-act="scan-start">Abrir câmera</button><p class="small muted">Se a câmera não abrir aqui, leia o QR com o app de câmera do celular: ele abre a página de validação já logada.</p></div>
        <form class="form" id="manual" novalidate><label class="field"><span>Ou cole o link / número e código</span><input name="q" placeholder="https://… ou 1001/abc123…"></label><button class="btn" type="submit">Validar</button></form></div>`, true);
      document.getElementById('manual').addEventListener('submit', e => {
        e.preventDefault();
        const q = e.target.q.value.trim();
        const m = q.match(/v\/(\d+)\/([a-z0-9]+)/i) || q.match(/^(\d+)[\/\s-]+([a-z0-9]+)$/i);
        if (!m) return toast('Não reconheci. Cole o link completo do QR.', 'bad');
        go(`v/${m[1]}/${m[2]}`);
      });
      return;
    }
    if (tab === 'ofertas') {
      const list = offersOf(pid);
      render(head + `<div class="tools"><button class="btn btn--primary" type="button" data-act="offer-new" data-partner="${attr(pid)}">Nova oferta</button></div>
        <div class="offers" style="margin-top:12px">${list.length ? list.map(o => offerCard(o, p, { actions: offerAdminActions(o) })).join('') : `<div class="notice">Nenhuma oferta ainda. Cadastre serviços, produtos ou planos com o preço cheio; o desconto de membro é aplicado automaticamente.</div>`}</div>`, true);
      return;
    }
    if (tab === 'dados') {
      render(head + `<div class="notice" style="margin-top:14px">Estes dados aparecem na sua página do clube.</div><div class="tools"><button class="btn btn--primary" type="button" data-act="partner-edit" data-id="${attr(pid)}" data-self="1">Editar dados</button></div>
        <div class="info">${[['Nome', p.name], ['Chamada', p.tagline], ['WhatsApp', fmtPhone(p.whatsapp)], ['Instagram', p.instagram ? '@' + p.instagram : ''], ['App / site', p.booking_url || p.website], ['Endereço', p.address], ['Telefone', fmtPhone(p.phone)], ['Desconto padrão', Number(p.default_discount_pct) + '%']].map(([l, v]) => `<div class="info__row"><div><div class="info__label">${l}</div><div class="info__value">${esc(v || '—')}</div></div></div>`).join('')}</div>`, true);
      return;
    }
    if (tab === 'usos') {
      render(head + `<div class="tablewrap" id="uses"><div class="skeleton" style="margin:12px"></div></div>`, true);
      const { data } = await sb.from('v_partner_redemptions').select('*').eq('partner_id', pid).order('created_at', { ascending: false }).limit(200);
      const el = document.getElementById('uses'); if (!el) return;
      el.innerHTML = usesTable(data || [], false);
    }
  }
  function usesTable(rows, showPartner) {
    if (!rows.length) return `<div class="notice" style="border:0">Nenhum uso registrado ainda.</div>`;
    return `<table><thead><tr><th>Quando</th>${showPartner ? '<th>Parceiro</th>' : ''}<th>Membro</th><th>Oferta</th><th>Valor</th><th>Código</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${esc(fmtDateTime(r.created_at))}</td>${showPartner ? `<td>${esc((partnerById(r.partner_id) || {}).name || '')}</td>` : ''}<td>${esc(r.member_first_name)} · <span class="mono">${esc(r.member_no)}</span></td><td>${esc(r.offer_name || 'Desconto geral')}</td><td class="mono">${r.amount != null ? brl(r.amount) : '—'}</td><td class="mono">${esc(r.code)}</td></tr>`).join('')}</tbody></table>`;
  }
  function offerAdminActions(o) {
    return `<button class="btn btn--xs" type="button" data-act="offer-edit" data-id="${attr(o.id)}">Editar</button><button class="btn btn--xs" type="button" data-act="offer-toggle" data-id="${attr(o.id)}">${o.active ? 'Pausar' : 'Ativar'}</button><button class="btn btn--xs btn--danger" type="button" data-act="offer-del" data-id="${attr(o.id)}">Excluir</button>`;
  }

  // ------------------------------------------------------------------ scanner (câmera)
  async function startScanner() {
    const area = document.getElementById('scan-area'); if (!area) return;
    if (!('BarcodeDetector' in window) || !navigator.mediaDevices) { area.innerHTML = `<div class="notice">Este navegador não lê QR pela página. Use o app de câmera do celular: ao apontar para o QR, ele abre a validação.</div>`; return; }
    area.innerHTML = `<video class="scan" id="scan-video" playsinline muted></video><div class="actions"><button class="btn" type="button" data-act="scan-stop">Fechar câmera</button></div>`;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const video = document.getElementById('scan-video'); video.srcObject = stream; await video.play();
      const det = new window.BarcodeDetector({ formats: ['qr_code'] });
      S.scanner = { stream, timer: null };
      const tick = async () => {
        if (!S.scanner) return;
        try {
          const codes = await det.detect(video);
          const hit = codes.map(c => c.rawValue).find(v => /#v\/\d+\/[a-z0-9]+/i.test(v || ''));
          if (hit) { const m = hit.match(/#v\/(\d+)\/([a-z0-9]+)/i); stopScanner(); return go(`v/${m[1]}/${m[2]}`); }
        } catch (e) { /* tenta de novo */ }
        S.scanner.timer = setTimeout(tick, 300);
      };
      tick();
    } catch (e) { area.innerHTML = `<div class="notice">Não consegui abrir a câmera (${esc(e.message)}). Use o app de câmera do celular.</div>`; }
  }
  function stopScanner() {
    if (!S.scanner) return;
    clearTimeout(S.scanner.timer);
    try { S.scanner.stream.getTracks().forEach(t => t.stop()); } catch (e) { /* nada */ }
    S.scanner = null;
  }

  // ------------------------------------------------------------------ administração
  async function viewAdmin(tab) {
    if (!S.user) return go('entrar');
    if (!S.profile) await loadProfile();
    if (!isAdmin()) return render(`<div class="topbar"><a class="back" href="#home">‹ Clube</a></div><div class="notice" style="margin-top:16px">Área restrita ao administrador.</div>`);
    tab = tab || S.adminTab || 'membros'; S.adminTab = tab;
    const tabs = [['membros', 'Membros'], ['parceiros', 'Parceiros'], ['ofertas', 'Ofertas'], ['usos', 'Usos'], ['bloqueios', 'Bloqueios'], ['cidades', 'Cidades']];
    const head = `<div class="topbar"><a class="back" href="#home">‹ Clube</a><span class="chip chip--accent">Administrador</span></div>
      <h1 class="h1" style="margin-top:10px">Administração</h1>
      <div class="tabs">${tabs.map(([k, l]) => `<a class="tab" href="#admin/${k}" aria-selected="${k === tab}">${l}</a>`).join('')}</div>`;

    if (tab === 'membros') {
      render(head + `<div class="stats" id="mstats"></div><div class="tools"><input id="msearch" placeholder="Buscar por nome, e-mail, telefone ou nº"><select id="mfilter"><option value="">Todos</option><option value="active">Ativos</option><option value="blocked">Bloqueados</option><option value="partner">Parceiros</option><option value="admin">Admins</option></select></div><div class="tablewrap" id="members"><div class="skeleton" style="margin:12px"></div></div>`, true);
      const { data, error } = await sb.from('v_admin_members').select('*').order('created_at', { ascending: false }).limit(1000);
      if (error) return toast(error.message, 'bad');
      S.members = data || [];
      const st = document.getElementById('mstats');
      if (st) st.innerHTML = [['Membros', S.members.length], ['Ativos', S.members.filter(m => m.status === 'active').length], ['Bloqueados', S.members.filter(m => m.status === 'blocked').length], ['Com uso', S.members.filter(m => Number(m.redemptions) > 0).length], ['Aceitam novidades', S.members.filter(m => m.marketing_opt_in).length]].map(([l, n]) => `<div class="stat"><div class="stat__n">${n}</div><div class="stat__l">${l}</div></div>`).join('');
      const draw = () => {
        const q = (document.getElementById('msearch').value || '').toLowerCase().trim();
        const f = document.getElementById('mfilter').value;
        const rows = S.members.filter(m => (!q || [m.full_name, m.email, m.phone, String(m.member_no)].some(x => String(x || '').toLowerCase().includes(q))) && (!f || (f === 'active' || f === 'blocked' ? m.status === f : m.role === f)));
        document.getElementById('members').innerHTML = rows.length ? `<table><thead><tr><th>Nº</th><th>Nome</th><th>Contato</th><th>Cidade</th><th>Origem</th><th>Papel</th><th>Status</th><th>Usos</th><th>Desde</th><th>Ações</th></tr></thead><tbody>
          ${rows.map(m => `<tr><td class="mono">${esc(m.member_no)}</td><td>${esc(m.full_name)}</td><td class="small">${esc(m.email)}<br>${esc(fmtPhone(m.phone))}</td><td>${esc(m.city || '')}</td><td>${esc(m.origin_partner || '')}</td><td>${m.role === 'admin' ? 'Admin' : m.role === 'partner' ? `Parceiro<br><span class="small muted">${esc(m.partner_name || '')}</span>` : 'Membro'}</td>
            <td><span class="chip ${m.status === 'active' ? 'chip--good' : 'chip--bad'}">${m.status === 'active' ? 'Ativo' : 'Bloqueado'}</span>${m.blocked_reason ? `<br><span class="small muted">${esc(m.blocked_reason)}</span>` : ''}</td><td class="mono">${esc(m.redemptions)}</td><td>${esc(fmtDate(m.created_at))}</td>
            <td>${m.id === S.user.id ? '<span class="small muted">você</span>' : `${m.status === 'active' ? `<button class="btn btn--xs" data-act="m-block" data-id="${attr(m.id)}">Bloquear</button>` : `<button class="btn btn--xs" data-act="m-unblock" data-id="${attr(m.id)}">Desbloquear</button>`}<button class="btn btn--xs" data-act="m-reset" data-email="${attr(m.email)}">Reset senha</button><button class="btn btn--xs" data-act="m-role" data-id="${attr(m.id)}" data-role="${attr(m.role)}" data-partner="${attr(m.partner_id || '')}">Papel</button><button class="btn btn--xs btn--danger" data-act="m-del" data-id="${attr(m.id)}" data-name="${attr(m.full_name)}">Excluir</button>`}</td></tr>`).join('')}</tbody></table>` : `<div class="notice" style="border:0">Nenhum membro encontrado.</div>`;
      };
      document.getElementById('msearch').addEventListener('input', draw);
      document.getElementById('mfilter').addEventListener('change', draw);
      draw();
      return;
    }
    if (tab === 'parceiros') {
      render(head + `<div class="tools"><button class="btn btn--primary" type="button" data-act="partner-new">Novo parceiro</button></div><div class="tablewrap" id="plist"><div class="skeleton" style="margin:12px"></div></div>`, true);
      const { data } = await sb.from('v_admin_partner_stats').select('*');
      const stats = {}; (data || []).forEach(s => { stats[s.id] = s; });
      const el = document.getElementById('plist'); if (!el) return;
      el.innerHTML = `<table><thead><tr><th>Parceiro</th><th>Cidade</th><th>Status</th><th>Ofertas</th><th>Usos</th><th>Membros atendidos</th><th>Trouxe</th><th>Desconto</th><th>Ações</th></tr></thead><tbody>
        ${S.partners.map(p => { const s = stats[p.id] || {}; return `<tr><td><b>${esc(p.name)}</b><br><span class="small muted">${esc(p.slug)} · ${esc(p.category)}</span></td><td>${esc(cityName(p.city_id))}</td><td><span class="chip ${p.status === 'active' ? 'chip--good' : 'chip--warn'}">${p.status}</span>${p.featured ? ' <span class="chip chip--accent">destaque</span>' : ''}</td><td class="mono">${esc(s.active_offers ?? 0)}</td><td class="mono">${esc(s.redemptions ?? 0)}</td><td class="mono">${esc(s.unique_members ?? 0)}</td><td class="mono">${esc(s.members_brought ?? 0)}</td><td class="mono">${Number(p.default_discount_pct)}%</td>
          <td><button class="btn btn--xs" data-act="partner-edit" data-id="${attr(p.id)}">Editar</button><button class="btn btn--xs" data-act="partner-status" data-id="${attr(p.id)}" data-status="${p.status === 'active' ? 'paused' : 'active'}">${p.status === 'active' ? 'Pausar' : 'Ativar'}</button><a class="btn btn--xs" href="#admin/ofertas/${attr(p.id)}">Ofertas</a><a class="btn btn--xs" href="#p/${attr(p.slug)}">Ver</a></td></tr>`; }).join('')}</tbody></table>`;
      return;
    }
    if (tab === 'ofertas') {
      const pid = (location.hash.split('/')[2]) || (S.partners[0] || {}).id;
      const p = partnerById(pid);
      render(head + `<div class="tools"><select id="osel">${S.partners.map(x => `<option value="${attr(x.id)}"${x.id === pid ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>${p ? `<button class="btn btn--primary" type="button" data-act="offer-new" data-partner="${attr(pid)}">Nova oferta</button>` : ''}</div>
        <div class="offers" style="margin-top:12px">${p ? (offersOf(pid).length ? offersOf(pid).map(o => offerCard(o, p, { actions: offerAdminActions(o) })).join('') : `<div class="notice">Sem ofertas. Cadastre com o preço cheio; o desconto de membro é aplicado automaticamente.</div>`) : ''}</div>`, true);
      document.getElementById('osel').addEventListener('change', e => go('admin/ofertas/' + e.target.value));
      return;
    }
    if (tab === 'usos') {
      render(head + `<div class="tablewrap" id="uses"><div class="skeleton" style="margin:12px"></div></div>`, true);
      const { data } = await sb.from('v_partner_redemptions').select('*').order('created_at', { ascending: false }).limit(300);
      const el = document.getElementById('uses'); if (el) el.innerHTML = usesTable(data || [], true);
      return;
    }
    if (tab === 'bloqueios') {
      render(head + `<div class="tools"><button class="btn btn--primary" type="button" data-act="block-new">Bloquear e-mail/telefone</button></div><div class="notice" style="margin-top:12px">Quem está nesta lista não consegue se cadastrar de novo.</div><div class="tablewrap" id="blist"><div class="skeleton" style="margin:12px"></div></div>`, true);
      const { data } = await sb.from('blocklist').select('*').order('created_at', { ascending: false });
      const el = document.getElementById('blist'); if (!el) return;
      el.innerHTML = (data && data.length) ? `<table><thead><tr><th>E-mail</th><th>Telefone</th><th>Motivo</th><th>Quando</th><th></th></tr></thead><tbody>${data.map(b => `<tr><td>${esc(b.email || '—')}</td><td class="mono">${esc(fmtPhone(b.phone) || '—')}</td><td>${esc(b.reason || '')}</td><td>${esc(fmtDate(b.created_at))}</td><td><button class="btn btn--xs" data-act="block-del" data-id="${attr(b.id)}">Remover</button></td></tr>`).join('')}</tbody></table>` : `<div class="notice" style="border:0">Lista vazia.</div>`;
      return;
    }
    if (tab === 'cidades') {
      render(head + `<div class="tools"><button class="btn btn--primary" type="button" data-act="city-new">Nova cidade</button></div><div class="list">${S.cities.map(c => `<div class="row"><div class="row__main"><div class="row__t">${esc(c.name)} · ${esc(c.state)}</div><div class="row__s">${esc(c.slug)} · ${S.partners.filter(p => p.city_id === c.id).length} parceiros</div></div><span class="chip ${c.active ? 'chip--good' : 'chip--warn'}">${c.active ? 'Ativa' : 'Inativa'}</span></div>`).join('')}</div>`, true);
    }
  }

  // ------------------------------------------------------------------ formulários de cadastro (admin/parceiro)
  const partnerFields = (self) => [
    { name: 'name', label: 'Nome', required: true },
    ...(self ? [] : [{ name: 'slug', label: 'Identificador (URL)', required: true, hint: 'Só letras minúsculas, números e hífen. Ex.: altezza' },
      { name: 'city_id', label: 'Cidade', type: 'select', options: S.cities.map(c => ({ value: c.id, label: `${c.name} · ${c.state}` })), required: true },
      { name: 'category', label: 'Categoria', required: true, placeholder: 'barbearia, academia, odontologia…' },
      { name: 'default_discount_pct', label: 'Desconto padrão (%)', type: 'number', step: '0.5', min: 0 },
      { name: 'brand_color', label: 'Cor da marca (hex)', placeholder: '#d9b35b' },
      { name: 'logo_path', label: 'Logo (arquivo em assets/)', placeholder: 'assets/nome.png' },
      { name: 'featured', label: 'Destaque na entrada', type: 'checkbox' },
      { name: 'sort_order', label: 'Ordem', type: 'number' }]),
    { name: 'tagline', label: 'Chamada curta' },
    { name: 'whatsapp', label: 'WhatsApp (com DDD)', type: 'tel' },
    { name: 'instagram', label: 'Instagram (sem @)' },
    { name: 'booking_url', label: 'Link do app/site onde o cliente assina ou agenda', type: 'url' },
    { name: 'website', label: 'Site', type: 'url' },
    { name: 'address', label: 'Endereço' },
    { name: 'phone', label: 'Telefone fixo', type: 'tel' },
    { name: 'maps_url', label: 'Link do Google Maps', type: 'url' }
  ];
  const offerFields = () => [
    { name: 'kind', label: 'Tipo', type: 'select', options: [{ value: 'service', label: 'Serviço' }, { value: 'product', label: 'Produto' }, { value: 'plan', label: 'Plano / assinatura' }], required: true },
    { name: 'name', label: 'Nome', required: true },
    { name: 'description', label: 'Descrição curta' },
    { name: 'price', label: 'Preço cheio (R$)', type: 'number', step: '0.01', min: 0, hint: 'Deixe vazio para "valor no app / WhatsApp".' },
    { name: 'discount_pct', label: 'Desconto (%)', type: 'number', step: '0.5', min: 0, hint: 'Vazio = desconto padrão do parceiro.' },
    { name: 'external_url', label: 'Link para agendar / assinar / comprar', type: 'url', hint: 'Vazio = botão abre o WhatsApp do parceiro.' },
    { name: 'cta_label', label: 'Texto do botão', placeholder: 'Agendar com desconto' },
    { name: 'starts_at', label: 'Começa em', type: 'datetime-local' },
    { name: 'ends_at', label: 'Termina em', type: 'datetime-local', hint: 'Para promoção relâmpago. Vazio = sem prazo.' },
    { name: 'max_redemptions', label: 'Limite de usos', type: 'number', min: 1, hint: 'Vazio = ilimitado.' },
    { name: 'sort_order', label: 'Ordem', type: 'number' },
    { name: 'active', label: 'Ativa', type: 'checkbox', default: true }
  ];

  async function must(promise) { const { data, error } = await promise; if (error) throw new Error(error.message); return data; }

  const ACT = {
    async signout() { signOut(); },
    copy(d, el) { const t = document.getElementById(d.target); copyText(t ? t.textContent.trim() : '', el); },
    'copy-text'(d, el) { copyText(d.text, el); },
    'scan-start'() { startScanner(); },
    'scan-stop'() { stopScanner(); viewPartnerPanel('validar'); },
    'edit-me'() {
      const me = S.profile;
      openModal({ title: 'Meus dados', fields: [{ name: 'full_name', label: 'Nome completo', required: true }, { name: 'phone', label: 'WhatsApp', required: true, type: 'tel' }], values: { full_name: me.full_name, phone: fmtPhone(me.phone) },
        onSubmit: async v => { await must(sb.from('profiles').update({ full_name: v.full_name, phone: normPhone(v.phone) }).eq('id', me.id)); await loadProfile(); toast('Dados atualizados.', 'good'); viewCard(); } });
    },
    'm-block'(d) {
      openModal({ title: 'Bloquear membro', fields: [{ name: 'reason', label: 'Motivo (o membro vê)', required: true }], submitLabel: 'Bloquear', danger: true,
        onSubmit: async v => { await must(sb.rpc('admin_set_status', { p_user: d.id, p_status: 'blocked', p_reason: v.reason })); toast('Membro bloqueado.'); viewAdmin('membros'); } });
    },
    async 'm-unblock'(d) { try { await must(sb.rpc('admin_set_status', { p_user: d.id, p_status: 'active', p_reason: null })); toast('Membro desbloqueado.', 'good'); viewAdmin('membros'); } catch (e) { toast(e.message, 'bad'); } },
    async 'm-reset'(d) { const { error } = await sb.auth.resetPasswordForEmail(d.email, { redirectTo: SITE_URL }); toast(error ? authError(error) : `Link de nova senha enviado para ${d.email}.`, error ? 'bad' : 'good'); },
    'm-role'(d) {
      openModal({ title: 'Papel do membro', fields: [{ name: 'role', label: 'Papel', type: 'select', options: [{ value: 'member', label: 'Membro' }, { value: 'partner', label: 'Parceiro (acessa o painel da empresa)' }, { value: 'admin', label: 'Administrador' }], required: true }, { name: 'partner_id', label: 'Empresa (para parceiro ou admin que valida no balcão)', type: 'select', options: [{ value: '', label: '—' }].concat(S.partners.map(p => ({ value: p.id, label: p.name }))) }],
        values: { role: d.role, partner_id: d.partner }, submitLabel: 'Aplicar',
        onSubmit: async v => {
          await must(sb.rpc('admin_set_role', { p_user: d.id, p_role: v.role, p_partner_id: v.partner_id || null }));
          if (v.role === 'admin' && v.partner_id) await must(sb.from('profiles').update({ partner_id: v.partner_id }).eq('id', d.id));
          toast('Papel atualizado.', 'good'); if (d.id === S.user.id) await loadProfile(); renderNav(); viewAdmin('membros');
        } });
    },
    'm-del'(d) {
      openModal({ title: `Excluir ${d.name}`, danger: true, submitLabel: 'Excluir definitivamente',
        fields: [{ name: 'block', label: 'Impedir que volte a se cadastrar (bloqueia e-mail e telefone)', type: 'checkbox' }, { name: 'reason', label: 'Motivo (uso interno)' }],
        onSubmit: async v => { await must(sb.rpc('admin_delete_member', { p_user: d.id, p_block: !!v.block, p_reason: v.reason || null })); toast('Membro excluído.'); viewAdmin('membros'); } });
    },
    'partner-new'() {
      openModal({ title: 'Novo parceiro', fields: partnerFields(false), values: { default_discount_pct: 10, sort_order: 100, status: 'active' },
        onSubmit: async v => { v.slug = slugify(v.slug); v.whatsapp = v.whatsapp ? normPhone(v.whatsapp) : null; v.phone = v.phone ? digits(v.phone) : null; v.instagram = v.instagram ? v.instagram.replace(/^@/, '') : null; await must(sb.from('partners').insert(v)); await loadCatalog(); toast('Parceiro criado.', 'good'); viewAdmin('parceiros'); } });
    },
    'partner-edit'(d) {
      const p = partnerById(d.id); const self = !!d.self;
      openModal({ title: `Editar ${p.name}`, fields: partnerFields(self), values: Object.assign({}, p, { whatsapp: fmtPhone(p.whatsapp), phone: fmtPhone(p.phone) }),
        onSubmit: async v => { if (!self) v.slug = slugify(v.slug); v.whatsapp = v.whatsapp ? normPhone(v.whatsapp) : null; v.phone = v.phone ? digits(v.phone) : null; v.instagram = v.instagram ? v.instagram.replace(/^@/, '') : null; await must(sb.from('partners').update(v).eq('id', d.id)); await loadCatalog(); toast('Parceiro atualizado.', 'good'); self ? viewPartnerPanel('dados') : viewAdmin('parceiros'); } });
    },
    async 'partner-status'(d) { try { await must(sb.from('partners').update({ status: d.status }).eq('id', d.id)); await loadCatalog(); toast('Status atualizado.', 'good'); viewAdmin('parceiros'); } catch (e) { toast(e.message, 'bad'); } },
    'offer-new'(d) {
      openModal({ title: 'Nova oferta', fields: offerFields(), values: { active: true, sort_order: 100, kind: 'service' },
        onSubmit: async v => { v.partner_id = d.partner; await must(sb.from('offers').insert(v)); await loadCatalog(); toast('Oferta criada.', 'good'); afterOffer(d.partner); } });
    },
    'offer-edit'(d) {
      const o = S.offers.find(x => x.id === d.id);
      openModal({ title: `Editar ${o.name}`, fields: offerFields(), values: o,
        onSubmit: async v => { await must(sb.from('offers').update(v).eq('id', d.id)); await loadCatalog(); toast('Oferta atualizada.', 'good'); afterOffer(o.partner_id); } });
    },
    async 'offer-toggle'(d) { const o = S.offers.find(x => x.id === d.id); try { await must(sb.from('offers').update({ active: !o.active }).eq('id', d.id)); await loadCatalog(); afterOffer(o.partner_id); } catch (e) { toast(e.message, 'bad'); } },
    async 'offer-del'(d) { const o = S.offers.find(x => x.id === d.id); if (!confirm(`Excluir a oferta "${o.name}"?`)) return; try { await must(sb.from('offers').delete().eq('id', d.id)); await loadCatalog(); toast('Oferta excluída.'); afterOffer(o.partner_id); } catch (e) { toast(e.message, 'bad'); } },
    'block-new'() {
      openModal({ title: 'Bloquear cadastro', fields: [{ name: 'email', label: 'E-mail', type: 'email' }, { name: 'phone', label: 'Telefone', type: 'tel' }, { name: 'reason', label: 'Motivo' }], submitLabel: 'Bloquear', danger: true,
        onSubmit: async v => { if (!v.email && !v.phone) throw new Error('Informe e-mail ou telefone.'); await must(sb.from('blocklist').insert({ email: v.email || null, phone: v.phone ? normPhone(v.phone) : null, reason: v.reason || null, created_by: S.user.id })); toast('Bloqueado.'); viewAdmin('bloqueios'); } });
    },
    async 'block-del'(d) { try { await must(sb.from('blocklist').delete().eq('id', d.id)); toast('Removido da lista.'); viewAdmin('bloqueios'); } catch (e) { toast(e.message, 'bad'); } },
    'city-new'() {
      openModal({ title: 'Nova cidade', fields: [{ name: 'name', label: 'Cidade', required: true }, { name: 'state', label: 'UF', required: true, placeholder: 'MT' }],
        onSubmit: async v => { await must(sb.from('cities').insert({ name: v.name, state: v.state.toUpperCase().slice(0, 2), slug: slugify(`${v.name}-${v.state}`) })); await loadCatalog(); toast('Cidade criada.', 'good'); viewAdmin('cidades'); } });
    }
  };
  function afterOffer(pid) { if (location.hash.startsWith('#admin')) go('admin/ofertas/' + pid); else viewPartnerPanel('ofertas'); }
  function copyText(text, el) {
    const done = () => { if (el) { const t = el.textContent; el.textContent = 'Copiado'; setTimeout(() => { el.textContent = t; }, 1500); } };
    try { navigator.clipboard.writeText(text).then(done, () => toast(text)); } catch (e) { toast(text); }
  }
  $view.addEventListener('click', e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const fn = ACT[el.dataset.act]; if (!fn) return;
    e.preventDefault();
    Promise.resolve(fn(el.dataset, el)).catch(err => toast(err.message || String(err), 'bad'));
  });

  // ------------------------------------------------------------------ textos legais
  function viewTerms() {
    render(`<div class="topbar"><a class="back" href="#home">‹ Clube</a></div><h1 class="h1" style="margin-top:12px">Termos de uso</h1>
      <div class="prose" style="margin-top:12px;font-size:14px">
      <p>O ${esc(CFG.CLUB_NAME)} é um programa gratuito de benefícios que reúne empresas parceiras e oferece descontos a pessoas cadastradas (membros).</p>
      <h3>1. Cadastro e carteirinha</h3><p>O cadastro é pessoal e intransferível. A carteirinha digital identifica o membro perante os parceiros. Não compartilhe seu acesso.</p>
      <h3>2. Descontos</h3><p>Os descontos são concedidos diretamente por cada parceiro, nas condições publicadas na página dele, e podem ter validade e limite de uso. O clube não vende, não intermedeia pagamentos e não responde pela prestação do serviço do parceiro.</p>
      <h3>3. Conduta</h3><p>O clube pode suspender ou excluir cadastros em caso de uso indevido, fraude ou dados falsos, e pode impedir novo cadastro nesses casos.</p>
      <h3>4. Alterações</h3><p>Parceiros, ofertas e estes termos podem mudar a qualquer momento. A versão vigente é a publicada nesta página.</p>
      <h3>5. Gratuidade</h3><p>A participação do membro é gratuita. Qualquer mudança futura será comunicada com antecedência e dependerá de nova aceitação.</p>
      <p class="muted small">Última atualização: outubro de 2026.</p></div>${footer()}`);
  }
  function viewPrivacy() {
    render(`<div class="topbar"><a class="back" href="#home">‹ Clube</a></div><h1 class="h1" style="margin-top:12px">Política de privacidade</h1>
      <div class="prose" style="margin-top:12px;font-size:14px">
      <h3>Quais dados coletamos</h3><p>Nome, WhatsApp, e-mail, cidade e, se você informar, por qual parceiro conheceu o clube. Registramos também a data de aceite destes termos e os usos de desconto validados pelos parceiros.</p>
      <h3>Para quê</h3><ul><li>Identificar você como membro e emitir a carteirinha.</li><li>Permitir que o parceiro confirme o desconto no balcão.</li><li>Falar com você sobre sua conta.</li><li>Enviar novidades e promoções <b>somente se você autorizar</b> no cadastro; dá para cancelar a qualquer momento.</li></ul>
      <h3>Com quem compartilhamos</h3><p>Ao validar sua carteirinha, o parceiro vê apenas seu primeiro nome, seu número de membro e se o cadastro está ativo. Não vendemos nem cedemos sua lista a terceiros. Os dados ficam hospedados em provedor de nuvem com acesso restrito.</p>
      <h3>Seus direitos (LGPD)</h3><p>Você pode acessar, corrigir e excluir seus dados, ou retirar o consentimento de comunicação, falando com o clube pelo WhatsApp indicado no rodapé. A exclusão encerra a carteirinha.</p>
      <h3>Guarda</h3><p>Mantemos os dados enquanto o cadastro existir. Registros de uso podem ser mantidos de forma anonimizada para estatística.</p>
      <p class="muted small">Controlador: ${esc(CFG.CLUB_NAME)} · Última atualização: outubro de 2026.</p></div>${footer()}`);
  }

  // ------------------------------------------------------------------ início
  (async function start() {
    renderNav();
    await loadCatalog();
    if (!/^#?(access_token|type=|error)/.test(location.hash)) route();
  })();
})();
