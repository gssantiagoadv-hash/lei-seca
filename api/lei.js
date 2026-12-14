const cheerio = require('cheerio');
const catalog = require('../catalog.json');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  const law = catalog.find(x => x.id === req.query.id);

  if (!law) {
    return res.status(404).json({
      error: 'Norma não cadastrada'
    });
  }

  let etapa = 'Conexão com a fonte oficial';

  try {
    const r = await fetch(law.url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
      headers: {
        'User-Agent': 'Mozilla/5.0',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'pt-BR,pt;q=0.9'
      }
    });

    if (!r.ok) {
      throw new Error('HTTP ' + r.status);
    }

    const hosts = [
      'www.planalto.gov.br',
      'planalto.gov.br',
      'legis.ac.gov.br',
      'www.legis.ac.gov.br'
    ];

    if (!hosts.includes(new URL(r.url).hostname)) {
      throw new Error('Redirecionamento para fonte não autorizada');
    }

    etapa = 'Decodificação do texto';

    const bytes = await r.arrayBuffer();
    const head = new TextDecoder('windows-1252')
      .decode(bytes.slice(0, 8192));

    const ct = r.headers.get('content-type') || '';
    const utf = /utf-8/i.test(ct) ||
      /charset[^>]{0,30}utf-8/i.test(head);

    const html = new TextDecoder(
      utf ? 'utf-8' : 'windows-1252'
    ).decode(bytes);

    etapa = 'Extração do conteúdo legislativo';

    const $ = cheerio.load(html);

    $('script,style,nav,footer,strike,s,del,noscript').remove();

    $('[style]').each((_, el) => {
      if (/line-through/i.test($(el).attr('style') || '')) {
        $(el).remove();
      }
    });

    $('br').replaceWith('\n');

    let lines = [];

    $('p,h1,h2,h3,h4,li,td,div').each((_, el) => {
      const item = $(el);

      if (item.find('p,h1,h2,h3,h4,li,td,div').length) {
        return;
      }

      const text = item.text()
        .replace(/\u00a0/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .trim();

      if (text) lines.push(text);
    });

    etapa = 'Identificação dos artigos';

    const pattern = /^Art(?:igo)?\.?\s*1\s*[º°oª.]?(?=\s|$|[-–—:])/i;

    let start = lines.findIndex(t => pattern.test(t));

    if (start < 0) {
      lines = $('body').text()
        .split(/\r?\n/)
        .map(t => t.trim())
        .filter(Boolean);

      start = lines.findIndex(t => pattern.test(t));
    }

    if (start < 0) {
      throw new Error('Primeiro artigo não localizado');
    }

    const raw = lines.slice(start).join('\n');

    if (raw.length < 300) {
      throw new Error('Conteúdo insuficiente');
    }

    return res.status(200).json({
      raw,
      source: law.url,
      updatedAt: new Date().toISOString(),
      warning: 'Extração automática. Confira a integridade e a redação oficial.'
    });

  } catch (e) {
    console.error(etapa, e.message);

    return res.status(502).json({
      error: 'Não foi possível extrair a norma.',
      etapa,
      detalhe: e.message,
      source: law.url
    });
  }
};
