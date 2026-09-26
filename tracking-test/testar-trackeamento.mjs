// Teste automatizado de trackeamento das landing pages da Fama Odonto.
//
// Para cada LP: abre a página num Chromium real, registra as requisições de
// rastreamento (GTM, GA4, Google Ads, Pixel do Meta), clica no primeiro CTA de
// WhatsApp e confere se algum evento de conversão foi disparado no clique.
//
// Uso:
//   npm i playwright            (se ainda não tiver)
//   node tracking-test/testar-trackeamento.mjs
//   node tracking-test/testar-trackeamento.mjs https://famaodonto.com.br/outra-lp/
//
// Sai com código 1 se alguma LP falhar em um item obrigatório.

import { chromium } from 'playwright';

const BASE = 'https://famaodonto.com.br';
const LPS = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
      `${BASE}/`,
      `${BASE}/implantes-curitiba/`,
      `${BASE}/proteses-curitiba/`,
      `${BASE}/lentes-curitiba/`,
      `${BASE}/harmonizacao-curitiba/`,
    ];

// UTMs e gclid/fbclid de teste, para conferir se a página preserva os parâmetros.
const TEST_QS = 'utm_source=teste&utm_medium=cpc&utm_campaign=teste-trackeamento&gclid=TESTE123&fbclid=TESTE456';

function classify(url) {
  const u = new URL(url);
  const p = u.searchParams;
  if (u.hostname === 'www.googletagmanager.com' && u.pathname === '/gtm.js') return { tag: 'GTM', id: p.get('id') };
  if (u.hostname === 'www.googletagmanager.com' && u.pathname === '/gtag/js') return { tag: 'gtag.js', id: p.get('id') };
  if (/google-analytics\.com$|analytics\.google\.com$/.test(u.hostname) && u.pathname.endsWith('/collect') && p.get('tid')?.startsWith('G-'))
    return { tag: 'GA4', id: p.get('tid'), event: p.get('en') };
  if (/googleadservices\.com$|googleads\.g\.doubleclick\.net$|google\.com(\.br)?$/.test(u.hostname) && /\/pagead\/(viewthroughconversion|conversion)\//.test(u.pathname)) {
    const m = u.pathname.match(/conversion\/(\d+)/);
    return { tag: 'Google Ads', id: m ? `AW-${m[1]}` : null, event: p.get('label') || (u.pathname.includes('viewthrough') ? 'remarketing' : 'conversion') };
  }
  if (u.hostname === 'connect.facebook.net' && /fbevents\.js/.test(u.pathname)) return { tag: 'Meta pixel script' };
  if (u.hostname === 'www.facebook.com' && u.pathname === '/tr/') return { tag: 'Meta Pixel', id: p.get('id'), event: p.get('ev') };
  if (u.hostname.endsWith('clarity.ms')) return { tag: 'Clarity' };
  return null;
}

