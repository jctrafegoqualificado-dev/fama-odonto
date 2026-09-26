# Teste de trackeamento das landing pages

Script que abre cada LP da Fama Odonto num navegador real (visão de celular), com UTMs, `gclid` e `fbclid` de teste, e confere:

- **Obrigatórios (❌ se faltar):** GTM carregando, GA4 `page_view`, Pixel do Meta `PageView`, evento de conversão disparando no clique do WhatsApp.
- **Avisos (⚠️):** tag do Google Ads, link de Política de Privacidade, cookies `_gcl_aw` (gclid) e `_fbc` (fbclid), página sem CTA/formulário.

## Como rodar

```bash
npm i playwright && npx playwright install chromium
node tracking-test/testar-trackeamento.mjs                       # LPs padrão
node tracking-test/testar-trackeamento.mjs https://famaodonto.com.br/implante-dentario/
```

LPs padrão: `/`, `/implantes-curitiba/`, `/proteses-curitiba/`, `/lentes-curitiba/`, `/harmonizacao-curitiba/`.
O script sai com código 1 se alguma LP falhar em item obrigatório.
