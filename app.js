/* Clube de Parceiros — site público (membro + parceiro) sobre a migração 0001_clube.sql.
 * Não existe tela de administrador aqui: a administração fica no Sistema Grupo Extreme.
 * Regra de ouro desta tela: nada vindo do banco entra no HTML sem esc(); link só passa por safeHttps()/waLink()/igLink().
 */
(function () {
  'use strict';

  const CFG = window.CLUBE_CONFIG || {};
  const SITE_URL = location.origin + location.pathname;
  const QR = window.ClubeQR;

  // ------------------------------------------------------------------ armazenamento local (pode falhar em aba anônima)
  const MEM = {};
  const LS = {
    get(k) { try { const v = localStorage.getItem(k); return v == null ? (MEM[k] ?? null) : v; } catch (e) { return MEM[k] ?? null; } },
    set(k, v) { MEM[k] = v; try { localStorage.setItem(k, v); } catch (e) { /* segue só na memória */ } },
    del(k) { delete MEM[k]; try { localStorage.removeItem(k); } catch (e) { /* nada */ } },
    json(k) { try { return JSON.parse(LS.get(k) || 'null'); } catch (e) { return null; } }
  };
  const K = { anon: 'clube.anon', card: 'clube.card', secret: 'clube.qr', invite: 'clube.invite', back: 'clube.return' };

  let sb = null;
  try {
    if (window.supabase && CFG.SUPABASE_URL) {
      sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' }
      });
    }
  } catch (e) { sb = null; }

  const S = {
    session: null, user: null, profile: null, myPartners: [],
    settings: null, cities: [], partners: [], offers: [],
    catalogLoaded: false, catalogError: null, started: false,
    panelPid: null, scanner: null, timers: [], viewed: new Set()
  };

  const $view = document.getElementById('view');
  const $nav = document.getElementById('nav');
  const $toast = document.getElementById('toast');

  // ------------------------------------------------------------------ utilidades
  const esc = s => String(s ?? '').replace(/[&<>"'`]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));
  const num = v => (v == null || v === '' ? null : Number(v));
  const brl = v => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pctTxt = v => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  const digits = s => String(s || '').replace(/\D/g, '');
  const normPhone = s => { let d = digits(s); if (d.length === 10 || d.length === 11) d = '55' + d; return d; };
  const isWa = d => /^55\d{10,11}$/.test(String(d || ''));
  const fmtPhone = d => {
    d = digits(d);
    const m = d.match(/^55(\d{2})(\d{4,5})(\d{4})$/) || d.match(/^(\d{2})(\d{4,5})(\d{4})$/);
    return m ? `(${m[1]}) ${m[2]}-${m[3]}` : d;
  };
  const fmtDate = s => s ? new Date(s).toLocaleDateString('pt-BR') : '—';
  const fmtDateTime = s => s ? new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
  const fmtDay = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}` : ''; };
  const firstName = s => String(s || '').trim().split(/\s+/)[0] || '';
  const daysLeft = s => Math.ceil((new Date(s) - Date.now()) / 86400000);
  const cap = s => { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); };
  const minPct = () => Number((S.settings && S.settings.min_discount_pct) || 10);

  // link seguro: mesma regra do banco (is_safe_url): só https:// com domínio, sem espaço/aspas/<>
  const SAFE_URL = /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/[^\s<>"'`]*)?$/i;
  const safeHttps = u => (typeof u === 'string' && u.length <= 500 && SAFE_URL.test(u)) ? u : null;
  const waLink = (phone, text) => {
    const d = digits(phone);
    if (!/^\d{12,13}$/.test(d)) return null;
    return `https://wa.me/${d}${text ? '?text=' + encodeURIComponent(text) : ''}`;
  };
  const igLink = u => /^[A-Za-z0-9._]{1,30}$/.test(String(u || '')) ? `https://www.instagram.com/${u}` : null;
  const isColor = c => /^#[0-9a-f]{6}$/i.test(String(c || ''));

  // logos: assets/... do próprio site, ou <id do parceiro>/<arquivo> no Storage
  function logoSrc(path) {
    path = String(path || '');
    if (/^assets\/[a-zA-Z0-9_.-]+$/.test(path)) return path;
    if (/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+$/.test(path) && !path.includes('..')) {
      return `${CFG.SUPABASE_URL}/storage/v1/object/public/${CFG.LOGO_BUCKET || 'logos'}/${path}`;
    }
    return null;
  }
  // ajustes de apresentação das logos que já existiam na vitrine aprovada
  const LOGO_HINTS = {
    'assets/extreme-truck.png': { fit: 'contain', bg: '#0a0a0a', pad: true },
    'assets/titan.jpg': { fit: 'contain', bg: '#dfaa3a' },
    'assets/odonto.png': { bg: '#26382c' }
  };
  function logoBox(p, cls) {
    const src = logoSrc(p.logo_path);
    const h = LOGO_HINTS[p.logo_path] || {};
    const style = [];
    if (isColor(p.brand_color)) style.push(`--brand:${p.brand_color}`);
    if (h.bg) style.push(`background:${h.bg}`);
    const mods = (h.fit === 'contain' ? ` ${cls}--contain` : '') + (h.pad ? ` ${cls}--pad` : '');
    const inner = src ? `<img src="${esc(src)}" alt="Logo ${esc(p.name)}" loading="lazy">`
      : `<span class="logo-initials">${esc(String(p.name || '?').slice(0, 2).toUpperCase())}</span>`;
    return `<span class="${cls}${mods}" style="${style.join(';')}">${inner}</span>`;
  }

  // tinge a página com a cor da marca do parceiro
  function tint(color) {
    if (!isColor(color)) return '';
    const r = parseInt(color.slice(1, 3), 16), g = parseInt(color.slice(3, 5), 16), b = parseInt(color.slice(5, 7), 16);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const ink = lum > 0.55 ? '#141414' : '#fff6f0';
    return `--accent:${color};--accent-2:color-mix(in srgb, ${color} 70%, #fff);--accent-ink:${ink}`;
  }

  let toastTimer = null;
  function toast(msg, kind) {
    $toast.textContent = msg;
    $toast.className = 'toast' + (kind ? ' toast--' + kind : '');
    $toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $toast.hidden = true; }, 4200);
  }
  const go = hash => { if (location.hash === '#' + hash) route(); else location.hash = hash; };
  function render(html) {
    stopScanner();
    S.timers.forEach(t => clearInterval(t)); S.timers = [];
    $view.innerHTML = html;
    window.scrollTo(0, 0);
  }
  function showErr(el, msg) { el.textContent = msg; el.hidden = false; el.scrollIntoView({ block: 'nearest' }); }
  const busy = (btn, on, label) => { if (!btn) return; btn.disabled = on; if (on) { btn.dataset.label = btn.textContent; btn.innerHTML = `<span class="spinner"></span> ${esc(label || 'Aguarde…')}`; } else btn.textContent = btn.dataset.label || btn.textContent; };

  // mensagens amigáveis para erros do Auth, dos triggers e das checagens do banco
  function friendly(err) {
    const m = (err && (err.message || err.error_description)) || String(err || '');
    const map = [
      [/maiores de 18/i, 'O cadastro é só para maiores de 18 anos.'],
      [/aceitar os termos/i, 'Para entrar, aceite os termos de uso e a política de privacidade.'],
      [/WhatsApp inválido/i, 'WhatsApp inválido. Informe DDD + número.'],
      [/WhatsApp já tem cadastro|profiles_phone_uq/i, 'Este WhatsApp já tem cadastro. Entre com seu e-mail ou recupere a senha.'],
      [/Cadastro não permitido/i, 'Cadastro não permitido. Fale com o clube.'],
      [/Database error saving new user|unexpected_failure/i, 'Não foi possível concluir o cadastro. Se este WhatsApp já tem cadastro, entre ou recupere a senha. Se continuar, fale com o clube.'],
      [/already registered|already exists|profiles_email_uq/i, 'Este e-mail já tem cadastro. Entre ou recupere a senha.'],
      [/Password should be at least|weak.?password/i, 'A senha precisa ter pelo menos 6 caracteres.'],
      [/Invalid login credentials/i, 'E-mail ou senha incorretos.'],
      [/Email not confirmed/i, 'Confirme seu e-mail antes de entrar (veja a caixa de entrada e o spam).'],
      [/rate limit|too many|over_email_send_rate/i, 'Muitas tentativas. Aguarde alguns minutos e tente de novo.'],
      // sem e-mail próprio configurado no Supabase, o envio só vai para a equipe do projeto (auditoria 03/11, C1)
      [/email_address_not_authorized|not authorized/i, 'O cadastro está temporariamente indisponível. Fale com o clube pelo WhatsApp.'],
      [/invalid.*email|Unable to validate email/i, 'E-mail inválido.'],
      [/same_password|should be different/i, 'A nova senha precisa ser diferente da atual.'],
      [/is_safe_url|_url_check|website_check|booking_url_check|maps_url_check/i, 'Link inválido: use um endereço completo que comece com https://'],
      [/whatsapp_check/i, 'WhatsApp inválido: DDD + número.'],
      [/instagram_check/i, 'Instagram inválido: só o nome de usuário.'],
      [/phone_check/i, 'Telefone inválido: DDD + número.'],
      [/tagline_check|description_check|address_check|name_check|cta_label_check/i, 'Algum texto passou do tamanho permitido.'],
      [/offers_check|ends_at/i, 'A data de fim precisa ser depois do início da oferta.'],
      [/discount_pct_check/i, 'Desconto acima do permitido (máximo 90%).'],
      [/Failed to fetch|NetworkError|network/i, 'Sem conexão. Verifique a internet e tente de novo.'],
      [/permission denied|row-level security|42501/i, 'Sem permissão para esta ação.'],
      [/JWT|session/i, 'Sua sessão expirou. Entre de novo.']
    ];
    for (const [re, txt] of map) if (re.test(m) || re.test(err && err.code || '')) return txt;
    // mensagens das funções do clube (P0001/23514) já vêm em português, prontas para o usuário
    if (err && (err.code === 'P0001' || err.code === '23514' || err.code === '42501')) return m;
    return m && m.length < 140 ? m : 'Algo deu errado. Tente de novo.';
  }

  const ICON = {
    wa: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 1.8a8.2 8.2 0 0 1 0 16.4 8 8 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 0 1 12 3.8zm-3.3 4.3c-.2 0-.5 0-.7.3-.3.3-1 1-1 2.4s1 2.8 1.2 3c.1.2 2 3.1 4.9 4.3 2.4 1 2.9.8 3.4.7.5 0 1.7-.7 1.9-1.3.3-.7.3-1.2.2-1.3l-.6-.3-2-1c-.3-.1-.5-.2-.7.2l-.9 1.1c-.2.2-.3.2-.6.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.4 0-.5l-.9-2.2c-.2-.5-.4-.5-.6-.5z"/></svg>',
    ig: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
    web: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/></svg>',
    app: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="3"/><path d="M10.5 18.5h3"/></svg>'
  };

  // ------------------------------------------------------------------ medição (1 por pessoa/dia/tipo/alvo, deduplicada no banco)
  function anonId() {
    let id = LS.get(K.anon);
    if (!id || !/^[a-f0-9-]{36}$/i.test(id)) {
      id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
        : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
      LS.set(K.anon, id);
    }
    return id;
  }
  function track(partnerId, kind, offerId) {
    if (!sb || !partnerId || !/^[0-9a-f-]{36}$/i.test(partnerId)) return;
    sb.rpc('track_event', { p_partner: partnerId, p_kind: kind, p_offer: offerId || null, p_anon: S.user ? null : anonId() })
      .then(() => {}, () => {});
  }

  // ------------------------------------------------------------------ dados
  async function loadCatalog() {
    if (!sb) { S.catalogLoaded = true; S.catalogError = { message: 'offline' }; return; }
    try {
      const [p, o, st] = await Promise.all([
        sb.from('v_public_partners').select('*').order('sort_order').order('name'),
        sb.from('v_public_offers').select('*').order('sort_order').order('name'),
        sb.from('club_settings').select('*').maybeSingle()
      ]);
      const err = p.error || o.error || st.error;
      if (err) S.catalogError = err;
      else { S.partners = p.data || []; S.offers = o.data || []; S.settings = st.data || null; S.catalogError = null; }
    } catch (e) { S.catalogError = e; }
    S.catalogLoaded = true;
  }
  async function loadCities() {
    // a tabela de cidades só abre para quem está logado (ver relatório); visitante usa a cidade dos parceiros
    if (!sb || !S.user) return;
    const { data } = await sb.from('cities').select('id, slug, name, state').order('name');
    if (data && data.length) S.cities = data;
  }
  function cityList() {
    if (S.cities.length) return S.cities.map(c => ({ id: c.id, label: `${c.name} · ${c.state}`, slug: c.slug }));
    const ids = [...new Set(S.partners.map(p => p.city_id).filter(Boolean))];
    return ids.map((id, i) => ({ id, label: i === 0 ? (CFG.CITY_LABEL || 'Sinop · MT') : `Cidade ${i + 1}` }));
  }
  const cityName = id => { const c = cityList().find(x => x.id === id); return c ? c.label : ''; };
  const partnerBySlug = slug => S.partners.find(p => p.slug === slug);
  const partnerById = id => S.partners.find(p => p.id === id);
  const offersOf = pid => S.offers.filter(o => o.partner_id === pid);

  async function loadMe() {
    S.profile = null; S.myPartners = [];
    if (!sb || !S.user) return;
    const [pr, mp] = await Promise.all([
      sb.from('profiles').select('id, member_no, full_name, email, phone, city_id, status, marketing_opt_in, created_at').eq('id', S.user.id).maybeSingle(),
      sb.rpc('my_partners')
    ]);
    S.profile = pr.data || null;
    S.myPartners = (mp.data || []);
    if (S.profile) LS.set(K.card, JSON.stringify({ uid: S.profile.id, member_no: S.profile.member_no, first_name: firstName(S.profile.full_name), status: S.profile.status }));
    await loadCities();
  }
  async function reloadMyPartners() {
    if (!sb || !S.user) return;
    const { data } = await sb.rpc('my_partners');
    S.myPartners = data || [];
    renderNav();
  }
  function clearLocalMember() { LS.del(K.secret); LS.del(K.card); }
  const memberNo = () => (S.profile && S.profile.member_no) || null;
  // conta criada por convite de parceiro (sem WhatsApp de membro)
  const partnerOnly = () => !!(S.myPartners.length && S.profile && !S.profile.phone);

  // ------------------------------------------------------------------ navegação
  function renderNav() {
    if (!S.user) {
      $nav.innerHTML = `<a class="btn btn--sm" href="#entrar">Entrar</a>`;
      return;
    }
    let h = `<a class="btn btn--sm${S.myPartners.length ? '' : ' btn--primary'}" href="#carteirinha">Carteirinha</a>`;
    if (S.myPartners.length) h += `<a class="btn btn--sm btn--primary" href="#parceiro">Parceiro</a>`;
    $nav.innerHTML = h;
  }

  function route() {
    let raw = location.hash.replace(/^#\/?/, '');
    try { raw = decodeURIComponent(raw); } catch (e) { /* mantém cru */ }
    if (/(^|&)(access_token|refresh_token)=/.test(raw)) return; // o Supabase trata e dispara o evento de login
    if (/(^|&)error(_code|_description)?=/.test(raw)) {
      history.replaceState(null, '', SITE_URL + '#entrar');
      toast(/expired|otp/i.test(raw) ? 'O link expirou ou já foi usado. Peça outro.' : 'Não foi possível abrir o link. Tente de novo.', 'bad');
    }
    const [seg, a, b] = location.hash.replace(/^#\/?/, '').split('/');
    if (!sb && !['carteirinha', 'termos', 'privacidade', 'termo-parceiro'].includes(seg)) return viewOffline();
    switch (seg) {
      case '': case 'home': return viewHome();
      case 'p': return viewPartner(a);
      case 'cadastro': return viewSignup();
      case 'entrar': return viewLogin('member');
      case 'recuperar': return viewForgot();
      case 'nova-senha': return viewNewPassword();
      case 'carteirinha': return viewCard();
      case 'v': return viewVerify(a, b);
      case 'parceiro': return viewPanel(a, b);
      case 'convite': return viewInvite(a);
      case 'termos': return viewTerms();
      case 'privacidade': return viewPrivacy();
      case 'termo-parceiro': return viewPartnerTermsPage();
      case 'sair': return signOut();
      default: return viewHome();
    }
  }

  async function onAuth(event, session) {
    const prev = S.user && S.user.id;
    S.session = session; S.user = (session && session.user) || null;
    const changed = (S.user && S.user.id) !== prev;
    if (changed) {
      if (S.user) await loadMe(); else { S.profile = null; S.myPartners = []; }
      const card = LS.json(K.card);
      if (S.user && card && card.uid !== S.user.id) clearLocalMember();
    }
    renderNav();
    if (event === 'INITIAL_SESSION') { S.authReady = true; return start(); }
    if (event === 'PASSWORD_RECOVERY') { history.replaceState(null, '', SITE_URL + '#nova-senha'); return route(); }
    if (event === 'SIGNED_OUT') { clearLocalMember(); return go('home'); }
    if (event === 'SIGNED_IN' && changed) {
      const inv = LS.get(K.invite), back = LS.get(K.back);
      if (inv && /^[a-f0-9]{16,128}$/i.test(inv) && !location.hash.startsWith('#convite/')) { LS.del(K.invite); history.replaceState(null, '', SITE_URL + '#convite/' + inv); return route(); }
      if (back && /^v\/\d+\/[0-9a-f]{8}$/i.test(back)) { LS.del(K.back); history.replaceState(null, '', SITE_URL + '#' + back); return route(); }
      if (/access_token=/.test(location.hash)) history.replaceState(null, '', SITE_URL + (S.myPartners.length ? '#parceiro' : '#carteirinha'));
      return route();
    }
  }
  function start() {
    if (S.started || !S.catalogLoaded || !S.authReady) return;
    S.started = true;
    window.addEventListener('hashchange', route);
    route();
  }

  async function signOut() {
    clearLocalMember();
    if (sb) await sb.auth.signOut();
    toast('Você saiu.');
    go('home');
  }

  // ------------------------------------------------------------------ pedaços de tela
  function footer() {
    const wa = waLink(CFG.CONTACT_WHATSAPP, `Olá! Tenho uma dúvida sobre o ${CFG.CLUB_NAME}.`);
    return `<p class="foot">${esc(CFG.CLUB_NAME)} · <a href="#termos">Termos de uso</a> · <a href="#privacidade">Privacidade</a>${wa ? ` · <a href="${esc(wa)}" target="_blank" rel="noopener">Fale com o clube</a>` : ''}</p>`;
  }
  const back = (href, label) => `<a class="back" href="#${esc(href)}">‹ ${esc(label || 'Clube')}</a>`;
  function catalogState() {
    if (!S.catalogLoaded) return `<div class="skeleton" style="margin-top:16px;height:92px;border-radius:14px"></div>`;
    if (S.catalogError) return `<div class="notice notice--bad" style="margin-top:16px">Não foi possível carregar os parceiros agora. Verifique a internet e <a href="#home" data-act="reload">tente de novo</a>.</div>`;
    return '';
  }
  function field(f, v) {
    const val = v == null ? '' : v;
    const id = 'f-' + f.name;
    const base = `name="${esc(f.name)}" id="${esc(id)}"${f.required ? ' required' : ''}${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''}${f.disabled ? ' disabled' : ''}`;
    let input;
    if (f.type === 'select') input = `<select ${base}>${(f.options || []).map(o => `<option value="${esc(o.value)}"${String(o.value) === String(val) ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
    else if (f.type === 'textarea') input = `<textarea ${base}${f.max ? ` maxlength="${f.max}"` : ''}>${esc(val)}</textarea>`;
    else if (f.type === 'checkbox') return `<label class="check"><input type="checkbox" name="${esc(f.name)}" id="${esc(id)}"${val ? ' checked' : ''}><span>${f.html}</span></label>`;
    else input = `<input type="${f.type || 'text'}" ${base} value="${esc(val)}"${f.step ? ` step="${f.step}"` : ''}${f.min != null ? ` min="${esc(f.min)}"` : ''}${f.max ? ` ${f.type === 'number' || f.type === 'date' ? 'max' : 'maxlength'}="${esc(f.max)}"` : ''}${f.autocomplete ? ` autocomplete="${f.autocomplete}"` : ''}${f.inputmode ? ` inputmode="${f.inputmode}"` : ''}>`;
    return `<label class="field"><span>${esc(f.label)}${f.required ? ' *' : ''}</span>${input}${f.hint ? `<small class="field__hint">${esc(f.hint)}</small>` : ''}</label>`;
  }
  function readForm(form, fields) {
    const out = {};
    fields.forEach(f => {
      const el = form.elements[f.name]; if (!el) return;
      if (f.type === 'checkbox') out[f.name] = !!el.checked;
      else if (f.type === 'number') out[f.name] = el.value === '' ? null : Number(el.value);
      else out[f.name] = el.value.trim() === '' ? null : el.value.trim();
    });
    return out;
  }
  function openModal({ title, intro, fields, values, submitLabel, onSubmit }) {
    const wrap = document.createElement('div');
    wrap.className = 'modal';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.innerHTML = `<div class="modal__card"><div class="topbar"><h2 class="h2">${esc(title)}</h2><button class="back" type="button" data-close>Fechar</button></div>
      ${intro ? `<p class="small muted" style="margin:8px 0 0">${esc(intro)}</p>` : ''}
      <form class="form" novalidate>${fields.map(f => field(f, values ? values[f.name] : f.default)).join('')}
      <div class="form__error" hidden></div>
      <div class="actions"><button class="btn btn--primary btn--block" type="submit">${esc(submitLabel || 'Salvar')}</button></div></form></div>`;
    document.body.appendChild(wrap);
    const close = () => wrap.remove();
    wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
    const form = wrap.querySelector('form');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const err = form.querySelector('.form__error'); err.hidden = true;
      const missing = fields.find(f => f.required && f.type !== 'checkbox' && !String(form.elements[f.name].value || '').trim());
      if (missing) return showErr(err, `Preencha: ${missing.label}`);
      const btn = form.querySelector('[type=submit]'); busy(btn, true, 'Salvando…');
      try { await onSubmit(readForm(form, fields)); close(); }
      catch (ex) { showErr(err, ex && ex.userMessage ? ex.userMessage : friendly(ex)); busy(btn, false); }
    });
    const first = form.querySelector('input,select,textarea'); if (first) first.focus();
    return wrap;
  }
  const fail = msg => { const e = new Error(msg); e.userMessage = msg; return e; };

  // ------------------------------------------------------------------ início
  function viewOffline() {
    const card = LS.json(K.card);
    render(`<div class="topbar"><span class="eyebrow">${esc(CFG.CLUB_NAME)}</span><span class="chip chip--warn">Sem conexão</span></div>
      <div class="notice" style="margin-top:16px">Sem internet agora. ${card ? 'Sua carteirinha continua funcionando.' : 'Conecte-se para ver os parceiros.'}</div>
      ${card ? `<div class="actions"><a class="btn btn--primary btn--block" href="#carteirinha">Abrir carteirinha</a></div>` : ''}${footer()}`);
  }

  function viewHome() {
    const me = S.profile;
    const featured = S.partners.filter(p => p.featured), rest = S.partners.filter(p => !p.featured);
    const grid = S.partners.length ? `<div class="partners">${featured.map(p => partnerTile(p, true)).join('')}${rest.map(p => partnerTile(p)).join('')}</div>`
      : (S.catalogLoaded && !S.catalogError ? `<div class="notice">Os parceiros aparecem aqui assim que entrarem no clube.</div>` : '');
    const pct = minPct();
    const doors = me ? `
      <a class="pcard-link" href="#carteirinha" aria-label="Abrir carteirinha">${premiumCard({ member_no: me.member_no, first_name: firstName(me.full_name), since: me.created_at }, false)}</a>
      <div class="actions"><a class="btn btn--primary" href="#carteirinha">Abrir carteirinha com QR</a>${S.myPartners.length ? `<a class="btn" href="#parceiro">Área do parceiro</a>` : ''}</div>` : `
      ${premiumCard({}, true)}
      <div class="member" style="margin-top:16px">
        <div class="eyebrow">Grátis · ${esc(CFG.CITY_LABEL || 'Sinop · MT')}</div>
        <h1 class="member__name" style="margin-top:4px">Desconto em quem você já usa.</h1>
        <p class="lead" style="margin:0">Barbearia, academia, dentista, peças, rádios e ferramentas. Entre no clube, mostre a carteirinha e pague menos.</p>
        <div class="doors">
          <div class="door">
            <div class="door__t">Sou cliente</div>
            <a class="btn btn--primary btn--block" href="#cadastro">Cadastre-se</a>
            <a class="btn btn--block" href="#entrar">Já sou membro</a>
          </div>
          <div class="door door--partner">
            <div class="door__t">Sou parceiro</div>
            <a class="btn btn--block" href="#parceiro">Entrar</a>
            <div class="door__s">Empresas entram por convite do clube.</div>
          </div>
        </div>
      </div>`;
    render(`
      <div class="topbar"><span class="eyebrow">Clube de benefícios</span><span class="chip chip--accent">${pctTxt(pct)}% ou mais</span></div>
      ${doors}
      <div class="section"><div class="section__head"><h2 class="h2">Parceiros</h2><span class="section__note">Toque para ver os descontos</span></div>${catalogState()}${grid}</div>
      <div class="section"><div class="section__head"><h2 class="h2">Como funciona</h2></div>
        <div class="steps">
          <div class="step"><span class="step__n">1</span><span class="step__t"><b>Cadastre-se</b> uma vez, de graça. Você recebe uma carteirinha digital com QR.</span></div>
          <div class="step"><span class="step__n">2</span><span class="step__t"><b>Escolha o parceiro</b> e veja o preço já com o desconto de membro.</span></div>
          <div class="step"><span class="step__n">3</span><span class="step__t"><b>Mostre a carteirinha</b> no balcão ou diga seu número no WhatsApp. O parceiro valida em segundos.</span></div>
        </div></div>
      ${footer()}`);
    startTilt();
  }

  function partnerTile(p, wide) {
    const list = offersOf(p.id);
    const coupon = list.find(o => o.kind === 'coupon');
    const badge = coupon && !p.is_health ? `<span class="tile__badge tile__badge--on">Cupom ${pctTxt(coupon.discount_pct)}%</span>`
      : list.length ? `<span class="tile__badge tile__badge--on">${list.length} ${list.length === 1 ? 'oferta' : 'ofertas'}</span>` : `<span class="tile__badge">Em breve</span>`;
    const kind = p.is_health ? cap(p.category) : `${cap(p.category)} · ${pctTxt(p.discount_pct)}% membro`;
    return `<a class="tile${wide ? ' tile--wide' : ''}" href="#p/${esc(p.slug)}" style="${isColor(p.brand_color) ? `--tile-accent:${p.brand_color}` : ''}">
      ${badge}
      ${logoBox(p, 'tile__logo')}
      <span><span class="tile__name">${esc(p.name)}</span><span class="tile__kind">${esc(wide && p.tagline ? p.tagline : kind)}</span></span>
    </a>`;
  }

  // ------------------------------------------------------------------ página do parceiro
  const verbOf = o => ({ plan: 'assinar', product: 'comprar', coupon: 'usar o cupom', service: 'agendar' }[o.kind] || 'saber mais sobre');
  function memberLine() { const n = memberNo(); return n ? ` Sou membro nº ${n}.` : ''; }
  function offerHref(o, p) {
    const ext = safeHttps(o.external_url);
    if (ext) return ext;
    const msg = p.is_health
      ? `Olá! Vim pelo ${CFG.CLUB_NAME} e quero agendar: ${o.name}.${memberLine()}`
      : o.kind === 'coupon'
        ? `Olá! Vim pelo ${CFG.CLUB_NAME} e quero usar o cupom de ${pctTxt(o.discount_pct)}%: ${o.name}.${memberLine()}`
        : `Olá! Vim pelo ${CFG.CLUB_NAME} e quero ${verbOf(o)} ${o.name} com ${pctTxt(o.discount_pct)}% de desconto de membro.${memberLine()}`;
    return waLink(p.whatsapp, msg) || safeHttps(p.booking_url) || safeHttps(p.website);
  }
  function offerCard(o, p) {
    const pc = num(o.discount_pct);
    const href = offerHref(o, p);
    const ext = safeHttps(o.external_url);
    const meta = [o.description];
    if (o.ends_at) meta.push(`até ${fmtDate(o.ends_at)}`);
    if (o.remaining != null) meta.push(`restam ${o.remaining}`);
    let price = '';
    if (p.is_health) price = ''; // clínica: sem preço e sem percentual (CRO)
    else if (o.price != null && pc != null) price = `<div class="offer__old">${brl(o.price)}</div><div class="offer__new">${brl(Math.round(o.price * (1 - pc / 100) * 100) / 100)}</div><div class="offer__pill">−${pctTxt(pc)}% membro</div>`;
    else price = `<div class="offer__new offer__new--text">${ext && !/wa\.me/.test(ext) ? 'Valor no app' : 'Valor no WhatsApp'}</div>${pc != null ? `<div class="offer__pill">−${pctTxt(pc)}% membro</div>` : ''}`;
    const cta = o.cta_label || (ext ? 'Abrir' : 'Falar no WhatsApp');
    return `<article class="offer${o.kind === 'plan' ? ' offer--plan' : ''}">
      <div class="offer__main"><div class="offer__name">${esc(o.name)}</div><div class="offer__meta">${esc(meta.filter(Boolean).join(' · '))}</div></div>
      <div class="offer__price">${price}</div>
      ${href ? `<div class="offer__cta"><a class="btn btn--primary btn--sm" href="${esc(href)}" target="_blank" rel="noopener" data-track="offer" data-partner="${esc(p.id)}" data-offer="${esc(o.id)}">${esc(cta)}</a></div>` : ''}
    </article>`;
  }
  function couponCard(o, p) {
    const href = offerHref(o, p);
    const big = p.is_health || o.discount_pct == null ? 'CUPOM' : `${pctTxt(o.discount_pct)}% OFF`;
    const sub = [o.description, o.ends_at ? `válido até ${fmtDate(o.ends_at)}` : '', o.remaining != null ? `restam ${o.remaining}` : ''].filter(Boolean).join(' · ');
    const inner = `<div><div class="coupon__big">${esc(big)}</div><div class="coupon__t">${esc(o.name)}</div>${sub ? `<div class="coupon__s">${esc(sub)}</div>` : ''}</div>
      <span class="coupon__cta">${href && /wa\.me/.test(href) ? ICON.wa : ''} ${esc(o.cta_label || 'Usar cupom')}</span>`;
    return href ? `<a class="coupon" href="${esc(href)}" target="_blank" rel="noopener" data-track="coupon" data-partner="${esc(p.id)}" data-offer="${esc(o.id)}">${inner}</a>`
      : `<div class="coupon">${inner}</div>`;
  }

  function viewPartner(slug) {
    const p = partnerBySlug(slug);
    if (!p) return render(`<div class="topbar">${back('home')}</div>${catalogState() || `<div class="notice" style="margin-top:16px">Parceiro não encontrado ou fora do ar.</div>`}${footer()}`);
    if (!S.viewed.has(p.id)) { S.viewed.add(p.id); track(p.id, 'view'); }
    const offers = offersOf(p.id);
    const coupons = offers.filter(o => o.kind === 'coupon');
    const items = offers.filter(o => o.kind === 'service' || o.kind === 'product');
    const plans = offers.filter(o => o.kind === 'plan');
    const acts = [];
    const wa = waLink(p.whatsapp, `Olá! Vim pelo ${CFG.CLUB_NAME}.${memberLine()}`);
    const app = safeHttps(p.booking_url), site = safeHttps(p.website), ig = igLink(p.instagram), maps = safeHttps(p.maps_url);
    const appOnly = app && app !== site ? app : null; // mesmo link nos dois campos = é site
    const primary = appOnly ? 'app' : site ? 'site' : wa ? 'whatsapp' : 'route';
    const a = (kind, href, label, icon) => `<a class="btn${primary === kind ? ' btn--primary' : ''}" href="${esc(href)}" target="_blank" rel="noopener" data-track="${kind}" data-partner="${esc(p.id)}">${icon || ''} ${esc(label)}</a>`;
    if (wa) acts.push(a('whatsapp', wa, 'WhatsApp', ICON.wa));
    if (ig) acts.push(a('instagram', ig, 'Instagram', ICON.ig));
    if (appOnly) acts.push(a('app', appOnly, 'Abrir app', ICON.app));
    if (site) acts.push(a('site', site, 'Abrir site', ICON.web));
    if (maps) acts.push(a('route', maps, 'Ver rota', ICON.pin));
    const info = [];
    if (p.phone) info.push(`<div class="info__row"><div><div class="info__label">Telefone</div><div class="info__value info__value--num" id="copy-phone">${esc(fmtPhone(p.phone))}</div></div><button class="btn btn--sm" type="button" data-act="copy" data-target="copy-phone">Copiar</button></div>`);
    if (p.address) info.push(`<div class="info__row"><div><div class="info__label">Endereço</div><div class="info__value" id="copy-addr">${esc(p.address)}</div></div><button class="btn btn--sm" type="button" data-act="copy" data-target="copy-addr">Copiar</button></div>`);
    const health = p.is_health ? `<div class="notice" style="margin-top:14px"><div class="info__label">Registro profissional</div><div style="margin-top:4px;color:var(--fg)">${p.health_registry ? esc(p.health_registry) : 'Registro no CRO em atualização.'}</div><div class="small" style="margin-top:6px">Condições para membros informadas pela clínica no atendimento.</div></div>` : '';
    const mine = S.myPartners.find(m => m.partner_id === p.id && m.role === 'owner');
    const gate = S.profile
      ? `<div class="notice notice--good" style="margin-top:14px">Você é membro nº <b class="mono">${esc(S.profile.member_no)}</b>. Mostre sua <a href="#carteirinha">carteirinha</a> no balcão ou diga o número no WhatsApp.</div>`
      : `<div class="notice" style="margin-top:14px">Para usar o desconto, <a href="#cadastro">entre no clube</a> (grátis) e mostre sua carteirinha.</div>`;
    render(`<div class="partner-page" style="${tint(p.brand_color)}">
      <div class="topbar">${back('home')}<span class="chip chip--accent">${p.is_health ? 'Membro do clube' : `${pctTxt(p.discount_pct)}% membro`}</span></div>
      <div class="hero">${logoBox(p, 'hero__logo')}
        <div><h1 class="hero__name${Math.max(...String(p.name).split(/\s+/).map(w => w.length)) > 9 ? ' hero__name--long' : ''}">${esc(p.name)}</h1><div class="hero__kind">${esc(cap(p.category))}${p.city_id && cityName(p.city_id) ? ' · ' + esc(cityName(p.city_id)) : ''}</div></div></div>
      ${p.tagline ? `<p class="hero__tag">${esc(p.tagline)}</p>` : ''}
      ${mine ? `<div class="notice notice--good" style="margin-top:12px">Esta é a sua página. <a href="#parceiro/pagina/${esc(p.id)}">Editar página</a> · <a href="#parceiro/ofertas/${esc(p.id)}">Ofertas</a></div>` : ''}
      ${acts.length ? `<div class="actions">${acts.join('')}</div>` : ''}
      ${info.length ? `<div class="info">${info.join('')}</div>` : ''}
      ${health}
      ${gate}
      ${coupons.length ? `<div class="section"><div class="section__head"><h2 class="h2">Cupom do clube</h2><span class="section__note">${p.is_health ? '' : 'vale para membros'}</span></div><div class="offers">${coupons.map(o => couponCard(o, p)).join('')}</div></div>` : ''}
      ${items.length ? `<div class="section"><div class="section__head"><h2 class="h2">${p.is_health ? 'Procedimentos' : 'Serviços e produtos'}</h2><span class="section__note">${p.is_health ? 'agendamento pelo WhatsApp' : 'preço de membro'}</span></div><div class="offers">${items.map(o => offerCard(o, p)).join('')}</div></div>` : ''}
      ${plans.length ? `<div class="section"><div class="section__head"><h2 class="h2">Assinaturas</h2><span class="section__note">${p.is_health ? '' : 'desconto de membro'}</span></div><div class="offers">${plans.map(o => offerCard(o, p)).join('')}</div></div>` : ''}
      ${!offers.length ? `<div class="section"><div class="notice">As ofertas deste parceiro entram em breve.${p.is_health ? '' : ' O desconto de membro já vale no balcão.'}</div></div>` : ''}
      ${footer()}</div>`);
  }

  // ------------------------------------------------------------------ cadastro e login do membro
  function viewSignup() {
    if (S.user) return go('carteirinha');
    const cities = cityList();
    const def = cities.find(c => c.slug === CFG.CITY_DEFAULT_SLUG) || cities[0];
    const fields = [
      { name: 'full_name', label: 'Nome completo', required: true, autocomplete: 'name', max: 100 },
      { name: 'phone', label: 'WhatsApp', required: true, type: 'tel', inputmode: 'tel', placeholder: '(66) 99999-9999', autocomplete: 'tel' },
      { name: 'email', label: 'E-mail', required: true, type: 'email', autocomplete: 'email' },
      { name: 'password', label: 'Senha', required: true, type: 'password', autocomplete: 'new-password', hint: 'Mínimo de 6 caracteres.' },
      { name: 'city_id', label: 'Cidade', type: 'select', options: cities.map(c => ({ value: c.id, label: c.label })), default: def ? def.id : '' },
      { name: 'origin_partner_id', label: 'Onde conheceu o clube?', type: 'select', options: [{ value: '', label: 'Outro / prefiro não dizer' }].concat(S.partners.map(p => ({ value: p.id, label: p.name }))), default: '' },
      { name: 'adult', type: 'checkbox', html: 'Declaro ter 18 anos ou mais.' },
      { name: 'terms', type: 'checkbox', html: 'Li e aceito os <a href="#termos" target="_blank" rel="noopener">termos de uso</a> e a <a href="#privacidade" target="_blank" rel="noopener">política de privacidade</a>.' },
      { name: 'marketing_opt_in', type: 'checkbox', html: 'Quero receber novidades e promoções do clube pelo WhatsApp (opcional).' }
    ];
    render(`<div class="topbar">${back('home')}<span class="chip chip--accent">Grátis</span></div>
      <h1 class="h1" style="margin-top:12px">Entrar no clube</h1>
      <p class="lead">Leva um minuto. Você recebe sua carteirinha digital na hora.</p>
      ${S.catalogError ? catalogState() : ''}
      <form class="form" id="signup" novalidate>${fields.map(f => field(f, f.default)).join('')}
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
      if (!v.full_name || v.full_name.length < 3 || !/\s/.test(v.full_name)) return showErr(err, 'Informe nome e sobrenome.');
      if (!isWa(phone)) return showErr(err, 'Informe um WhatsApp válido com DDD.');
      if (!v.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) return showErr(err, 'Informe um e-mail válido.');
      if (!v.password || v.password.length < 6) return showErr(err, 'A senha precisa ter pelo menos 6 caracteres.');
      if (!v.adult) return showErr(err, 'O cadastro é só para maiores de 18 anos.');
      if (!v.terms) return showErr(err, 'Para entrar, aceite os termos de uso e a política de privacidade.');
      const btn = form.querySelector('[type=submit]'); busy(btn, true, 'Criando…');
      const { data, error } = await sb.auth.signUp({
        email: v.email, password: v.password,
        options: {
          emailRedirectTo: SITE_URL,
          data: { kind: 'member', full_name: v.full_name.slice(0, 100), phone, city_id: v.city_id || null, origin_partner_id: v.origin_partner_id || null, adult: true, terms_accepted: true, marketing_opt_in: !!v.marketing_opt_in }
        }
      });
      if (error) { busy(btn, false); return showErr(err, friendly(error)); }
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) { busy(btn, false); return showErr(err, 'Este e-mail já tem cadastro. Entre ou recupere a senha.'); }
      if (data.session) { toast('Bem-vindo ao clube!', 'good'); return; } // o evento de login leva à carteirinha
      render(`<div class="topbar">${back('home')}</div>
        <h1 class="h1" style="margin-top:12px">Falta confirmar seu e-mail</h1>
        <p class="lead">Enviamos um link para <b>${esc(v.email)}</b>. Abra o e-mail e toque no link para ativar a carteirinha. Se não chegar em alguns minutos, veja o spam.</p>
        <div class="actions"><a class="btn btn--primary" href="#entrar">Já confirmei, entrar</a></div>${footer()}`);
    });
  }

  function loginForm(id) {
    return `<form class="form" id="${id}" novalidate>
        <label class="field"><span>E-mail</span><input type="email" name="email" autocomplete="email" required></label>
        <label class="field"><span>Senha</span><input type="password" name="password" autocomplete="current-password" required></label>
        <div class="form__error" hidden></div>
        <button class="btn btn--primary btn--block" type="submit">Entrar</button>
      </form>`;
  }
  function bindLogin(id) {
    const form = document.getElementById(id);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const err = form.querySelector('.form__error'); err.hidden = true;
      const email = form.email.value.trim(), password = form.password.value;
      if (!email || !password) return showErr(err, 'Informe e-mail e senha.');
      const btn = form.querySelector('[type=submit]'); busy(btn, true, 'Entrando…');
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) { busy(btn, false); return showErr(err, friendly(error)); }
      // o evento SIGNED_IN redesenha a tela
    });
  }
  function viewLogin() {
    if (S.user) return go(partnerOnly() ? 'parceiro' : 'carteirinha');
    render(`<div class="topbar">${back('home')}<span class="chip">Membro</span></div>
      <h1 class="h1" style="margin-top:12px">Entrar</h1>
      <p class="lead">Com o e-mail e a senha do seu cadastro.</p>
      ${loginForm('login')}
      <p class="small muted center"><a href="#recuperar">Esqueci a senha</a> · Novo aqui? <a href="#cadastro">Cadastre-se</a></p>
      <p class="small muted center">É empresa parceira? <a href="#parceiro">Área do parceiro</a></p>
      ${footer()}`);
    bindLogin('login');
  }

  function viewForgot() {
    render(`<div class="topbar">${back('entrar', 'Entrar')}</div>
      <h1 class="h1" style="margin-top:12px">Recuperar senha</h1>
      <p class="lead">Enviamos um link para você criar uma senha nova.</p>
      <form class="form" id="forgot" novalidate>
        <label class="field"><span>E-mail do cadastro</span><input type="email" name="email" autocomplete="email" required></label>
        <div class="form__error" hidden></div><div class="form__ok" hidden></div>
        <button class="btn btn--primary btn--block" type="submit">Enviar link</button>
      </form>
      <p class="small muted">Parceiro sem acesso ao e-mail? Peça um novo link de acesso ao clube pelo WhatsApp.</p>${footer()}`);
    const form = document.getElementById('forgot');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const err = form.querySelector('.form__error'), ok = form.querySelector('.form__ok'); err.hidden = true;
      const email = form.email.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showErr(err, 'Informe um e-mail válido.');
      const btn = form.querySelector('[type=submit]'); busy(btn, true, 'Enviando…');
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: SITE_URL });
      busy(btn, false);
      if (error) return showErr(err, friendly(error));
      ok.textContent = 'Se este e-mail tiver cadastro, o link chega em instantes (veja também o spam).'; ok.hidden = false;
    });
  }

  function viewNewPassword() {
    if (!S.user) return render(`<div class="topbar">${back('entrar', 'Entrar')}</div><div class="notice" style="margin-top:16px">O link de recuperação expirou ou já foi usado. <a href="#recuperar">Peça outro</a>.</div>${footer()}`);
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
      const btn = form.querySelector('[type=submit]'); busy(btn, true, 'Salvando…');
      const { error } = await sb.auth.updateUser({ password: form.p1.value });
      busy(btn, false);
      if (error) return showErr(err, friendly(error));
      toast('Senha atualizada.', 'good'); go(S.myPartners.length ? 'parceiro' : 'carteirinha');
    });
  }

  // ------------------------------------------------------------------ carteirinha com QR rotativo
  async function getSecret() {
    const uid = S.user ? S.user.id : (LS.json(K.card) || {}).uid;
    const cached = LS.json(K.secret);
    if (cached && cached.uid === uid && /^[0-9a-f]{16,128}$/i.test(cached.secret || '')) return cached.secret;
    if (!sb || !S.user) return null;
    const { data, error } = await sb.rpc('my_qr_secret');
    if (error || !data) return null;
    LS.set(K.secret, JSON.stringify({ uid: S.user.id, secret: String(data) }));
    return String(data);
  }


  // ------------------------------------------------------------------ cartão premium (metal preto, emblema dourado, brilho que acompanha o celular)
  function premiumCard(card, preview) {
    const founder = !preview && Number(card.member_no) < 1500;
    const name = preview ? 'SEU NOME AQUI' : (card.first_name || 'Membro');
    const no = preview ? '•••• ••••' : String(card.member_no).padStart(4, '0').replace(/(\d{4})$/, '$1');
    const since = card.since ? new Date(card.since).toLocaleDateString('pt-BR', { month: '2-digit', year: '2-digit' }) : new Date().toLocaleDateString('pt-BR', { month: '2-digit', year: '2-digit' });
    return `<div class="pcard-wrap${preview ? ' pcard-wrap--preview' : ''}"><div class="pcard" data-tilt>
      <div class="pcard__sheen"></div><div class="pcard__grain"></div>
      <div class="pcard__top"><span class="pcard__club">${esc(CFG.CLUB_NAME).toUpperCase()}</span><span class="pcard__tier">${founder ? 'MEMBRO FUNDADOR' : 'MEMBRO'}</span></div>
      <div class="pcard__emblem">${window.ClubEmblem ? window.ClubEmblem({ size: 108 }) : ''}</div>
      <div class="pcard__chip" aria-hidden="true"></div>
      <div class="pcard__no mono">${esc(preview ? no : 'Nº ' + card.member_no)}</div>
      <div class="pcard__bottom"><div><div class="pcard__label">Membro</div><div class="pcard__name">${esc(name)}</div></div>
        <div class="pcard__since"><div class="pcard__label">Desde</div><div class="mono">${esc(since)}</div></div></div>
    </div></div>`;
  }
  function startTilt() {
    const cards = document.querySelectorAll('[data-tilt]'); if (!cards.length) return;
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const set = (x, y) => cards.forEach(c => { c.style.setProperty('--rx', (y * -10).toFixed(2) + 'deg'); c.style.setProperty('--ry', (x * 14).toFixed(2) + 'deg'); c.style.setProperty('--mx', (50 + x * 50).toFixed(1) + '%'); c.style.setProperty('--my', (50 + y * 50).toFixed(1) + '%'); });
    cards.forEach(c => {
      c.addEventListener('pointermove', e => { const r = c.getBoundingClientRect(); set((e.clientX - r.left) / r.width * 2 - 1, (e.clientY - r.top) / r.height * 2 - 1); });
      c.addEventListener('pointerleave', () => set(0, 0));
    });
    if (window._tiltOrient) window.removeEventListener('deviceorientation', window._tiltOrient);
    window._tiltOrient = e => { if (e.gamma == null) return; set(Math.max(-1, Math.min(1, e.gamma / 30)), Math.max(-1, Math.min(1, (e.beta - 45) / 30))); };
    window.addEventListener('deviceorientation', window._tiltOrient);
    let t0 = performance.now();
    const idle = now => { if (!document.querySelector('[data-tilt]')) return; const k = (now - t0) / 1000; if (!c0.moved) set(Math.sin(k * .6) * .35, Math.cos(k * .45) * .25); requestAnimationFrame(idle); };
    const c0 = { moved: false };
    cards.forEach(c => c.addEventListener('pointermove', () => { c0.moved = true; }, { once: true }));
    window.addEventListener('deviceorientation', () => { c0.moved = true; }, { once: true });
    requestAnimationFrame(idle);
  }

  (function () { const b = document.getElementById('brand-emblem'); if (b && window.ClubEmblem) b.innerHTML = window.ClubEmblem({ size: 38 }); })();

  function flipCard(force) {
    const f = document.getElementById('pflip'); if (!f) return;
    const on = typeof force === 'boolean' ? force : !f.classList.contains('is-flipped');
    f.classList.toggle('is-flipped', on); f.setAttribute('aria-pressed', String(on));
    const b = document.getElementById('flip-btn'); if (b) b.textContent = on ? 'Mostrar cartão' : 'Mostrar QR';
  }
  document.addEventListener('click', e => { if (e.target.closest('#pflip')) flipCard(); });
  document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && document.activeElement && document.activeElement.id === 'pflip') { e.preventDefault(); flipCard(); } });

  async function viewCard() {
    const cached = LS.json(K.card);
    const offline = !sb || navigator.onLine === false;
    if (!S.user && !(offline && cached)) return go('entrar');
    let me = S.profile;
    if (!me && S.user && sb) { await loadMe(); me = S.profile; }
    const card = me ? { uid: me.id, member_no: me.member_no, first_name: firstName(me.full_name), status: me.status, since: me.created_at } : cached;
    if (!card) return render(`<div class="topbar">${back('home')}</div><div class="notice" style="margin-top:16px">Não encontramos sua carteirinha. Se acabou de se cadastrar, atualize a página em instantes.</div>${footer()}`);
    const blocked = card.status !== 'active';
    const isPartnerOnly = S.user && partnerOnly();
    render(`<div class="topbar">${back('home')}<button class="btn btn--sm btn--ghost" type="button" data-act="signout">Sair</button></div>
      ${blocked ? `${premiumCard(card, false)}<div class="notice notice--bad" style="margin-top:14px">Sua carteirinha está bloqueada. Fale com o clube para regularizar.</div>` : `
      <div class="pflip" id="pflip" role="button" tabindex="0" aria-label="Virar a carteirinha para mostrar o QR" aria-pressed="false">
        <div class="pflip__inner">
          <div class="pflip__face pflip__front">${premiumCard(card, false)}</div>
          <div class="pflip__face pflip__back"><div class="pcard-wrap"><div class="pcard pcard--back">
            <div class="pcard__grain"></div>
            <div class="pback">
              <div class="qr pback__qr" id="qr" aria-label="QR da carteirinha"><div class="spinner"></div></div>
              <div class="pback__side">
                <div class="pcard__label">Código de acesso</div>
                <div class="pback__code mono" id="qr-code">····&nbsp;····</div>
                <div class="countdown"><div class="countdown__bar" id="qr-bar"></div></div>
                <div class="pback__left" id="qr-left">Muda a cada 30 s</div>
                <div class="pback__no mono">Nº ${esc(card.member_no)}</div>
              </div>
            </div>
          </div></div></div>
        </div>
      </div>
      <div class="pflip__hint"><button class="btn btn--primary" type="button" data-act="flip" id="flip-btn">Mostrar QR</button><span class="small muted">ou toque no cartão</span></div>`}
      ${isPartnerOnly ? `<div class="notice" style="margin-top:14px">Esta conta é de acesso de parceiro. <a href="#parceiro">Abrir área do parceiro</a>.</div>` : ''}
      <div class="section"><div class="section__head"><h2 class="h2">Como usar</h2></div>
        <div class="steps">
          <div class="step"><span class="step__n">1</span><span class="step__t">No balcão, mostre este QR. O parceiro lê com a câmera e confirma que você é membro.</span></div>
          <div class="step"><span class="step__n">2</span><span class="step__t">No WhatsApp, diga seu número de membro: <b class="mono">${esc(card.member_no)}</b>. Se pedirem, passe o código da tela.</span></div>
          <div class="step"><span class="step__n">3</span><span class="step__t">Funciona sem internet depois de aberto uma vez. Adicione esta página à tela inicial.</span></div>
        </div></div>
      ${S.user ? `
      <div class="section"><div class="section__head"><h2 class="h2">Meus usos</h2></div><div class="list" id="my-uses"><div class="skeleton"></div></div></div>
      <div class="section"><div class="section__head"><h2 class="h2">Algum problema?</h2></div>
        <button class="btn btn--block" type="button" data-act="report">Avisar que um parceiro não deu o desconto</button>
        <p class="small muted">O aviso vai só para o clube, que conversa com o parceiro.</p></div>
      <div class="section"><div class="section__head"><h2 class="h2">Meus dados</h2></div>
        <div class="info">
          <div class="info__row"><div><div class="info__label">Nome</div><div class="info__value">${esc(me && me.full_name || '—')}</div></div></div>
          <div class="info__row"><div><div class="info__label">WhatsApp</div><div class="info__value">${esc(me && fmtPhone(me.phone) || '—')}</div></div></div>
          <div class="info__row"><div><div class="info__label">E-mail</div><div class="info__value">${esc(me && me.email || '—')}</div></div></div>
          <div class="info__row"><div><div class="info__label">Novidades pelo WhatsApp</div><div class="info__value">${me && me.marketing_opt_in ? 'Sim' : 'Não'}</div></div></div>
        </div>
        <div class="actions"><button class="btn" type="button" data-act="edit-me">Editar meus dados</button><a class="btn" href="#recuperar">Trocar senha</a></div>
        <p class="small muted">Para excluir sua conta, fale com o clube. O parceiro nunca recebe seus dados: na validação ele vê só seu primeiro nome e número, naquele instante.</p></div>` : `<div class="notice" style="margin-top:16px">Sem internet: mostrando a carteirinha guardada neste aparelho.</div>`}
      ${footer()}`);
    startTilt();
    if (!blocked) startQr(card);
    if (S.user) loadMyUses();
  }

  async function startQr(card) {
    const box = document.getElementById('qr'); if (!box) return;
    const secret = await getSecret();
    if (!document.getElementById('qr')) return;
    if (!secret) { box.innerHTML = `<div class="small" style="color:#333;padding:20px;text-align:center">Não foi possível gerar o código. Conecte-se à internet e abra de novo.</div>`; return; }
    let lastWin = null;
    const tick = async () => {
      const el = document.getElementById('qr'); if (!el) return;
      const now = Date.now(), win = QR.currentWindow(now);
      const left = QR.WINDOW_SECONDS - Math.floor(now / 1000) % QR.WINDOW_SECONDS;
      const bar = document.getElementById('qr-bar'); if (bar) bar.style.width = (left / QR.WINDOW_SECONDS * 100) + '%';
      const lt = document.getElementById('qr-left'); if (lt) lt.textContent = `Novo código em ${left}s · print não vale`;
      if (win === lastWin) return;
      lastWin = win;
      try {
        const code = await QR.qrCode(secret, win);
        const url = `${SITE_URL}#v/${card.member_no}/${code}`;
        const q = window.qrcode(0, 'M'); q.addData(url); q.make();
        el.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
        el.dataset.url = url;
        const c = document.getElementById('qr-code'); if (c) c.textContent = code.slice(0, 4) + ' ' + code.slice(4);
      } catch (e) { el.innerHTML = `<div class="small" style="color:#333;padding:20px">${esc(e.message)}</div>`; }
    };
    await tick();
    S.timers.push(setInterval(tick, 1000));
  }

  async function loadMyUses() {
    const { data, error } = await sb.from('redemptions').select('id, partner_id, offer_name, final_price, discount_pct, amount, code, created_at').order('created_at', { ascending: false }).limit(50);
    const el = document.getElementById('my-uses'); if (!el) return;
    if (error) { el.innerHTML = `<div class="notice">Não foi possível carregar seus usos agora.</div>`; return; }
    el.innerHTML = (data && data.length) ? data.map(r => {
      const p = partnerById(r.partner_id);
      const detail = [r.offer_name || 'Desconto de membro', r.discount_pct != null ? `−${pctTxt(r.discount_pct)}%` : '', r.final_price != null ? brl(r.final_price) : (r.amount != null ? brl(r.amount) : ''), fmtDateTime(r.created_at)].filter(Boolean).join(' · ');
      return `<div class="row"><div class="row__main"><div class="row__t">${esc(p ? p.name : 'Parceiro')}</div><div class="row__s">${esc(detail)}</div></div><span class="chip mono">${esc(r.code)}</span></div>`;
    }).join('') : `<div class="notice">Nenhum uso registrado ainda. Seu primeiro desconto aparece aqui.</div>`;
  }

  function openReport() {
    openModal({
      title: 'Avisar o clube',
      intro: 'Conte o que aconteceu. Só o clube lê este aviso.',
      fields: [
        { name: 'partner', label: 'Parceiro', type: 'select', required: true, options: [{ value: '', label: 'Escolha…' }].concat(S.partners.map(p => ({ value: p.id, label: p.name }))) },
        { name: 'message', label: 'O que aconteceu', type: 'textarea', required: true, max: 500, placeholder: 'Ex.: mostrei a carteirinha e não deram o desconto.' }
      ],
      submitLabel: 'Enviar aviso',
      onSubmit: async v => {
        const { error } = await sb.rpc('report_partner', { p_partner: v.partner, p_message: String(v.message).slice(0, 500) });
        if (error) throw error;
        toast('Aviso enviado ao clube. Obrigado.', 'good');
      }
    });
  }

  function openEditMe() {
    const me = S.profile; if (!me) return;
    const cities = cityList();
    const fields = [
      { name: 'full_name', label: 'Nome completo', required: true, max: 100 },
      { name: 'phone', label: 'WhatsApp', type: 'tel', inputmode: 'tel', required: true },
      ...(cities.length ? [{ name: 'city_id', label: 'Cidade', type: 'select', options: cities.map(c => ({ value: c.id, label: c.label })) }] : []),
      { name: 'marketing_opt_in', type: 'checkbox', html: 'Quero receber novidades e promoções do clube pelo WhatsApp.' }
    ];
    openModal({
      title: 'Meus dados', fields, values: { full_name: me.full_name, phone: fmtPhone(me.phone), city_id: me.city_id, marketing_opt_in: me.marketing_opt_in },
      onSubmit: async v => {
        const phone = normPhone(v.phone);
        if (!v.full_name || v.full_name.length < 3) throw fail('Informe seu nome completo.');
        if (!isWa(phone)) throw fail('Informe um WhatsApp válido com DDD.');
        const patch = { full_name: v.full_name.slice(0, 100), phone, marketing_opt_in: !!v.marketing_opt_in };
        if (v.city_id) patch.city_id = v.city_id;
        const { error } = await sb.from('profiles').update(patch).eq('id', me.id);
        if (error) throw error;
        await loadMe(); toast('Dados atualizados.', 'good'); route();
      }
    });
  }

  // ------------------------------------------------------------------ validação (QR lido no balcão)
  async function viewVerify(no, code) {
    const head = `<div class="topbar">${back(S.myPartners.length ? 'parceiro/validar' : 'home', S.myPartners.length ? 'Validar' : 'Clube')}<span class="chip chip--accent">Validação</span></div>`;
    no = String(no || ''); code = String(code || '').toLowerCase();
    const bad = (t, msg) => render(`${head}<div class="member member--bad"><div class="eyebrow" style="color:var(--bad)">Não validado</div><h1 class="member__name">${esc(t)}</h1><p class="lead" style="margin:0">${esc(msg)}</p></div>${partnerHint()}${footer()}`);
    if (!/^\d{1,12}$/.test(no) || !/^[0-9a-f]{8}$/.test(code)) return bad('Código inválido', 'O link não está no formato da carteirinha. Peça para a pessoa abrir a carteirinha e mostrar o QR de novo.');
    render(`${head}<div class="skeleton" style="margin-top:16px;height:140px;border-radius:14px"></div>`);
    const { data, error } = await sb.rpc('verify_member', { p_member_no: Number(no), p_code: code });
    if (!location.hash.startsWith('#v/')) return;
    const m = Array.isArray(data) ? data[0] : data;
    if (error) return bad('Não foi possível validar', friendly(error));
    if (!m || !m.valid) return bad('Código vencido ou inválido', 'O código muda a cada 30 segundos. Peça para a pessoa abrir a carteirinha e mostrar o QR de novo (print não vale).');
    const ok = !!m.active;
    const companies = S.myPartners.filter(x => x.terms_ok);
    let form = '';
    if (ok && companies.length) {
      const sel = companies.find(c => c.partner_id === S.panelPid) || companies[0];
      form = `<div class="section"><div class="section__head"><h2 class="h2">Registrar uso</h2><span class="section__note">conta como desconto dado</span></div>
        <form class="form" id="redeem" style="margin-top:0" novalidate>
          ${companies.length > 1 ? `<label class="field"><span>Empresa</span><select name="partner" id="redeem-partner">${companies.map(c => `<option value="${esc(c.partner_id)}"${c.partner_id === sel.partner_id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>` : `<input type="hidden" name="partner" value="${esc(sel.partner_id)}"><div class="small muted">Empresa: <b>${esc(sel.name)}</b></div>`}
          <div id="redeem-extra"></div>
          <div class="form__error" hidden></div>
          <button class="btn btn--primary btn--block" type="submit">Confirmar desconto</button>
        </form></div>`;
    }
    render(`${head}
      <div class="member ${ok ? 'member--good' : 'member--bad'}">
        <div class="eyebrow" style="color:${ok ? 'var(--good)' : 'var(--bad)'}">${ok ? 'Membro ativo' : 'Membro bloqueado'}</div>
        <h1 class="member__name">${esc(m.first_name || 'Membro')}</h1>
        <div class="member__rows">
          <div class="member__row"><div class="member__label">Membro nº</div><div class="member__value member__value--big">${esc(m.member_no)}</div></div>
          <div class="member__row"><div class="member__label">Situação</div><div class="member__value">${ok ? 'Pode aplicar o desconto' : 'Não aplique o desconto'}</div></div>
        </div>
        ${ok ? `<p class="small muted" style="margin:0">Confira se o nome bate com a pessoa. O desconto é pessoal. Estes dados não ficam salvos para a empresa.</p>` : ''}
      </div>
      ${form || (ok ? partnerHint() : '')}
      ${footer()}`);
    const f = document.getElementById('redeem'); if (!f) return;
    const fillExtra = () => {
      const pid = f.partner.value;
      const p = partnerById(pid) || {};
      const offers = offersOf(pid);
      document.getElementById('redeem-extra').innerHTML = p.is_health
        ? `<p class="small muted" style="margin:0">Clínica: registra só que houve uso, sem procedimento nem valor.</p>`
        : `<label class="field"><span>Oferta (opcional)</span><select name="offer"><option value="">Desconto de membro (geral)</option>${offers.map(o => `<option value="${esc(o.id)}">${esc(o.name)}${o.price != null && o.discount_pct != null ? ` · ${brl(Math.round(o.price * (1 - o.discount_pct / 100) * 100) / 100)}` : ''}</option>`).join('')}</select></label>
           <label class="field"><span>Valor cobrado (opcional)</span><input type="number" name="amount" step="0.01" min="0" inputmode="decimal" placeholder="0,00"></label>`;
    };
    fillExtra();
    if (f.partner.tagName === 'SELECT') f.partner.addEventListener('change', fillExtra);
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const err = f.querySelector('.form__error'); err.hidden = true;
      const amount = f.amount && f.amount.value !== '' ? Number(f.amount.value) : null;
      if (amount != null && (!isFinite(amount) || amount < 0)) return showErr(err, 'Valor inválido.');
      const btn = f.querySelector('[type=submit]'); busy(btn, true, 'Registrando…');
      S.panelPid = f.partner.value;
      const { data: r, error: er } = await sb.rpc('register_redemption', { p_partner: f.partner.value, p_member_no: Number(no), p_code: code, p_offer: (f.offer && f.offer.value) || null, p_amount: amount });
      if (er) { busy(btn, false); return showErr(err, friendly(er)); }
      const row = Array.isArray(r) ? r[0] : r;
      render(`<div class="topbar">${back('parceiro', 'Área do parceiro')}</div>
        <div class="member member--good"><div class="eyebrow" style="color:var(--good)">Uso registrado</div><h1 class="member__name">${esc(m.first_name || 'Membro')} · nº ${esc(m.member_no)}</h1>
        <p class="lead" style="margin:0">Desconto confirmado${row && row.created_at ? ' às ' + esc(new Date(row.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })) : ''}. Código <b class="mono">${esc(row && row.code)}</b>.</p>
        <div class="actions"><a class="btn btn--primary" href="#parceiro/validar/${esc(S.panelPid)}">Validar outro</a><a class="btn" href="#parceiro/visao/${esc(S.panelPid)}">Visão geral</a></div></div>${footer()}`);
      loadCatalog();
    });
  }
  function partnerHint() {
    if (S.user && S.myPartners.length && !S.myPartners.some(x => x.terms_ok)) return `<p class="small muted" style="margin-top:14px">Para registrar o uso, aceite o termo de adesão na <a href="#parceiro">área do parceiro</a>.</p>`;
    if (S.user) return '';
    return `<p class="small muted" style="margin-top:14px">É parceiro? <a href="#parceiro" data-act="login-return">Entre</a> para registrar o uso.</p>`;
  }

  // ------------------------------------------------------------------ área do parceiro
  function partnerLogin() {
    render(`<div class="topbar">${back('home')}<span class="chip chip--accent">Parceiro</span></div>
      <h1 class="h1" style="margin-top:12px">Área do parceiro</h1>
      <p class="lead">Entre com o e-mail e a senha criados no convite do clube.</p>
      ${loginForm('plogin')}
      <p class="small muted center"><a href="#recuperar">Esqueci a senha</a></p>
      <div class="notice" style="margin-top:8px">Não há cadastro de empresa por aqui. O primeiro acesso é pelo link de convite que o clube envia no WhatsApp do responsável.</div>
      ${footer()}`);
    bindLogin('plogin');
  }

  async function viewPanel(tab, pidArg) {
    if (!S.user) return partnerLogin();
    if (!S.myPartners.length) await reloadMyPartners();
    if (!S.myPartners.length) return render(`<div class="topbar">${back('home')}</div>
      <h1 class="h1" style="margin-top:12px">Área do parceiro</h1>
      <div class="notice" style="margin-top:14px">Esta conta (${esc(S.user.email)}) não está ligada a nenhuma empresa. Se você recebeu um convite, abra o link do convite. Se não, fale com o clube.</div>
      <div class="actions"><a class="btn" href="#carteirinha">Minha carteirinha</a><button class="btn btn--ghost" type="button" data-act="signout">Sair</button></div>${footer()}`);
    const mp = S.myPartners.find(x => x.partner_id === pidArg) || S.myPartners.find(x => x.partner_id === S.panelPid) || S.myPartners[0];
    S.panelPid = mp.partner_id;
    const owner = mp.role === 'owner';
    const allowed = owner ? ['visao', 'validar', 'pagina', 'ofertas', 'historico'] : ['visao', 'validar'];
    tab = allowed.includes(tab) ? tab : 'visao';
    const labels = { visao: 'Visão geral', validar: 'Validar', pagina: 'Minha página', ofertas: 'Ofertas', historico: 'Histórico' };
    const pub = partnerById(mp.partner_id);
    const switcher = S.myPartners.length > 1 ? `<label class="field" style="margin-top:12px"><span>Empresa</span><select id="company">${S.myPartners.map(x => `<option value="${esc(x.partner_id)}"${x.partner_id === mp.partner_id ? ' selected' : ''}>${esc(x.name)} · ${x.role === 'owner' ? 'dono' : 'balcão'}</option>`).join('')}</select></label>` : '';
    const head = `<div class="partner-page" style="${pub ? tint(pub.brand_color) : ''}">
      <div class="topbar">${back('home')}<span class="chip chip--accent">${owner ? 'Dono' : 'Balcão'}</span></div>
      <div class="panel-head${pub ? '' : ' panel-head--nologo'}">${pub ? logoBox(pub, 'tile__logo') : ''}<div><div class="eyebrow">Área do parceiro</div><h1 class="h1">${esc(mp.name)}</h1></div></div>
      ${switcher}`;
    const bindSwitch = t => { const s = document.getElementById('company'); if (s) s.addEventListener('change', () => go(`parceiro/${t}/${s.value}`)); };

    if (!mp.terms_ok) {
      render(`${head}
        <div class="section"><div class="section__head"><h2 class="h2">Termo de adesão</h2><span class="section__note">versão ${esc(S.settings ? S.settings.partner_terms_version : '')}</span></div>
          <div class="terms-box prose">${partnerTermsHtml()}</div>
          <form class="form" id="accept" novalidate>
            <label class="check"><input type="checkbox" name="ok"><span>Li e aceito o termo de adesão em nome de ${esc(mp.name)}.</span></label>
            <div class="form__error" hidden></div>
            <button class="btn btn--primary btn--block" type="submit">Aceitar e continuar</button>
          </form></div>
        <div class="actions"><button class="btn btn--ghost" type="button" data-act="signout">Sair</button></div>${footer()}</div>`);
      bindSwitch('visao');
      const f = document.getElementById('accept');
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const err = f.querySelector('.form__error'); err.hidden = true;
        if (!f.ok.checked) return showErr(err, 'Marque a caixa para aceitar o termo.');
        const btn = f.querySelector('[type=submit]'); busy(btn, true, 'Registrando…');
        const { error } = await sb.rpc('accept_partner_terms', { p_partner: mp.partner_id });
        if (error) { busy(btn, false); return showErr(err, friendly(error)); }
        await reloadMyPartners(); toast('Termo aceito. Bem-vindo ao clube!', 'good'); route();
      });
      return;
    }

    const tabs = `<div class="tabs" role="tablist">${allowed.map(k => `<a class="tab" role="tab" href="#parceiro/${k}/${esc(mp.partner_id)}" aria-selected="${k === tab}">${labels[k]}</a>`).join('')}</div>`;
    const shell = body => render(`${head}${tabs}${body}<div class="actions" style="margin-top:24px"><button class="btn btn--ghost" type="button" data-act="signout">Sair da conta</button></div>${footer()}</div>`);

    if (tab === 'visao') {
      shell(`<div class="stats" id="ptotals">${'<div class="stat"><div class="skeleton" style="height:40px"></div></div>'.repeat(4)}</div>
        <div class="section"><div class="section__head"><h2 class="h2">Últimos 30 dias</h2><span class="section__note">sem dados pessoais</span></div><div class="chart" id="pchart"><div class="skeleton" style="height:150px"></div></div></div>
        <div class="section"><div class="section__head"><h2 class="h2">Sua página</h2></div>
          <div class="actions" style="margin-top:0">${pub ? `<a class="btn btn--primary" href="#p/${esc(pub.slug)}">Ver como o cliente vê</a><button class="btn" type="button" data-act="copy-text" data-text="${esc(SITE_URL + '#p/' + pub.slug)}">Copiar link</button>` : `<div class="notice">Sua página está fora do ar no momento. Fale com o clube.</div>`}</div></div>
        <div class="section"><div class="section__head"><h2 class="h2">No balcão</h2></div>
          <div class="steps"><div class="step"><span class="step__n">1</span><span class="step__t">O membro mostra o QR da carteirinha (muda a cada 30 s).</span></div>
          <div class="step"><span class="step__n">2</span><span class="step__t">Leia pela aba <b>Validar</b> ou com a câmera do celular. A tela mostra se está ativo.</span></div>
          <div class="step"><span class="step__n">3</span><span class="step__t">Toque em <b>Confirmar desconto</b>. Fica contado para você e para o clube.</span></div></div></div>`);
      bindSwitch('visao');
      const [t, s] = await Promise.all([sb.rpc('partner_totals', { p_partner: mp.partner_id }), sb.rpc('partner_stats', { p_partner: mp.partner_id, p_days: 30 })]);
      const tot = (Array.isArray(t.data) ? t.data[0] : t.data) || {};
      const el = document.getElementById('ptotals');
      if (el) el.innerHTML = t.error ? `<div class="notice">${esc(friendly(t.error))}</div>` : [
        ['Visualizações da página', tot.views], ['Cliques (WhatsApp, links, cupom)', tot.clicks], ['Descontos validados', tot.redemptions],
        ['Membros que vocês trouxeram', tot.members_brought], ['Ofertas no ar', tot.active_offers]
      ].map(([l, n]) => `<div class="stat"><div class="stat__n">${esc(Number(n || 0).toLocaleString('pt-BR'))}</div><div class="stat__l">${esc(l)}</div></div>`).join('');
      const ch = document.getElementById('pchart');
      if (ch) ch.innerHTML = s.error ? `<div class="notice">${esc(friendly(s.error))}</div>` : chartSvg(s.data || []);
      return;
    }

    if (tab === 'validar') {
      shell(`<div class="section"><div class="section__head"><h2 class="h2">Ler QR da carteirinha</h2></div>
        <div id="scan-area"><button class="btn btn--primary btn--block" type="button" data-act="scan-start">Abrir câmera</button>
          <p class="small muted">Se a câmera não abrir aqui, leia o QR com a câmera do celular: abre a validação já com você logado.</p></div></div>
        <div class="section"><div class="section__head"><h2 class="h2">Digitar o código</h2><span class="section__note">quando o cliente está no WhatsApp ou o QR não lê</span></div>
        <form class="form" id="manual" style="margin-top:0" novalidate>
          <div class="field--row"><label class="field"><span>Nº do membro</span><input name="no" inputmode="numeric" autocomplete="off" placeholder="1001"></label>
          <label class="field"><span>Código (8 letras/números)</span><input name="code" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="9" placeholder="a1b2 c3d4"></label></div>
          <div class="form__error" hidden></div>
          <button class="btn btn--block" type="submit">Validar</button>
        </form></div>`);
      bindSwitch('validar');
      const f = document.getElementById('manual');
      f.addEventListener('submit', e => {
        e.preventDefault();
        const err = f.querySelector('.form__error'); err.hidden = true;
        const no = digits(f.no.value), code = f.code.value.replace(/\s/g, '').toLowerCase();
        const m = f.code.value.match(/#v\/(\d+)\/([0-9a-f]{8})/i);
        if (m) return go(`v/${m[1]}/${m[2].toLowerCase()}`);
        if (!no) return showErr(err, 'Informe o número do membro.');
        if (!/^[0-9a-f]{8}$/.test(code)) return showErr(err, 'O código tem 8 caracteres (0–9 e a–f), como aparece na carteirinha.');
        go(`v/${no}/${code}`);
      });
      return;
    }

    if (tab === 'pagina') return panelPage(mp, shell, bindSwitch);
    if (tab === 'ofertas') return panelOffers(mp, shell, bindSwitch);
    if (tab === 'historico') return panelHistory(mp, shell, bindSwitch);
  }

  // gráfico simples em SVG: barras = visualizações, linha = cliques, pontos = descontos validados
  function chartSvg(rows) {
    if (!rows.length) return `<div class="notice">Ainda sem movimento.</div>`;
    const W = 340, H = 160, pl = 26, pr = 6, pt = 10, pb = 24;
    const iw = W - pl - pr, ih = H - pt - pb, n = rows.length, bw = iw / n;
    const vals = rows.map(r => ({ d: r.day, v: Number(r.views || 0), c: Number(r.clicks || 0), r: Number(r.redemptions || 0) }));
    const max = Math.max(4, ...vals.map(x => Math.max(x.v, x.c, x.r)));
    const top = Math.ceil(max / 4) * 4;
    const y = v => pt + ih - (v / top) * ih;
    const cx = i => pl + i * bw + bw / 2;
    const grid = [0, top / 2, top].map(g => `<line x1="${pl}" x2="${W - pr}" y1="${y(g)}" y2="${y(g)}" class="ch-grid"/><text x="${pl - 4}" y="${y(g) + 3}" class="ch-lbl" text-anchor="end">${g}</text>`).join('');
    const bars = vals.map((x, i) => x.v ? `<rect x="${(pl + i * bw + bw * 0.18).toFixed(1)}" y="${y(x.v).toFixed(1)}" width="${(bw * 0.64).toFixed(1)}" height="${(pt + ih - y(x.v)).toFixed(1)}" rx="1.5" class="ch-bar"><title>${fmtDay(x.d)}: ${x.v} visualizações</title></rect>` : '').join('');
    const line = vals.map((x, i) => `${cx(i).toFixed(1)},${y(x.c).toFixed(1)}`).join(' ');
    const dots = vals.map((x, i) => x.r ? `<circle cx="${cx(i).toFixed(1)}" cy="${y(x.r).toFixed(1)}" r="3.2" class="ch-dot"><title>${fmtDay(x.d)}: ${x.r} descontos</title></circle>` : '').join('');
    const xl = [0, Math.floor((n - 1) / 2), n - 1].map(i => `<text x="${cx(i).toFixed(1)}" y="${H - 8}" class="ch-lbl" text-anchor="middle">${fmtDay(vals[i].d)}</text>`).join('');
    const sum = k => vals.reduce((a, x) => a + x[k], 0);
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Movimento dos últimos ${n} dias: ${sum('v')} visualizações, ${sum('c')} cliques, ${sum('r')} descontos validados">${grid}${bars}<polyline points="${line}" class="ch-line"/>${dots}${xl}</svg>
      <div class="legend"><span><i class="lg lg--bar"></i>Visualizações · ${sum('v')}</span><span><i class="lg lg--line"></i>Cliques · ${sum('c')}</span><span><i class="lg lg--dot"></i>Descontos · ${sum('r')}</span></div>`;
  }

  // ---- minha página (dono)
  async function panelPage(mp, shell, bindSwitch) {
    shell(`<div id="pg"><div class="skeleton" style="margin-top:16px;height:200px"></div></div>`);
    bindSwitch('pagina');
    const { data: p, error } = await sb.from('partners').select('id, slug, name, category, is_health, tagline, logo_path, brand_color, whatsapp, instagram, website, booking_url, maps_url, address, phone, default_discount_pct, status').eq('id', mp.partner_id).maybeSingle();
    const box = document.getElementById('pg'); if (!box) return;
    if (error || !p) { box.innerHTML = `<div class="notice notice--bad" style="margin-top:14px">${esc(error ? friendly(error) : 'Empresa não encontrada.')}</div>`; return; }
    const floor = minPct();
    box.innerHTML = `
      <div class="section"><div class="section__head"><h2 class="h2">Logo</h2><span class="section__note">reduzida para 512 px</span></div>
        <div class="logo-edit">${logoBox(p, 'hero__logo')}<div><label class="btn" for="logo-file">Trocar logo</label><input type="file" id="logo-file" accept="image/png,image/jpeg,image/webp" hidden><div class="small muted" id="logo-msg" style="margin-top:6px">JPG ou PNG. Quadrada fica melhor.</div></div></div></div>
      <form class="form" id="pageform" novalidate>
        <div class="section__head" style="margin:10px 0 0"><h2 class="h2">Dados da página</h2></div>
        ${field({ name: 'tagline', label: 'Chamada (aparece embaixo do nome)', max: 140 }, p.tagline)}
        ${field({ name: 'whatsapp', label: 'WhatsApp', type: 'tel', inputmode: 'tel', placeholder: '(66) 99999-9999', hint: 'Só números com DDD. Os botões de pedido abrem este WhatsApp.' }, p.whatsapp ? fmtPhone(p.whatsapp) : '')}
        ${field({ name: 'instagram', label: 'Instagram', placeholder: 'usuario', hint: 'Só o nome de usuário, sem @.' }, p.instagram)}
        ${field({ name: 'booking_url', label: 'Link do app ou agendamento', type: 'url', placeholder: 'https://…' }, p.booking_url)}
        ${field({ name: 'website', label: 'Site', type: 'url', placeholder: 'https://…' }, p.website)}
        ${field({ name: 'maps_url', label: 'Link da rota (Google Maps)', type: 'url', placeholder: 'https://maps.app.goo.gl/…' }, p.maps_url)}
        ${field({ name: 'address', label: 'Endereço', max: 160 }, p.address)}
        ${field({ name: 'phone', label: 'Telefone fixo', type: 'tel', inputmode: 'tel' }, p.phone ? fmtPhone(p.phone) : '')}
        ${p.is_health ? `<div class="notice">Clínica: a página não mostra preço nem percentual (regra do CRO). O desconto combinado vale no atendimento.</div>` : ''}
        ${field({ name: 'default_discount_pct', label: 'Desconto de membro (%)', type: 'number', min: floor, max: 90, step: '1', required: true, hint: `Mínimo do clube: ${pctTxt(floor)}%. Pode subir, nunca baixar.` }, Number(p.default_discount_pct))}
        <div class="form__error" hidden></div>
        <button class="btn btn--primary btn--block" type="submit">Salvar página</button>
        <p class="small muted" style="margin:0">Mudanças entram no ar na hora e ficam no histórico. Status, destaque, ordem e cidade são do clube.</p>
      </form>`;
    const f = document.getElementById('pageform');
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const err = f.querySelector('.form__error'); err.hidden = true;
      const val = n => f.elements[n].value.trim();
      const url = (n, label) => {
        let u = val(n); if (!u) return null;
        if (/^http:\/\//i.test(u)) throw fail(`${label}: use https:// (endereço seguro).`);
        if (!/^[a-z]+:/i.test(u)) u = 'https://' + u;
        if (!safeHttps(u)) throw fail(`${label}: link inválido. Use um endereço completo que comece com https://`);
        return u;
      };
      try {
        const wa = val('whatsapp') ? normPhone(val('whatsapp')) : null;
        if (wa && !isWa(wa)) throw fail('WhatsApp inválido: DDD + número.');
        let ig = val('instagram').replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/[/?].*$/, '');
        if (ig && !/^[A-Za-z0-9._]{1,30}$/.test(ig)) throw fail('Instagram inválido: só o nome de usuário.');
        const ph = val('phone') ? digits(val('phone')) : null;
        if (ph && !/^\d{10,13}$/.test(ph)) throw fail('Telefone inválido: DDD + número.');
        const pct = Number(val('default_discount_pct'));
        if (!isFinite(pct) || pct < floor) throw fail(`O desconto mínimo do clube é ${pctTxt(floor)}%.`);
        if (pct > 90) throw fail('Desconto máximo: 90%.');
        const patch = {
          tagline: val('tagline').slice(0, 140) || null, whatsapp: wa, instagram: ig || null,
          booking_url: url('booking_url', 'App/agendamento'), website: url('website', 'Site'), maps_url: url('maps_url', 'Rota'),
          address: val('address').slice(0, 160) || null, phone: ph, default_discount_pct: pct
        };
        const btn = f.querySelector('[type=submit]'); busy(btn, true, 'Salvando…');
        const { error: er } = await sb.from('partners').update(patch).eq('id', p.id);
        busy(btn, false);
        if (er) throw er;
        await loadCatalog(); toast('Página atualizada.', 'good');
      } catch (ex) { showErr(err, ex.userMessage || friendly(ex)); }
    });
    document.getElementById('logo-file').addEventListener('change', e => uploadLogo(p, e.target.files && e.target.files[0]));
  }

  async function resizeToJpeg(file, max) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Imagem inválida.')); i.src = url; });
      const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
      return await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Falha ao converter a imagem.')), 'image/jpeg', 0.86));
    } finally { URL.revokeObjectURL(url); }
  }
  async function uploadLogo(p, file) {
    const msg = document.getElementById('logo-msg');
    const say = (t, bad) => { if (msg) { msg.textContent = t; msg.style.color = bad ? 'var(--bad)' : ''; } };
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return say('Envie uma imagem JPG, PNG ou WebP.', true);
    if (file.size > 15 * 1024 * 1024) return say('Imagem muito grande (máx. 15 MB).', true);
    say('Reduzindo e enviando…');
    try {
      const blob = await resizeToJpeg(file, 512);
      const path = `${p.id}/logo-${Date.now()}.jpg`;
      const { error } = await sb.storage.from(CFG.LOGO_BUCKET || 'logos').upload(path, blob, { contentType: 'image/jpeg', upsert: false, cacheControl: '3600' });
      if (error) {
        const m = String(error.message || '') + ' ' + String(error.statusCode || error.status || '');
        if (/bucket not found|not.?found|404/i.test(m)) return say('O espaço de logos ainda não foi ativado no clube. Sua logo atual foi mantida — avise o clube.', true);
        if (/row-level|policy|unauthor|403/i.test(m)) return say('Envio de logo ainda não liberado para sua empresa. Sua logo atual foi mantida — avise o clube.', true);
        return say('Não foi possível enviar a logo: ' + friendly(error) + ' A logo atual foi mantida.', true);
      }
      const { error: er } = await sb.from('partners').update({ logo_path: path }).eq('id', p.id);
      if (er) return say('A imagem subiu, mas não deu para trocar a logo: ' + friendly(er), true);
      await loadCatalog(); toast('Logo atualizada.', 'good'); route();
    } catch (e) { say((e && e.message) || 'Falha ao enviar.', true); }
  }

  // ---- ofertas (dono)
  const KIND_LABEL = { service: 'Serviço', product: 'Produto', plan: 'Plano / assinatura', coupon: 'Cupom' };
  function offerStatus(o) {
    const now = Date.now();
    if (new Date(o.ends_at) <= now) return ['Encerrada', 'chip--bad'];
    if (o.max_redemptions != null && o.redemptions_count >= o.max_redemptions) return ['Esgotada', 'chip--warn'];
    if (!o.active) return ['Pausada', 'chip--warn'];
    if (new Date(o.starts_at) > now) return ['Agendada', ''];
    return ['No ar', 'chip--good'];
  }
  async function panelOffers(mp, shell, bindSwitch) {
    shell(`<div class="tools"><button class="btn btn--primary" type="button" data-act="offer-new">Nova oferta</button></div>
      <p class="small muted">Toda oferta tem data de fim e sai do ar sozinha. Preço sempre cheio: o desconto de membro é aplicado na página.</p>
      <div class="list" id="olist"><div class="skeleton" style="height:60px"></div></div>`);
    bindSwitch('ofertas');
    const { data, error } = await sb.from('offers').select('*').eq('partner_id', mp.partner_id).order('sort_order').order('created_at');
    const el = document.getElementById('olist'); if (!el) return;
    if (error) { el.innerHTML = `<div class="notice notice--bad">${esc(friendly(error))}</div>`; return; }
    S.ownOffers = data || [];
    el.innerHTML = S.ownOffers.length ? S.ownOffers.map(o => {
      const [st, cls] = offerStatus(o);
      const dl = daysLeft(o.ends_at);
      const ends = dl > 0 ? `até ${fmtDate(o.ends_at)} (${dl === 1 ? 'último dia' : `faltam ${dl} dias`})` : `venceu em ${fmtDate(o.ends_at)}`;
      const rem = o.max_redemptions != null ? ` · restam ${Math.max(0, o.max_redemptions - o.redemptions_count)} de ${o.max_redemptions}` : '';
      const price = o.price != null ? ` · ${brl(o.price)}` : '';
      const pc = o.discount_pct != null ? ` · ${pctTxt(o.discount_pct)}%` : '';
      return `<div class="row row--stack"><div class="row__main"><div class="row__t">${esc(o.name)} <span class="chip ${cls}">${st}</span></div>
        <div class="row__s">${esc(KIND_LABEL[o.kind] || o.kind)}${esc(price)}${esc(pc)} · ${esc(ends)}${esc(rem)} · usos ${esc(o.redemptions_count)}</div></div>
        <div class="row__a"><button class="btn btn--xs" type="button" data-act="offer-edit" data-id="${esc(o.id)}">Editar</button>
        <button class="btn btn--xs" type="button" data-act="offer-toggle" data-id="${esc(o.id)}">${o.active ? 'Pausar' : 'Ativar'}</button>
        <button class="btn btn--xs btn--danger" type="button" data-act="offer-del" data-id="${esc(o.id)}">Excluir</button></div></div>`;
    }).join('') : `<div class="notice">Nenhuma oferta ainda. Cadastre serviços, produtos, planos ou um cupom.</div>`;
  }
  const toDateInput = iso => { const d = new Date(iso); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  function openOfferForm(o) {
    const mp = S.myPartners.find(x => x.partner_id === S.panelPid); if (!mp) return;
    const pub = partnerById(mp.partner_id) || {};
    const health = !!pub.is_health;
    const floor = minPct();
    const def = new Date(Date.now() + 30 * 86400000);
    const fields = [
      { name: 'kind', label: 'Tipo', type: 'select', options: Object.keys(KIND_LABEL).map(k => ({ value: k, label: KIND_LABEL[k] })) },
      { name: 'name', label: 'Nome', required: true, max: 80, placeholder: 'Ex.: Corte social' },
      { name: 'description', label: 'Descrição curta', max: 200, placeholder: 'Ex.: 35 min' },
      ...(health ? [] : [
        { name: 'price', label: 'Preço cheio (R$)', type: 'number', step: '0.01', min: 0, hint: 'Deixe vazio para "valor no WhatsApp/app".' },
        { name: 'discount_pct', label: 'Desconto desta oferta (%)', type: 'number', step: '1', min: floor, max: 90, hint: `Vazio = desconto padrão da empresa. Mínimo ${pctTxt(floor)}%.` }
      ]),
      { name: 'external_url', label: 'Link do botão (opcional)', type: 'url', placeholder: 'https://…', hint: 'Vazio = abre seu WhatsApp com a mensagem pronta.' },
      { name: 'cta_label', label: 'Texto do botão', max: 30, placeholder: 'Agendar, Pedir no WhatsApp…' },
      { name: 'ends_at', label: 'Vale até', type: 'date', required: true, min: toDateInput(new Date()) },
      { name: 'max_redemptions', label: 'Limite de usos (opcional)', type: 'number', step: '1', min: 1 },
      { name: 'sort_order', label: 'Ordem na página', type: 'number', step: '1', min: 0, hint: 'Menor aparece primeiro.' },
      { name: 'active', type: 'checkbox', html: 'Oferta ativa (aparece na página)' }
    ];
    const values = o ? { ...o, ends_at: toDateInput(o.ends_at), discount_pct: o.discount_pct != null ? Number(o.discount_pct) : null, price: o.price != null ? Number(o.price) : null }
      : { kind: 'service', ends_at: toDateInput(def), active: true, sort_order: 100 };
    openModal({
      title: o ? 'Editar oferta' : 'Nova oferta', fields, values, submitLabel: o ? 'Salvar oferta' : 'Criar oferta',
      onSubmit: async v => {
        if (!v.name || v.name.length < 2) throw fail('Nome muito curto.');
        if (!v.ends_at) throw fail('Informe até quando vale.');
        const ends = new Date(`${v.ends_at}T23:59:00`);
        if (isNaN(ends)) throw fail('Data inválida.');
        if (ends <= new Date() && !o) throw fail('A data de fim precisa ser no futuro.');
        let ext = v.external_url;
        if (ext) { if (!/^[a-z]+:/i.test(ext)) ext = 'https://' + ext; if (!safeHttps(ext)) throw fail('Link inválido: use um endereço completo que comece com https://'); }
        if (!health && v.discount_pct != null && v.discount_pct < floor) throw fail(`O desconto mínimo do clube é ${pctTxt(floor)}%.`);
        if (!health && v.price != null && v.price < 0) throw fail('Preço inválido.');
        const row = {
          kind: v.kind, name: v.name.slice(0, 80), description: v.description ? v.description.slice(0, 200) : null,
          external_url: ext || null, cta_label: v.cta_label ? v.cta_label.slice(0, 30) : null, ends_at: ends.toISOString(),
          max_redemptions: v.max_redemptions ? Math.floor(v.max_redemptions) : null, active: !!v.active,
          sort_order: v.sort_order != null ? Math.floor(v.sort_order) : 100
        };
        if (!health) { row.price = v.price; row.discount_pct = v.discount_pct; }
        const q = o ? sb.from('offers').update(row).eq('id', o.id) : sb.from('offers').insert({ ...row, partner_id: mp.partner_id });
        const { error } = await q;
        if (error) throw error;
        await loadCatalog(); toast(o ? 'Oferta salva.' : 'Oferta criada.', 'good'); route();
      }
    });
  }

  // ---- histórico (dono): trilha de atividade da própria empresa, sem dado pessoal
  const FIELD_LABEL = {
    name: 'Nome', tagline: 'Chamada', logo_path: 'Logo', brand_color: 'Cor', whatsapp: 'WhatsApp', instagram: 'Instagram', website: 'Site',
    booking_url: 'App/agendamento', maps_url: 'Rota', address: 'Endereço', phone: 'Telefone', default_discount_pct: 'Desconto padrão',
    status: 'Situação', featured: 'Destaque', sort_order: 'Ordem', health_registry: 'Registro CRO', category: 'Categoria',
    kind: 'Tipo', description: 'Descrição', price: 'Preço', discount_pct: 'Desconto', external_url: 'Link', cta_label: 'Texto do botão',
    starts_at: 'Início', ends_at: 'Fim', max_redemptions: 'Limite de usos', redemptions_count: 'Usos', active: 'Ativa'
  };
  async function panelHistory(mp, shell, bindSwitch) {
    shell(`<p class="small muted">Tudo o que muda na sua página e nas ofertas fica registrado aqui e é visto pelo clube.</p><div class="list" id="hist"><div class="skeleton" style="height:60px"></div></div>`);
    bindSwitch('historico');
    const { data, error } = await sb.from('activity_log').select('id, actor_kind, table_name, action, before, after, undone_at, created_at').eq('partner_id', mp.partner_id).order('created_at', { ascending: false }).limit(100);
    const el = document.getElementById('hist'); if (!el) return;
    if (error) { el.innerHTML = `<div class="notice notice--bad">${esc(friendly(error))}</div>`; return; }
    const who = k => ({ partner: 'Empresa', admin: 'Clube', system: 'Sistema' }[k] || 'Empresa');
    el.innerHTML = (data && data.length) ? data.map(a => {
      const b = a.before || {}, af = a.after || {};
      const nm = af.name || b.name || '';
      const changed = Object.keys(FIELD_LABEL).filter(k => a.action === 'update' && JSON.stringify(b[k]) !== JSON.stringify(af[k]));
      let t;
      if (a.table_name === 'offers') {
        if (a.action === 'insert') t = `Oferta criada: ${nm}`;
        else if (a.action === 'delete') t = `Oferta excluída: ${nm}`;
        else if (changed.length === 1 && changed[0] === 'redemptions_count') t = `Uso registrado na oferta: ${nm}`;
        else t = `Oferta alterada: ${nm}`;
      } else t = a.action === 'insert' ? 'Página criada' : a.action === 'delete' ? 'Página excluída' : 'Página alterada';
      const det = changed.filter(k => k !== 'redemptions_count').map(k => FIELD_LABEL[k]);
      return `<div class="row"><div class="row__main"><div class="row__t">${esc(t)}</div><div class="row__s">${esc(fmtDateTime(a.created_at))} · ${esc(who(a.actor_kind))}${det.length ? ' · ' + esc(det.join(', ')) : ''}${a.undone_at ? ' · desfeito pelo clube' : ''}</div></div></div>`;
    }).join('') : `<div class="notice">Nada registrado ainda.</div>`;
  }

  // ------------------------------------------------------------------ scanner (câmera)
  async function startScanner() {
    const area = document.getElementById('scan-area'); if (!area) return;
    if (!('BarcodeDetector' in window) || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      area.innerHTML = `<div class="notice">Este navegador não lê QR pela página. Use a câmera do celular: ao apontar para o QR, ele abre a validação. Ou digite o código abaixo.</div>`; return;
    }
    area.innerHTML = `<video class="scan" id="scan-video" playsinline muted></video><div class="actions"><button class="btn" type="button" data-act="scan-stop">Fechar câmera</button></div>`;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const video = document.getElementById('scan-video');
      if (!video) { stream.getTracks().forEach(t => t.stop()); return; }
      video.srcObject = stream; await video.play();
      const det = new window.BarcodeDetector({ formats: ['qr_code'] });
      S.scanner = { stream, timer: null };
      const tick = async () => {
        if (!S.scanner) return;
        try {
          const codes = await det.detect(video);
          const hit = codes.map(c => c.rawValue || '').map(v => v.match(/#v\/(\d+)\/([0-9a-f]{8})/i)).find(Boolean);
          if (hit) { stopScanner(); return go(`v/${hit[1]}/${hit[2].toLowerCase()}`); }
        } catch (e) { /* tenta de novo */ }
        if (S.scanner) S.scanner.timer = setTimeout(tick, 300);
      };
      tick();
    } catch (e) {
      area.innerHTML = `<div class="notice">Não consegui abrir a câmera. Libere a câmera para este site ou digite o código abaixo.</div>`;
    }
  }
  function stopScanner() {
    if (!S.scanner) return;
    clearTimeout(S.scanner.timer);
    try { S.scanner.stream.getTracks().forEach(t => t.stop()); } catch (e) { /* nada */ }
    S.scanner = null;
  }

  // ------------------------------------------------------------------ convite de parceiro
  function viewInvite(token) {
    token = String(token || '');
    const head = `<div class="topbar">${back('home')}<span class="chip chip--accent">Convite</span></div>`;
    if (!/^[a-f0-9]{16,128}$/i.test(token)) return render(`${head}<div class="notice notice--bad" style="margin-top:16px">Link de convite inválido. Confira se copiou o link inteiro ou peça um novo ao clube.</div>${footer()}`);
    LS.set(K.invite, token);
    const intro = `<h1 class="h1" style="margin-top:12px">Primeiro acesso do parceiro</h1>
      <p class="lead">Este link liga a sua conta à página da sua empresa no ${esc(CFG.CLUB_NAME)}. Ele é de uso único e vale por poucos dias.</p>`;
    if (!S.user) {
      render(`${head}${intro}
        <div class="tabs" role="tablist"><button class="tab" type="button" role="tab" data-inv="new" aria-selected="true">Criar acesso</button><button class="tab" type="button" role="tab" data-inv="login" aria-selected="false">Já tenho conta</button></div>
        <form class="form" id="inv-new" novalidate>
          ${field({ name: 'full_name', label: 'Seu nome', required: true, autocomplete: 'name', max: 100 })}
          ${field({ name: 'email', label: 'E-mail', required: true, type: 'email', autocomplete: 'email' })}
          ${field({ name: 'password', label: 'Crie uma senha', required: true, type: 'password', autocomplete: 'new-password', hint: 'Mínimo de 6 caracteres.' })}
          ${field({ name: 'password2', label: 'Repita a senha', required: true, type: 'password', autocomplete: 'new-password' })}
          <div class="form__error" hidden></div>
          <button class="btn btn--primary btn--block" type="submit">Criar acesso</button>
        </form>
        <div id="inv-login" hidden>${loginForm('inv-login-form')}</div>
        <p class="small muted">Depois de entrar, você lê e aceita o termo de adesão.</p>${footer()}`);
      $view.querySelectorAll('[data-inv]').forEach(b => b.addEventListener('click', () => {
        const k = b.dataset.inv;
        $view.querySelectorAll('[data-inv]').forEach(x => x.setAttribute('aria-selected', String(x === b)));
        document.getElementById('inv-new').hidden = k !== 'new';
        document.getElementById('inv-login').hidden = k !== 'login';
      }));
      bindLogin('inv-login-form');
      const f = document.getElementById('inv-new');
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const err = f.querySelector('.form__error'); err.hidden = true;
        const name = f.full_name.value.trim(), email = f.email.value.trim(), pw = f.password.value;
        if (name.length < 3) return showErr(err, 'Informe seu nome.');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showErr(err, 'Informe um e-mail válido.');
        if (pw.length < 6) return showErr(err, 'A senha precisa ter pelo menos 6 caracteres.');
        if (pw !== f.password2.value) return showErr(err, 'As senhas não conferem.');
        const btn = f.querySelector('[type=submit]'); busy(btn, true, 'Criando…');
        const { data, error } = await sb.auth.signUp({ email, password: pw, options: { emailRedirectTo: SITE_URL, data: { kind: 'partner', full_name: name.slice(0, 100) } } });
        if (error) { busy(btn, false); return showErr(err, friendly(error)); }
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) { busy(btn, false); return showErr(err, 'Este e-mail já tem conta. Use "Já tenho conta".'); }
        if (data.session) return; // o evento de login volta para este convite
        render(`${head}<h1 class="h1" style="margin-top:12px">Confirme seu e-mail</h1>
          <p class="lead">Enviamos um link para <b>${esc(email)}</b>. Abra o e-mail, toque no link e depois abra de novo este convite (ou entre pela área do parceiro).</p>${footer()}`);
      });
      return;
    }
    render(`${head}${intro}
      <div class="notice" style="margin-top:12px">Entrando como <b>${esc(S.user.email)}</b>. Não é você? <a href="#sair">Sair</a></div>
      <div class="section"><div class="section__head"><h2 class="h2">Termo de adesão</h2><span class="section__note">versão ${esc(S.settings ? S.settings.partner_terms_version : '')}</span></div>
        <div class="terms-box prose">${partnerTermsHtml()}</div>
        <form class="form" id="claim" novalidate>
          <label class="check"><input type="checkbox" name="ok"><span>Li e aceito o termo de adesão em nome da empresa.</span></label>
          <div class="form__error" hidden></div>
          <button class="btn btn--primary btn--block" type="submit">Aceitar e entrar</button>
        </form></div>${footer()}`);
    const f = document.getElementById('claim');
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const err = f.querySelector('.form__error'); err.hidden = true;
      if (!f.ok.checked) return showErr(err, 'Marque a caixa para aceitar o termo.');
      const btn = f.querySelector('[type=submit]'); busy(btn, true, 'Confirmando…');
      const { data, error } = await sb.rpc('claim_partner_invite', { p_token: token, p_accept_terms: true });
      if (error) { busy(btn, false); if (/inválido|vencido|usado/i.test(error.message || '')) LS.del(K.invite); return showErr(err, friendly(error)); }
      LS.del(K.invite);
      S.panelPid = data;
      await reloadMyPartners();
      toast('Acesso liberado. Bem-vindo ao clube!', 'good');
      history.replaceState(null, '', SITE_URL + '#parceiro/visao/' + data);
      route();
    });
  }

  // ------------------------------------------------------------------ termos e privacidade
  const controller = () => esc((S.settings && S.settings.controller_name) || 'o titular do clube');
  const contactTxt = () => esc(fmtPhone(CFG.CONTACT_WHATSAPP || ''));
  const contactLink = () => { const w = waLink(CFG.CONTACT_WHATSAPP, `Olá! Quero falar sobre meus dados no ${CFG.CLUB_NAME}.`); return w ? `<a href="${esc(w)}" target="_blank" rel="noopener">WhatsApp ${contactTxt()}</a>` : `WhatsApp ${contactTxt()}`; };

  function partnerTermsHtml() {
    const v = S.settings ? esc(S.settings.partner_terms_version) : '';
    const floor = pctTxt(minPct());
    return `<p><b>Termo de adesão de parceiro${v ? ` · versão ${v}` : ''}.</b> Clube organizado por ${controller()}, em Sinop-MT ("clube"). Ao aceitar, a empresa ("parceiro") concorda com:</p>
      <h3>1. Promoções são do parceiro</h3><p>Descontos, cupons, preços, prazos e condições publicados na página são definidos e de responsabilidade exclusiva do parceiro. O clube só divulga e mede.</p>
      <h3>2. Promessa publicada é cumprida</h3><p>Toda promoção tem data de fim. O parceiro honra cada promoção publicada até essa data, inclusive se sair do clube antes dela. O desconto mínimo de membro é ${floor}%; o parceiro pode subir, nunca baixar.</p>
      <h3>3. A base de membros é do clube</h3><p>Os membros e seus dados pertencem ao clube. O parceiro não acessa, não copia e não exporta lista, nome completo, telefone ou e-mail de membros. Na validação ele vê só o primeiro nome, o número e se o membro está ativo, naquele instante. Os números da página (visualizações, cliques, descontos validados) são mostrados de forma agregada.</p>
      <h3>4. Regras iguais para todos</h3><p>Entrada, destaque e ordem na vitrine seguem as mesmas regras para todos os parceiros, inclusive as empresas do próprio titular do clube.</p>
      <h3>5. Taxa de manutenção futura</h3><p>Hoje não há cobrança. O clube poderá instituir uma taxa mensal de manutenção, com aviso prévio do valor. O parceiro escolhe aceitar ou sair, sem multa. Se não aceitar ou não pagar, a página é desativada e os dados da empresa ficam guardados.</p>
      <h3>6. Uso correto</h3><p>Links publicados precisam ser seguros (https) e verdadeiros. Toda alteração na página e nas ofertas fica registrada (quem, quando, antes e depois) e pode ser desfeita pelo clube. Clínicas de saúde não anunciam preço nem percentual e registram só que houve uso, sem procedimento.</p>
      <h3>7. Saída</h3><p>O parceiro pode sair quando quiser, avisando o clube, mantendo o item 2. O clube pode pausar a página em caso de descumprimento.</p>
      <p class="small muted">O aceite registra a versão, a data e hora, o documento da empresa e a conta que aceitou. Se o termo mudar, pediremos novo aceite.</p>`;
  }

  function viewTerms() {
    const v = S.settings ? esc(S.settings.member_terms_version) : '';
    render(`<div class="topbar">${back('home')}<span class="chip">Termos</span></div>
      <h1 class="h1" style="margin-top:12px">Termos de uso</h1>
      <div class="prose" style="margin-top:12px">
        <p class="small muted">Versão ${v || 'atual'}. Organizador do clube: ${controller()}, Sinop-MT.</p>
        <h3>1. O que é</h3><p>O ${esc(CFG.CLUB_NAME)} é um clube gratuito de benefícios. Empresas parceiras oferecem descontos a quem tem a carteirinha digital do clube.</p>
        <h3>2. Quem pode entrar</h3><p>Só maiores de 18 anos, com um cadastro por pessoa (WhatsApp e e-mail únicos). Crianças usam benefícios pela carteirinha do responsável, quando o parceiro oferecer.</p>
        <h3>3. Carteirinha</h3><p>A carteirinha é pessoal e intransferível. O QR muda a cada 30 segundos; print ou foto não valem. O parceiro pode conferir seu primeiro nome no momento da validação.</p>
        <h3>4. Descontos</h3><p>Cada desconto é oferecido e cumprido pelo parceiro, nas condições, prazos e limites mostrados na página dele. Promoções têm data de fim e podem ter limite de usos. O clube não vende produtos nem presta os serviços dos parceiros.</p>
        <h3>5. Se algo der errado</h3><p>Se um parceiro não der o desconto, use o botão "Avisar que um parceiro não deu o desconto" na carteirinha. O clube conversa com o parceiro.</p>
        <h3>6. Uso indevido</h3><p>Emprestar a carteirinha, criar contas falsas ou tentar fraudar validações leva ao bloqueio da conta.</p>
        <h3>7. Sair do clube</h3><p>Você pode pedir a exclusão a qualquer momento pelo ${contactLink()}. Seus dados pessoais são apagados e o histórico de usos fica anônimo, só para estatística.</p>
        <h3>8. Mudanças</h3><p>Se estes termos mudarem, avisaremos no site. Dúvidas: ${contactLink()}.</p>
        <p><a href="#privacidade">Política de privacidade</a> · <a href="#termo-parceiro">Termo de adesão de parceiros</a></p>
      </div>${footer()}`);
  }

  function viewPrivacy() {
    render(`<div class="topbar">${back('home')}<span class="chip">Privacidade</span></div>
      <h1 class="h1" style="margin-top:12px">Política de privacidade</h1>
      <div class="prose" style="margin-top:12px">
        <h3>Quem cuida dos seus dados</h3><p>O controlador dos dados é ${controller()}, organizador do ${esc(CFG.CLUB_NAME)}, em Sinop-MT. Contato para qualquer assunto de dados: ${contactLink()}.</p>
        <h3>O que coletamos</h3><ul>
          <li>Cadastro: nome, WhatsApp, e-mail, cidade, onde conheceu o clube, declaração de ter 18 anos ou mais, aceite dos termos (data e versão) e sua escolha de receber novidades.</li>
          <li>Usos do desconto: parceiro, oferta, valores do dia e data, registrados pelo parceiro na validação. Em clínicas de saúde, registramos só que houve uso, sem procedimento.</li>
          <li><b>Medição de cliques:</b> quando você abre a página de um parceiro ou toca em WhatsApp, Instagram, site, app, rota, cupom ou oferta, registramos o toque (no máximo um por dia de cada tipo), ligado ao seu cadastro se você estiver logado ou a um código anônimo guardado no seu aparelho.</li>
          <li><b>Pergunta de satisfação:</b> poderemos perguntar se você fechou negócio com um parceiro ("Sim / Não / Ainda não"). Responder é opcional.</li>
          <li>Avisos que você mandar sobre parceiros.</li>
        </ul>
        <h3>Para que usamos</h3><p>Manter sua carteirinha, validar descontos, evitar fraude e contas duplicadas, medir o resultado de cada parceiro (em números agregados), melhorar o clube e, só se você aceitar, mandar novidades pelo WhatsApp.</p>
        <h3>Com quem compartilhamos</h3><p>Seus dados <b>nunca</b> são vendidos nem entregues aos parceiros. Na validação, o parceiro vê apenas seu primeiro nome, seu número de membro e se a carteirinha está ativa, naquele instante; nada disso fica salvo para ele. Parceiros veem só números agregados (visualizações, cliques, descontos). Usamos fornecedores para hospedar o site e o banco de dados e para guardar cópias de segurança com acesso restrito.</p>
        <h3>Só maiores de 18</h3><p>O clube não aceita cadastro de menores de 18 anos e não coleta dados de crianças.</p>
        <h3>Por quanto tempo</h3><p>Enquanto sua conta existir. Se você pedir a exclusão, apagamos nome, telefone, e-mail e login; o histórico de usos fica anônimo. Cópias de segurança expiram em até 12 meses.</p>
        <h3>No seu aparelho</h3><p>Guardamos no navegador um código anônimo para a medição e, depois do login, a chave que gera o QR da carteirinha (para funcionar sem internet). Ao sair da conta, a chave é apagada.</p>
        <h3>Seus direitos (LGPD)</h3><p>Você pode pedir confirmação e acesso aos seus dados, correção, exclusão, portabilidade, informação sobre compartilhamento e retirar o consentimento para novidades a qualquer momento. Peça pelo ${contactLink()}. Você também pode reclamar à ANPD.</p>
        <p><a href="#termos">Termos de uso</a></p>
      </div>${footer()}`);
  }

  function viewPartnerTermsPage() {
    render(`<div class="topbar">${back('home')}<span class="chip">Parceiros</span></div>
      <h1 class="h1" style="margin-top:12px">Termo de adesão</h1>
      <div class="prose" style="margin-top:12px">${partnerTermsHtml()}</div>${footer()}`);
  }

  // ------------------------------------------------------------------ ações por clique (delegação)
  document.addEventListener('click', async e => {
    const tr = e.target.closest('[data-track]');
    if (tr) track(tr.dataset.partner, tr.dataset.track, tr.dataset.offer || null); // antes de o link abrir em outra aba
    const el = e.target.closest('[data-act]'); if (!el) return;
    const act = el.dataset.act;
    if (act === 'copy' || act === 'copy-text') {
      const text = act === 'copy' ? (document.getElementById(el.dataset.target) || {}).textContent : el.dataset.text;
      try { await navigator.clipboard.writeText(String(text || '').trim()); toast('Copiado.'); } catch (ex) { toast('Não deu para copiar. Selecione e copie manualmente.'); }
    } else if (act === 'signout') { e.preventDefault(); signOut(); }
    else if (act === 'flip') { e.preventDefault(); flipCard(); }
    else if (act === 'reload') { e.preventDefault(); S.catalogLoaded = false; route(); await loadCatalog(); route(); }
    else if (act === 'edit-me') openEditMe();
    else if (act === 'report') openReport();
    else if (act === 'login-return') { const h = location.hash.replace(/^#/, ''); if (/^v\/\d+\/[0-9a-f]{8}$/i.test(h)) LS.set(K.back, h); }
    else if (act === 'scan-start') startScanner();
    else if (act === 'scan-stop') { stopScanner(); route(); }
    else if (act === 'offer-new') openOfferForm(null);
    else if (act === 'offer-edit') openOfferForm((S.ownOffers || []).find(o => o.id === el.dataset.id));
    else if (act === 'offer-toggle') {
      const o = (S.ownOffers || []).find(x => x.id === el.dataset.id); if (!o) return;
      if (!o.active && new Date(o.ends_at) <= new Date()) return toast('Oferta vencida: edite a data de fim para reativar.', 'bad');
      const { error } = await sb.from('offers').update({ active: !o.active }).eq('id', o.id);
      if (error) return toast(friendly(error), 'bad');
      await loadCatalog(); toast(o.active ? 'Oferta pausada.' : 'Oferta ativada.', 'good'); route();
    } else if (act === 'offer-del') {
      const o = (S.ownOffers || []).find(x => x.id === el.dataset.id); if (!o) return;
      if (!confirm(`Excluir a oferta "${o.name}"? Os usos já registrados continuam no histórico.`)) return;
      const { error } = await sb.from('offers').delete().eq('id', o.id);
      if (error) return toast(friendly(error), 'bad');
      await loadCatalog(); toast('Oferta excluída.', 'good'); route();
    }
  });

  // ------------------------------------------------------------------ partida
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
  }
  if (!sb) { S.catalogLoaded = true; S.authReady = true; S.started = true; window.addEventListener('hashchange', route); route(); return; }
  loadCatalog().then(() => { const b = document.getElementById('brand-sub'); if (b && CFG.CITY_LABEL) b.textContent = CFG.CITY_LABEL; start(); });
  sb.auth.onAuthStateChange((event, session) => { setTimeout(() => { onAuth(event, session).catch(() => {}); }, 0); });
})();