async function testLP(browser, url) {
  const ctx = await browser.newContext({ locale: 'pt-BR', viewport: { width: 390, height: 844 }, isMobile: true });
  const page = await ctx.newPage();
  const hits = [];
  const onReq = (req) => {
    try { const c = classify(req.url()); if (c) hits.push({ ...c, phase }); } catch {}
    // GA4 também manda eventos em lote no corpo do POST.
    if (req.method() === 'POST' && req.url().includes('/g/collect')) {
      for (const line of (req.postData() || '').split('\n')) {
        const en = new URLSearchParams(line).get('en');
        if (en) hits.push({ tag: 'GA4', id: new URL(req.url()).searchParams.get('tid'), event: en, phase });
      }
    }
  };
  let phase = 'carregamento';
  page.on('request', onReq);

  const result = { url, status: null, problemas: [], avisos: [], hits };
  const sep = url.includes('?') ? '&' : '?';
  try {
    const resp = await page.goto(`${url}${sep}${TEST_QS}`, { waitUntil: 'load', timeout: 45000 });
    result.status = resp?.status();
    await page.waitForTimeout(5000);
  } catch (e) {
    result.problemas.push(`Página não carregou: ${e.message.split('\n')[0]}`);
    await ctx.close();
    return result;
  }
  if (result.status >= 400) result.problemas.push(`HTTP ${result.status} (a LP existe?)`);

  // O que a página expõe no window.
  const env = await page.evaluate(() => ({
    dataLayer: Array.isArray(window.dataLayer) ? window.dataLayer.map((e) => e?.event || (e && e[0]) || null).filter(Boolean) : null,
    fbq: typeof window.fbq === 'function',
    gtag: typeof window.gtag === 'function',
    whats: [...document.querySelectorAll('a[href*="wa.me"], a[href*="whatsapp.com"]')].map((a) => a.href),
    forms: document.querySelectorAll('form').length,
    privacidade: [...document.querySelectorAll('a')].some((a) => /privacidade|privacy/i.test(a.textContent + a.href)),
    cookies: document.cookie,
  }));
  result.env = env;

  // Clica no primeiro CTA de WhatsApp sem sair da página, para capturar o evento de clique.
  if (env.whats.length) {
    phase = 'clique WhatsApp';
    await ctx.route(/wa\.me|whatsapp\.com/, (r) => r.abort());
    const before = hits.length;
    await page.locator('a[href*="wa.me"], a[href*="whatsapp.com"]').first().click({ timeout: 5000, noWaitAfter: true }).catch(() => {});
    await page.waitForTimeout(3000);
    result.eventosNoClique = hits.slice(before).filter((h) => h.event && !['page_view', 'PageView', 'remarketing'].includes(h.event));
  }

  // Verificações.
  const has = (tag) => hits.some((h) => h.tag === tag);
  if (!has('GTM')) result.problemas.push('GTM não carregou');
  if (!hits.some((h) => h.tag === 'GA4' && h.event === 'page_view')) result.problemas.push('GA4 page_view não disparou');
  if (!hits.some((h) => h.tag === 'Meta Pixel' && h.event === 'PageView')) result.problemas.push('Pixel do Meta PageView não disparou');
  if (!has('Google Ads')) result.avisos.push('Nenhuma tag do Google Ads (remarketing/conversão) no carregamento');
  if (!env.whats.length && !env.forms) result.avisos.push('Nenhum CTA de WhatsApp nem formulário encontrado');
  if (env.whats.length && !result.eventosNoClique?.length) result.problemas.push('Clique no WhatsApp não disparou nenhum evento de conversão (GA4/Ads/Meta)');
  if (!env.privacidade) result.avisos.push('Sem link de Política de Privacidade (LGPD / políticas de anúncios)');
  if (!/_gcl_aw=/.test(env.cookies)) result.avisos.push('Cookie _gcl_aw não gravado com gclid (conversion linker ausente ou consentimento bloqueando)');
  if (!/_fbc=/.test(env.cookies)) result.avisos.push('Cookie _fbc não gravado com fbclid');

  await ctx.close();
  return result;
}

const browser = await chromium.launch();
let falhou = false;
for (const url of LPS) {
  const r = await testLP(browser, url);
  const ids = [...new Set(r.hits.filter((h) => h.id).map((h) => `${h.tag}: ${h.id}`))];
  const eventos = [...new Set(r.hits.filter((h) => h.event).map((h) => `${h.tag} ${h.event} (${h.phase})`))];
  console.log(`\n=== ${r.url}  [HTTP ${r.status ?? '-'}]`);
  console.log('IDs encontrados:', ids.length ? ids.join(' | ') : 'nenhum');
  console.log('Eventos:', eventos.length ? '\n  - ' + eventos.join('\n  - ') : 'nenhum');
  if (r.env) console.log(`CTAs WhatsApp: ${r.env.whats.length} | Formulários: ${r.env.forms} | dataLayer: ${r.env.dataLayer ? r.env.dataLayer.join(', ') || '(vazio)' : 'inexistente'}`);
  for (const p of r.problemas) console.log('  ❌', p);
  for (const a of r.avisos) console.log('  ⚠️ ', a);
  if (!r.problemas.length) console.log('  ✅ Itens obrigatórios OK');
  if (r.problemas.length) falhou = true;
}
await browser.close();
process.exit(falhou ? 1 : 0);
