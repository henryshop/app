// Ponte segura entre o app Vendas e a IA (Gemini).
// A chave NUNCA fica no index.html: ela vem da variável de ambiente GEMINI_API_KEY (configurada no Netlify).
exports.handler = async function (event) {
  var H = { 'Content-Type': 'application/json' };
  var out = function (code, obj) { return { statusCode: code, headers: H, body: JSON.stringify(obj) }; };
  if (event.httpMethod !== 'POST') return out(405, { error: 'method' });

  var hd = event.headers || {}, origin = hd.origin || '', host = hd.host || '';
  if (origin && host && origin.indexOf(host) === -1) return out(403, { error: 'origin' });

  var key = process.env.GEMINI_API_KEY;
  if (!key) return out(500, { error: 'no_key' });

  var body;
  try { body = JSON.parse(event.body || '{}'); } catch (e) { return out(400, { error: 'bad_request' }); }
  var clip = function (s, n) { return String(s == null ? '' : s).slice(0, n); };

  var msgs = (Array.isArray(body.messages) ? body.messages : []).slice(-16)
    .map(function (m) { return { role: m && m.r === 'u' ? 'user' : 'model', text: clip(m && m.t, 1500) }; })
    .filter(function (m) { return m.text; });
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  var contents = [];
  msgs.forEach(function (m) {
    var l = contents[contents.length - 1];
    if (l && l.role === m.role) l.parts[0].text += '\n' + m.text;
    else contents.push({ role: m.role, parts: [{ text: m.text }] });
  });
  if (!contents.length) return out(400, { error: 'empty' });

  var name = clip(body.name, 30) || 'Assistente';
  var persona = clip(body.persona, 600) || 'Seja prestativo e direto.';
  var callMe = clip(body.callMe, 30) || 'chefe';
  var system =
    'Você é ' + name + ', assistente pessoal do dono do aplicativo "Vendas" (controle de compras e vendas para revenda). ' +
    'Responda em português do Brasil, de forma curta e clara (a tela é de celular), em texto simples. ' +
    'Ao falar das vendas, use SOMENTE os números do CONTEXTO abaixo; se faltar informação, diga que não sabe. Não invente valores. ' +
    'Você também pode conversar sobre outros assuntos. ' +
    'Chame o usuário de "' + callMe + '" (é assim que ele quer ser chamado). ' +
    'Personalidade: ' + persona + '\n\nCONTEXTO ATUAL DO APLICATIVO:\n' + clip(body.context, 6000);

  var model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  try {
    var r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: contents,
        generationConfig: { temperature: 0.7, maxOutputTokens: 1500 }
      })
    });
    if (r.status === 429) return out(429, { error: 'rate' });
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok) { console.error('Gemini status', r.status); return out(502, { error: 'upstream', status: r.status }); }
    var parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
    var reply = parts.filter(function (p) { return p.text && !p.thought; }).map(function (p) { return p.text; }).join('').trim();
    if (!reply) return out(502, { error: 'empty_reply' });
    return out(200, { reply: reply });
  } catch (e) {
    console.error('Gemini fetch error');
    return out(502, { error: 'network' });
  }
};
