/* Cópia de agrega-hub/public/novidades.js (o original fica no Hub, que também guarda as notícias). Ao mudar lá, copie para cá. */
/* Agrega · tela de novidades após o login.
   Usado pelo Hub, pelo Agrega Construtoras (ERP) e pelo Agrega Incorporadoras.
   Uso em outro app, depois que o usuário entrou:
     <script src="https://hub.agregaerp.com.br/novidades.js" defer></script>
     AgregaNovidades.iniciar({ app: 'erp', org: 'Nome ou id da empresa', admin: true, nome: 'Leo' })
   ou, sem código: <script src=".../novidades.js" data-app="erp" data-org="..." data-admin="1" data-nome="Leo" defer></script>
   Se o app tiver uma cópia deste arquivo (política de conteúdo só com 'self'), passe base: 'https://hub.agregaerp.com.br'.
   AgregaNovidades.abrir() reabre a tela (botão "Novidades" no app). */
(function () {
  if (window.AgregaNovidades) return;
  const SCRIPT = document.currentScript;
  const BASE = SCRIPT ? new URL(SCRIPT.src, location.href).origin : location.origin;
  const SEG = 8000;
  let cfg = null, dados = null, el = null, idx = 0, timer = null, pausado = false;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const get = (k, s = localStorage) => { try { return s.getItem(k); } catch { return null; } };
  const set = (k, v, s = localStorage) => { try { s.setItem(k, v); } catch { /* modo privado */ } };
  const chave = () => `agrega.novidades.${cfg.app}.${cfg.usuario || cfg.nome || ''}`;
  const simbolo = (c, fg = '#fff') => `<svg viewBox="0 0 34 30" aria-hidden="true"><circle cx="9" cy="19" r="8" fill="${c}"/><circle cx="19" cy="8" r="6" fill="${fg}"/><circle cx="20" cy="22" r="7" fill="${fg}"/><circle cx="29" cy="13" r="3.5" fill="${c}"/></svg>`;
  const ROT = { novidade: 'Novidade', aviso: 'Aviso', publicidade: 'Publicidade', produto: 'Produto Agrega', blog: 'Do blog' };
  const EMO = { novidade: '✨', aviso: '📌', publicidade: '📣', blog: '📰' };
  const fdia = s => (s ? s.split('-').reverse().join('/') : '');

  function css() {
    if (document.getElementById('agn-css')) return;
    if (!document.querySelector('link[href*="fonts.googleapis.com"][href*="Montserrat"]')) {
      const f = document.createElement('link'); f.rel = 'stylesheet';
      f.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Montserrat:wght@700;800&display=swap';
      document.head.appendChild(f);
    }
    const s = document.createElement('style'); s.id = 'agn-css';
    s.textContent = `
.agn{position:fixed;inset:0;z-index:2147483000;overflow:auto;background:#F4F5F7;color:#1F2328;font:15px/1.55 Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased;color-scheme:light}
.agn *{box-sizing:border-box}.agn a{color:inherit}
.agn-hd{position:sticky;top:0;z-index:2;height:68px;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 max(16px,3vw);background:#fff;border-bottom:1px solid #E5E7EB}
.agn-hd.esc{background:#1F2328;border-color:#1F2328;color:#fff}
.agn-lg{display:flex;align-items:center;gap:10px;font-family:Montserrat,Inter,sans-serif;font-weight:800;font-size:22px;letter-spacing:-.02em;white-space:nowrap}
.agn-lg svg{width:34px;height:30px;flex:none}.agn-lg i{font-style:normal;font-weight:500;color:var(--agn-d)}
.agn-go{display:inline-flex;align-items:center;gap:8px;border:0;border-radius:999px;background:var(--agn-c);color:#fff;font:600 15px Inter,sans-serif;padding:11px 20px;cursor:pointer;white-space:nowrap}
.agn-go:hover{filter:brightness(1.08)}.agn-go:focus-visible,.agn button:focus-visible,.agn a:focus-visible{outline:3px solid color-mix(in srgb,var(--agn-c) 55%,transparent);outline-offset:2px}
.agn-w{max-width:1240px;margin:0 auto;padding:30px max(16px,3vw) 40px}
.agn-oi{color:#6B7280}.agn-h1{font-family:Montserrat,Inter,sans-serif;font-weight:800;font-size:clamp(26px,3vw,34px);letter-spacing:-.02em;margin:2px 0 22px;line-height:1.15}
.agn-urg{display:flex;gap:12px;align-items:flex-start;background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;border-radius:14px;padding:13px 18px;margin-bottom:12px}
.agn-urg b{font-weight:700}.agn-urg a{font-weight:600;white-space:nowrap}
.agn-car{position:relative}
.agn-sl{display:none;grid-template-columns:1.1fr 1fr;min-height:400px;background:#fff;border:1px solid #E5E7EB;border-radius:22px;overflow:hidden}
.agn-sl.on{display:grid;animation:agnIn .45s ease}
@keyframes agnIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.agn-im{background:#EEF0F3 center top/cover no-repeat;min-height:260px;display:flex;align-items:center;justify-content:center;font-size:84px}
.agn-tx{padding:clamp(24px,3.4vw,44px);display:flex;flex-direction:column;justify-content:center;align-items:flex-start}
.agn-pl{display:inline-block;font-size:12.5px;font-weight:600;padding:4px 11px;border-radius:999px;margin-bottom:12px;background:#F3F4F6;color:#374151}
.agn-pl.novidade{background:#E7F6EE;color:#15803D}.agn-pl.aviso{background:#FEF3C7;color:#92400E}.agn-pl.publicidade{background:#E8F0FB;color:#1F5FAD}
.agn-tx h2{font-family:Montserrat,Inter,sans-serif;font-weight:800;font-size:clamp(22px,2.4vw,31px);line-height:1.2;letter-spacing:-.015em;margin:0 0 12px}
.agn-tx p{margin:0;font-size:16px;line-height:1.6;color:#4B5563;white-space:pre-line}
.agn-bt{display:inline-flex;align-items:center;gap:6px;margin-top:22px;border-radius:12px;padding:12px 22px;color:#fff;font-weight:600;text-decoration:none;background:var(--agn-c)}
.agn .agn-bt{color:#fff}.agn-bt:hover{filter:brightness(1.08)}.agn-dt{font-size:13px;color:#9CA3AF;margin-top:14px}
.agn-sl.prod{background:#15181C;border-color:#15181C;grid-template-columns:1fr 1.1fr}
.agn-sl.prod h2{color:#fff}.agn-sl.prod p{color:#C9CED6}.agn-sl.prod .agn-dt{color:#8B929C}
.agn-sl.prod .agn-im{order:2;background:radial-gradient(circle at 60% 40%,var(--p) 0,transparent 62%) #15181C;opacity:1}
.agn-sl.prod .agn-im .agn-ic{width:180px;height:180px;border-radius:44px;box-shadow:0 20px 60px rgba(0,0,0,.45)}
.agn-ic{display:inline-flex;align-items:center;justify-content:center;background:#1F2328;border:1px solid rgba(255,255,255,.12);border-radius:13px;width:52px;height:52px;flex:none}
.agn-ic svg{width:62%;height:62%}.agn-pn{display:flex;align-items:center;gap:14px;margin-bottom:18px;font-family:Montserrat,Inter,sans-serif;font-weight:700;font-size:20px;color:#fff}
.agn-nav{display:flex;align-items:center;justify-content:center;gap:14px;margin-top:16px;flex-wrap:wrap}
.agn-ar{width:38px;height:38px;border-radius:50%;background:#fff;border:1px solid #E5E7EB;font-size:20px;line-height:1;cursor:pointer;color:#1F2328}
.agn-ds{display:flex;gap:16px;flex-wrap:wrap;justify-content:center}
.agn-d{display:inline-flex;align-items:center;gap:7px;background:none;border:0;padding:4px 2px;font:13px Inter,sans-serif;color:#9CA3AF;cursor:pointer}
.agn-d i{width:9px;height:9px;border-radius:5px;background:#D1D5DB;transition:width .25s}
.agn-d.on{color:#1F2328;font-weight:600}.agn-d.on i{width:28px;background:var(--agn-c)}
.agn-sec{display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap;margin:36px 0 14px}
.agn-sec h3{font-family:Montserrat,Inter,sans-serif;font-weight:700;font-size:19px;margin:0}.agn-sec a{color:var(--agn-c);font-weight:600;font-size:14px;text-decoration:none}
.agn-gr{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}
.agn-cd{display:flex;flex-direction:column;background:#fff;border:1px solid #E5E7EB;border-radius:16px;padding:20px 22px;text-decoration:none;transition:transform .15s,box-shadow .15s}
.agn-ci{display:block;margin:-20px -22px 14px;height:150px;border-radius:16px 16px 0 0;background:#E5E7EB center/cover}
.agn-cd:hover{transform:translateY(-2px);box-shadow:0 10px 30px rgba(0,0,0,.07)}
.agn-cd h4{font-size:17px;line-height:1.35;margin:0 0 6px}.agn-cd p{font-size:14px;color:#6B7280;margin:0 0 12px;line-height:1.5}
.agn-cd span:last-child{margin-top:auto;font-weight:600;font-size:14px;color:var(--agn-c)}
.agn-ft{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;margin-top:28px;padding:16px 20px;background:#fff;border:1px solid #E5E7EB;border-radius:14px}
.agn-ck{display:flex;align-items:center;gap:10px;cursor:pointer;font-size:15px}.agn-ck input{width:19px;height:19px;accent-color:var(--agn-c);margin:0}
@media (max-width:820px){
 .agn-hd{height:60px}.agn-lg{font-size:18px}.agn-lg svg{width:28px}.agn-hd .agn-go{padding:9px 14px;font-size:13.5px}
 .agn-sl,.agn-sl.prod{grid-template-columns:1fr;min-height:0}.agn-sl .agn-im{min-height:170px;order:-1!important;font-size:60px}
 .agn-sl.prod .agn-im .agn-ic{width:104px;height:104px;border-radius:26px}
 .agn-d{font-size:0;gap:0}.agn-ds{gap:8px}.agn-gr{grid-template-columns:1fr;gap:12px}
 .agn-ft{flex-direction:column;align-items:stretch}.agn-ft .agn-go{justify-content:center}
}
@media (prefers-reduced-motion:reduce){.agn-sl.on{animation:none}}`;
    document.head.appendChild(s);
  }

  function slide(x, i) {
    if (x.tipo === 'produto') {
      return `<section class="agn-sl prod" data-i="${i}" style="--p:${esc(x.cor)}66" aria-roledescription="slide" aria-label="${esc(x.nome)}">
<div class="agn-tx"><div class="agn-pn"><span class="agn-ic">${simbolo(esc(x.cor))}</span>${esc(x.nome)}</div><span class="agn-pl" style="background:${esc(x.cor)}33;color:#fff">${ROT.produto}</span>
<h2>${esc(x.titulo)}</h2><p>${esc(x.texto)}</p><a class="agn-bt" style="background:${esc(x.cor)}" href="${esc(x.link)}" target="_blank" rel="noopener">Conhecer no site ↗</a><div class="agn-dt">${esc(dados.site.replace(/^https?:\/\//, ''))}</div></div>
<div class="agn-im"><span class="agn-ic">${simbolo(esc(x.cor))}</span></div></section>`;
    }
    const img = x.img ? ` style="background-image:url('${esc(x.img)}')"` : '';
    return `<section class="agn-sl" data-i="${i}" aria-roledescription="slide" aria-label="${esc(x.titulo)}">
<div class="agn-im"${img}>${x.img ? '' : EMO[x.tipo] || '✨'}</div>
<div class="agn-tx"><span class="agn-pl ${esc(x.tipo)}">${ROT[x.tipo] || 'Novidade'}</span><h2>${esc(x.titulo)}</h2>${x.texto ? `<p>${esc(x.texto)}</p>` : ''}
${x.botaoLink ? `<a class="agn-bt" href="${esc(x.botaoLink)}" target="_blank" rel="noopener">${esc(x.botaoTexto || 'Saiba mais')} ↗</a>` : ''}${x.tipo === 'blog' ? (x.credito ? `<div class="agn-dt">Foto: ${esc(x.credito)}</div>` : '') : `<div class="agn-dt">Publicado em ${esc(fdia(x.inicio))}</div>`}</div></section>`;
  }

  function montar() {
    const a = dados.app, r = dados.rodizio, escuro = a.id === 'hub';
    const nomeProd = a.nome.replace(/^Agrega\s+/i, '').toLowerCase();
    el = document.createElement('div');
    el.className = 'agn'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Novidades e avisos');
    el.style.setProperty('--agn-c', a.cor); el.style.setProperty('--agn-d', escuro ? '#5FD39A' : a.destaque);
    const primeiro = (cfg.nome || '').split(/\s+/)[0];
    const h = new Date(Date.now()).getHours(), saud = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
    el.innerHTML = `<header class="agn-hd${escuro ? ' esc' : ''}"><div class="agn-lg">${simbolo(a.destaque, escuro ? '#fff' : '#1F2328')}<span>agrega <i>${esc(nomeProd)}</i></span></div><button class="agn-go" data-x>${esc(a.voltar)} →</button></header>
<div class="agn-w"><div class="agn-oi">${saud}${primeiro ? ', ' + esc(primeiro) : ''}</div><div class="agn-h1">Novidades e avisos</div>
${dados.urgentes.map(u => `<div class="agn-urg" role="alert"><span aria-hidden="true">⚠️</span><span><b>Urgente:</b> ${esc(u.titulo)}${u.texto ? '. ' + esc(u.texto) : ''}${u.botaoLink ? ` <a href="${esc(u.botaoLink)}" target="_blank" rel="noopener">${esc(u.botaoTexto || 'Saiba mais')} ↗</a>` : ''}</span></div>`).join('')}
${r.length ? `<div class="agn-car" aria-roledescription="carrossel" aria-label="Destaques">${r.map(slide).join('')}</div>
<div class="agn-nav"><button class="agn-ar" data-p aria-label="Anterior">‹</button><div class="agn-ds">${r.map((x, i) => `<button class="agn-d" data-d="${i}" aria-label="${esc(x.tipo === 'produto' ? x.nome : x.titulo)}"><i></i>${esc(x.tipo === 'produto' ? x.nome.replace(/^Agrega\s+/i, '') : ROT[x.tipo] || 'Notícia')}</button>`).join('')}</div><button class="agn-ar" data-n aria-label="Próximo">›</button></div>` : ''}
${dados.blog.length ? `<div class="agn-sec"><h3>Do blog da Agrega</h3><a href="${esc(dados.site)}/blog" target="_blank" rel="noopener">Ver todos os artigos ↗</a></div>
<div class="agn-gr">${dados.blog.map(p => `<a class="agn-cd" href="${esc(p.url)}" target="_blank" rel="noopener">${p.imagem ? `<span class="agn-ci" style="background-image:url('${esc(p.imagem)}')" role="img" aria-label="${esc(p.titulo)}"></span>` : ''}<span class="agn-pl">${esc(p.categoria || 'Blog Agrega')}</span><h4>${esc(p.titulo)}</h4><p>${esc(p.resumo)}</p><span>Ler no site ↗</span></a>`).join('')}</div>` : ''}
<div class="agn-ft"><label class="agn-ck"><input type="checkbox" data-ck${get(chave()) === dados.assinatura ? ' checked' : ''}>Não mostrar esta tela de novo até a próxima novidade</label><button class="agn-go" data-x>${esc(a.voltar)} →</button></div></div>`;
    document.body.appendChild(el);
    document.documentElement.style.overflow = 'hidden';
    el.addEventListener('click', e => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.hasAttribute('data-x')) fechar();
      else if (t.hasAttribute('data-p')) ir(idx - 1, true);
      else if (t.hasAttribute('data-n')) ir(idx + 1, true);
      else if (t.dataset.d) ir(Number(t.dataset.d), true);
    });
    const car = el.querySelector('.agn-car');
    if (car) {
      car.addEventListener('mouseenter', () => { pausado = true; });
      car.addEventListener('mouseleave', () => { pausado = false; });
      car.addEventListener('focusin', () => { pausado = true; });
      car.addEventListener('focusout', () => { pausado = false; });
    }
    document.addEventListener('keydown', tecla);
    ir(0);
    const reduz = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (r.length > 1 && !reduz) timer = setInterval(() => { if (!pausado && !document.hidden) ir(idx + 1); }, SEG);
    el.querySelector('.agn-go').focus({ preventScroll: true, focusVisible: false });
  }
  function ir(i, manual) {
    const n = dados.rodizio.length; if (!n || !el) return;
    idx = (i + n) % n;
    el.querySelectorAll('.agn-sl').forEach(s => s.classList.toggle('on', Number(s.dataset.i) === idx));
    el.querySelectorAll('.agn-d').forEach(d => { const on = Number(d.dataset.d) === idx; d.classList.toggle('on', on); d.setAttribute('aria-current', on ? 'true' : 'false'); });
    if (manual && timer) { clearInterval(timer); timer = setInterval(() => { if (!pausado && !document.hidden) ir(idx + 1); }, SEG); }
  }
  function tecla(e) {
    if (!el) return;
    if (e.key === 'Escape') fechar();
    else if (e.key === 'ArrowRight' && !/input|textarea/i.test(e.target.tagName)) ir(idx + 1, true);
    else if (e.key === 'ArrowLeft' && !/input|textarea/i.test(e.target.tagName)) ir(idx - 1, true);
  }
  function fechar() {
    if (!el) return;
    const ck = el.querySelector('[data-ck]');
    if (ck?.checked) set(chave(), dados.assinatura); else if (ck) { try { localStorage.removeItem(chave()); } catch { /* */ } }
    clearInterval(timer); timer = null;
    document.removeEventListener('keydown', tecla);
    el.remove(); el = null;
    document.documentElement.style.overflow = '';
    if (typeof cfg.aoFechar === 'function') cfg.aoFechar();
  }

  async function carregar() {
    const u = new URL('/api/novidades', cfg.base || BASE);
    u.searchParams.set('app', cfg.app);
    if (cfg.org) u.searchParams.set('org', cfg.org);
    if (cfg.admin) u.searchParams.set('admin', '1');
    const r = await fetch(u, { credentials: 'omit' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    dados = await r.json();
    return dados;
  }

  /** Mostra a tela após o login, se houver novidade que o usuário ainda não dispensou. */
  async function iniciar(opcoes = {}) {
    cfg = { app: 'hub', ...cfg, ...opcoes };
    const sessao = `agrega.novidades.vista.${cfg.app}`;
    if (!opcoes.forcar && get(sessao, sessionStorage)) return false;
    try { await carregar(); } catch { return false; }
    if (!opcoes.forcar) {
      if (!dados.temNovidade) return false;
      if (!dados.urgentes.length && get(chave()) === dados.assinatura) return false;
      set(sessao, '1', sessionStorage);
    }
    css(); if (!el) montar();
    return true;
  }
  /** Reabre a tela (botão Novidades no app). */
  const abrir = (opcoes = {}) => iniciar({ ...opcoes, forcar: true });
  window.AgregaNovidades = { iniciar, abrir, fechar };

  const d = SCRIPT?.dataset;
  if (d?.app) {
    const go = () => iniciar({ app: d.app, org: d.org || '', admin: d.admin === '1' || d.admin === 'true', nome: d.nome || '', usuario: d.usuario || '' });
    document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', go) : go();
  }
})();
