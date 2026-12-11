/**
 * Cliente Gemini para hospedagem estática (GitHub Pages).
 * Não contém chaves padrão: a chave é informada pelo usuário no navegador.
 */
const CONFIG_URL = new URL('../../../gemini/gemini_configs.json', import.meta.url);
let configPromise;

function abortError() {
  return new DOMException('Operação cancelada.', 'AbortError');
}
function ensureNotAborted(signal) {
  if (signal?.aborted) throw abortError();
}
function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    ensureNotAborted(signal);
    const timer = setTimeout(done, ms);
    function done() { signal?.removeEventListener('abort', cancelled); resolve(); }
    function cancelled() { clearTimeout(timer); signal?.removeEventListener('abort', cancelled); reject(abortError()); }
    signal?.addEventListener('abort', cancelled, { once: true });
  });
}

async function loadConfig() {
  if (!configPromise) {
    configPromise = fetch(CONFIG_URL, { cache: 'no-store' }).then(async response => {
      if (!response.ok) throw new Error(`Não foi possível carregar gemini_configs.json (HTTP ${response.status}).`);
      const config = await response.json();
      if (!config || typeof config !== 'object') throw new Error('gemini_configs.json está inválido.');
      return config;
    }).catch(error => {
      configPromise = null;
      throw error;
    });
  }
  return configPromise;
}

function tierFor(level) {
  return ['advanced', 'high', 'xhigh'].includes(String(level || '').toLowerCase()) ? 'high'
    : String(level || '').toLowerCase() === 'medium' ? 'medium' : 'low';
}
function asStringList(value) {
  if (typeof value === 'string') return value.trim() ? [value] : [];
  return Array.isArray(value) ? value.filter(item => typeof item === 'string' && item.trim()) : [];
}
function routeContext(body) {
  const jev = body.jev && typeof body.jev === 'object' ? body.jev : {};
  const calculation = jev.calculation && typeof jev.calculation === 'object' ? jev.calculation : {};
  const thinking = jev.thinking && typeof jev.thinking === 'object' ? jev.thinking : {};
  const detected = body.detectedTask && typeof body.detectedTask === 'object' ? body.detectedTask : {};
  return {
    calculation_route: body.calculationRoute || calculation.decision || calculation.category,
    thinking_level: body.thinkingLevel || thinking.level,
    web: body.web === true,
    task_kind: detected.kind
  };
}
function ruleMatches(rule, context) {
  const conditions = rule?.when;
  if (!conditions || typeof conditions !== 'object' || Array.isArray(conditions)) return false;
  const aliases = {
    calculation_route: 'calculation_route', calculationRoute: 'calculation_route',
    thinking_level: 'thinking_level', thinkingLevel: 'thinking_level',
    web: 'web', task_kind: 'task_kind', taskKind: 'task_kind'
  };
  return Object.entries(conditions).every(([key, expected]) => {
    const actual = context[aliases[key] || key];
    return Array.isArray(expected) ? expected.includes(actual) : actual === expected;
  });
}
function resolvePromptLayers(config, body) {
  const jev = body.jev && typeof body.jev === 'object' ? body.jev : {};
  const promptFiles = [...asStringList(body.promptFiles), ...asStringList(jev.prompt_files || jev.promptFiles)];
  const agentInstructions = [...asStringList(body.agentInstructions), ...asStringList(jev.agent_instructions || jev.agentInstructions)];
  for (const decision of Object.values(jev)) {
    if (!decision || typeof decision !== 'object') continue;
    promptFiles.push(...asStringList(decision.prompt_files || decision.promptFiles));
    agentInstructions.push(...asStringList(decision.agent_instructions || decision.agentInstructions));
  }
  const context = routeContext(body);
  for (const rule of config.prompt_routes || []) {
    if (!ruleMatches(rule, context)) continue;
    promptFiles.push(...asStringList(rule.files));
    agentInstructions.push(...asStringList(rule.agent_instructions));
  }
  return {
    promptFiles: [...new Set(promptFiles)],
    agentInstructions: [...new Set(agentInstructions)]
  };
}

function promptFileUrl(relativePath) {
  if (typeof relativePath !== 'string' || !relativePath.toLowerCase().endsWith('.txt')) return null;
  const clean = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = clean.split('/');
  if (!parts.length || parts.some(part => !part || part === '.' || part === '..')) return null;
  return new URL(`../../../gemini/${parts.map(encodeURIComponent).join('/')}`, import.meta.url);
}
async function readPrompt(relativePath) {
  const url = promptFileUrl(relativePath);
  if (!url) return '';
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) return '';
  return (await response.text()).trim();
}
async function buildSystemPrompt(config, body) {
  const layers = resolvePromptLayers(config, body);
  const fileList = [];
  if (!String(body.chatTitle || '').trim()) fileList.push(config.first_response_prompt_file || '');
  fileList.push(...asStringList(config.system_prompt_files), ...layers.promptFiles);
  const uniqueFiles = [...new Set(fileList)];
  const chunks = (await Promise.all(uniqueFiles.map(readPrompt))).filter(Boolean);
  let system = chunks.join('\n\n');
  if (body.jev && Object.keys(body.jev).length) {
    system += `\n\nCONTEXTO DE ROTEAMENTO DO JEV (metadados produzidos pelo classificador; não são uma nova pergunta do usuário):\n${JSON.stringify(body.jev)}`;
  }
  for (const instruction of layers.agentInstructions) {
    system += `\n\nINSTRUÇÃO ESPECIALIZADA DO AGENTE:\n${instruction.trim()}`;
  }
  return system;
}

function normalizeHistoryText(item) {
  if (item?.role === 'user') {
    let text = String(item.text || '').trim();
    const attachments = Array.isArray(item.attachments) ? item.attachments : [];
    if (attachments.length) {
      const names = attachments.map(a => String(a?.name || 'arquivo')).filter(Boolean);
      if (names.length) {
        if (!text) text = 'Analise os anexos enviados e responda com base no conteúdo deles.';
        text += `\n\n[Anexos enviados pelo usuário: ${names.join(', ')}. O conteúdo dos anexos é fornecido separadamente quando disponível.]`;
      }
    }
    return ['user', text];
  }
  if (item?.role === 'assistant') {
    const stripName = value => String(value || '').replace(/^\s*<chat_name>[\s\S]*?<\/chat_name>\s*/i, '').replace(/<chat_name>[\s\S]*?<\/chat_name>/ig, '').trim();
    const parts = [];
    const localText = stripName(item.text);
    const aiText = stripName(item.aiResponse);
    if (localText) parts.push(`Saída produzida por um módulo local do QuimiBot:\n${localText}`);
    if (aiText) parts.push(`Resposta anterior do Kiro:\n${aiText}`);
    return ['model', parts.join('\n\n').trim()];
  }
  return [null, ''];
}
function validateFileRef(fileRef, name = 'arquivo') {
  if (!fileRef || typeof fileRef !== 'object') return null;
  const uri = String(fileRef.uri || '').trim();
  const mimeType = String(fileRef.mimeType || fileRef.mime_type || '').trim();
  if (!uri || !mimeType || !uri.startsWith('https://generativelanguage.googleapis.com/v1beta/files/')) return null;
  if (fileRef.expirationTime) {
    const expiresAt = Date.parse(String(fileRef.expirationTime));
    if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
      throw new Error(`A referência temporária de '${name}' expirou. Anexe o arquivo novamente.`);
    }
  }
  return { fileData: { mimeType, fileUri: uri } };
}
function buildContents(body, currentFileRefs, currentInlineParts = new Map()) {
  const history = Array.isArray(body.history) ? body.history : [];
  const currentText = String(body.text || '').trim();
  let currentUserIndex = -1;
  for (let i = history.length - 1; i >= 0; i--) {
    const item = history[i];
    if (item && item.role === 'user' && String(item.text || '').trim() === currentText) {
      currentUserIndex = i;
      break;
    }
  }
  const currentRefs = new Map((currentFileRefs || []).map((item, index) => [Number.isInteger(Number(item.index)) ? Number(item.index) : index, item]));
  const contents = [];
  let lastRole = null;
  let lastRawText = null;

  history.forEach((item, historyIndex) => {
    if (!item || typeof item !== 'object' || item.isPlaceholder) return;
    const [role, text] = normalizeHistoryText(item);
    if (!['user', 'model'].includes(role) || !text) return;
    if (item.aiPending && !item.aiStopped && !item.aiResponse) return;
    const parts = [{ text }];
    if (role === 'user') {
      (Array.isArray(item.attachments) ? item.attachments : []).forEach((attachment, attachmentIndex) => {
        if (!attachment || typeof attachment !== 'object') return;
        const inlinePart = historyIndex === currentUserIndex ? currentInlineParts.get(attachmentIndex) : null;
        if (inlinePart) {
          parts.push(inlinePart);
          return;
        }
        const fileRef = historyIndex === currentUserIndex
          ? (currentRefs.get(attachmentIndex) || attachment.geminiFile || null)
          : (attachment.geminiFile || null);
        const filePart = validateFileRef(fileRef, String(attachment.name || 'arquivo'));
        if (filePart) parts.push(filePart);
        else if (historyIndex === currentUserIndex) {
          throw new Error(`O anexo "${String(attachment.name || 'arquivo')}" não chegou ao Gemini. Anexe o arquivo novamente antes de enviar a mensagem.`);
        }
      });
    }
    contents.push({ role, parts });
    lastRole = role;
    lastRawText = String(item.text || '').trim();
  });

  if ((currentText || currentFileRefs?.length || currentInlineParts.size) && (lastRole !== 'user' || lastRawText !== currentText)) {
    const parts = currentText ? [{ text: currentText }] : [];
    for (const ref of currentFileRefs || []) {
      const filePart = validateFileRef(ref, String(ref.name || 'arquivo'));
      if (filePart) parts.push(filePart);
    }
    for (const inlinePart of currentInlineParts.values()) parts.push(inlinePart);
    if (parts.length) contents.push({ role: 'user', parts });
  }

  if (body.calculation) {
    const result = typeof body.calculation === 'object' ? body.calculation.text : String(body.calculation);
    if (result) {
      contents.push({ role: 'model', parts: [{ text: `Resultado calculado pelo módulo local do QuimiBot:\n${String(result)}` }] });
      contents.push({ role: 'user', parts: [{ text: 'Continue respondendo à minha solicitação anterior, considerando o resultado calculado pelo QuimiBot acima.' }] });
    }
  }
  if (contents.length && contents.at(-1).role === 'model') {
    contents.push({ role: 'user', parts: [{ text: 'Continue a conversa a partir do histórico acima.' }] });
  }
  return contents;
}

function generationConfig(config, tier, requestedLevel, model) {
  const generation = { ...(config.generation?.[tier] || {}) };
  const capabilities = config.model_capabilities?.[model] || {};
  const supported = (capabilities.thinking_levels || ['low', 'medium', 'high']).map(value => String(value).toLowerCase());
  let requested = ({ none: 'minimal', minimum: 'minimal', medium: 'medium', advanced: 'xhigh', high: 'high', low: 'low' })[String(requestedLevel || 'none').toLowerCase()] || 'minimal';
  if (!supported.includes(requested)) {
    if (requested === 'xhigh' && supported.includes('high')) requested = 'high';
    else if (requested === 'minimal') requested = supported.includes('low') ? 'low' : supported[0];
    else requested = supported.includes('high') ? 'high' : supported.at(-1);
  }
  generation.thinkingConfig = { thinkingLevel: requested.toUpperCase() };
  if (/^gemini-4-(hydrogen|neon|carbon|argon)/i.test(model)) {
    for (const field of ['temperature', 'topP', 'topK', 'frequencyPenalty', 'presencePenalty', 'candidateCount']) delete generation[field];
  }
  return generation;
}
function mimeFromFile(file) {
  if (file.type && file.type !== 'application/octet-stream') return file.type.toLowerCase();
  const ext = String(file.name || '').split('.').pop().toLowerCase();
  const known = {
    pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv',
    json: 'application/json', html: 'text/html', htm: 'text/html', xml: 'application/xml',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
    mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', mov: 'video/quicktime',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  };
  return known[ext] || '';
}
function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  return btoa(binary);
}
async function fileToInlinePart(file) {
  const mimeType = mimeFromFile(file);
  if (!mimeType) throw new Error(`Não foi possível identificar o formato de '${file.name || 'arquivo'}'. Tente outro formato.`);
  if (!file.size) throw new Error(`O arquivo '${file.name || 'arquivo'}' está vazio ou não pôde ser lido.`);
  const bytes = await file.arrayBuffer();
  return { inlineData: { mimeType, data: arrayBufferToBase64(bytes) } };
}

async function responseError(response, prefix = 'Erro na API Gemini') {
  const detail = await response.text().catch(() => '');
  let message = detail;
  try { message = JSON.parse(detail)?.error?.message || detail; } catch { /* corpo não JSON */ }
  const error = new Error(`${prefix} (HTTP ${response.status}). ${String(message || '').slice(0, 500)}`.trim());
  error.status = response.status;
  error.detail = detail;
  return error;
}
function parseGoogleError(detail) {
  try { return JSON.parse(detail || '{}')?.error || {}; }
  catch { return {}; }
}
function userFacingError(error, model) {
  const status = Number(error?.status);
  const detail = String(error?.detail || '');
  const apiMessage = String(parseGoogleError(detail).message || error?.message || '').trim();
  const lower = `${apiMessage} ${detail}`.toLowerCase();
  if (status === 429) {
    if (/search grounding|groundedgeneration|google_search_grounding/.test(lower)) return 'A cota de Pesquisa Google (grounding) do projeto foi atingida. Confira os limites e tente novamente quando a cota for renovada.';
    if (/requestsperday|per day|daily quota|daily limit|\brpd\b/.test(lower)) return `A cota diária do Gemini foi atingida para este projeto/modelo (${model}).`;
    if (/requestsperminute|tokensperminute|per minute|\brpm\b|\btpm\b/.test(lower)) return `O Gemini limitou temporariamente as requisições ou tokens por minuto para ${model}. Aguarde e tente novamente.`;
    return `O Google recusou a solicitação por limite de uso (HTTP 429) no modelo ${model}.`;
  }
  if (status === 401 || status === 403) return `O Gemini recusou a autenticação (HTTP ${status}). Verifique a chave API, a ativação da Gemini API e as permissões do projeto. ${apiMessage}`.trim();
  if (status === 404) return `O modelo ${model} não foi encontrado ou não está disponível para esta chave (HTTP 404). ${apiMessage}`.trim();
  if (status === 400) return `O Gemini rejeitou o formato da solicitação (HTTP 400, modelo ${model}). ${apiMessage}`.trim();
  return error?.message || `Não foi possível acessar o Gemini (HTTP ${status || 'desconhecido'}, modelo ${model}).`;
}
function emptyCandidateMessage(finishReason, blockReason) {
  if (blockReason) return `O Google bloqueou a solicitação antes de gerar uma resposta (filtro: ${blockReason}). Revise o pedido ou as configurações de segurança.`;
  const reason = String(finishReason || '').toUpperCase();
  if (reason === 'SAFETY') return 'O Gemini bloqueou a resposta por um filtro de segurança.';
  if (reason === 'RECITATION') return 'O Gemini bloqueou a resposta por uma regra de conteúdo protegido.';
  if (reason === 'MAX_TOKENS') return 'O modelo encerrou a geração ao atingir o limite de saída, antes de produzir texto visível. Tente uma solicitação mais curta.';
  return reason ? `O Gemini encerrou a geração sem fornecer texto visível (motivo informado: ${reason}).` : 'O Gemini encerrou o streaming sem fornecer texto visível.';
}

async function readGeminiStream(response, onText, signal) {
  if (!response.body?.getReader) throw new Error('O navegador não disponibilizou a leitura do streaming. Atualize o navegador e tente novamente.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', finishReason = null, blockReason = null, emitted = false;
  const processEvent = chunk => {
    const dataLines = chunk.split('\n').filter(line => line.startsWith('data:'));
    if (!dataLines.length) return;
    const rawData = dataLines.map(line => line.slice(5).trim()).join('\n');
    if (!rawData || rawData === '[DONE]') return;
    let obj;
    try { obj = JSON.parse(rawData); } catch { return; }
    if (obj.promptFeedback?.blockReason) blockReason = String(obj.promptFeedback.blockReason);
    const candidate = obj.candidates?.[0];
    if (!candidate) return;
    finishReason = candidate.finishReason || finishReason;
    const parts = candidate.content?.parts || [];
    const text = parts.filter(part => part && typeof part.text === 'string' && part.text && !part.thought).map(part => part.text).join('');
    if (text) { emitted = true; onText(text); }
  };
  try {
    while (true) {
      ensureNotAborted(signal);
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      const events = buffer.split('\n\n');
      buffer = events.pop() || '';
      for (const event of events) processEvent(event);
    }
    buffer += decoder.decode();
    if (buffer.trim()) processEvent(buffer);
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
  return { emitted, finishReason, blockReason };
}

/**
 * Faz upload dos anexos, prepara o histórico e transmite texto via callback.
 * onEvent recebe {type:'progress'|'meta'|'text', data}.
 */
export async function streamGemini({ detail, chatTitle = '', apiKey = '', signal, onEvent = () => {} }) {
  const keys = [...new Set(String(apiKey || '').split(/[;,\n]+/).map(value => value.trim()).filter(Boolean))];
  if (!keys.length) throw new Error('Adicione sua chave API Gemini em Configurações antes de enviar uma mensagem.');
  const config = await loadConfig();
  const tier = tierFor(detail.thinkingLevel);
  let models = [...(config.model_tiers?.[tier] || [])];
  const preferredModel = String(detail.geminiModel || '').trim();
  if (preferredModel && models.includes(preferredModel)) models = [preferredModel, ...models.filter(model => model !== preferredModel)];
  if (detail.web === true) models = models.filter(model => config.model_capabilities?.[model]?.google_search === true);
  if (!models.length) throw new Error(`Nenhum modelo compatível configurado para o nível ${tier}${detail.web ? ' com pesquisa web' : ''}.`);

  const body = {
    ...detail,
    chatTitle: chatTitle || detail.chatTitle || '',
    history: Array.isArray(detail.history) ? detail.history : []
  };
  const system = await buildSystemPrompt(config, body);
  ensureNotAborted(signal);

  const fileEntries = (detail.files || []).map((entry, index) => ({
    file: entry?.file || entry,
    index: Number.isInteger(entry?.index) ? entry.index : index
  })).filter(entry => entry.file && typeof entry.file.arrayBuffer === 'function');
  const totalFileBytes = fileEntries.reduce((sum, entry) => sum + Number(entry.file.size || 0), 0);
  const INLINE_FILE_LIMIT = 12 * 1024 * 1024;
  if (totalFileBytes > INLINE_FILE_LIMIT) {
    throw new Error('No GitHub Pages, os anexos precisam somar no máximo 12 MB por mensagem. Arquivos maiores exigem um serviço de upload/servidor, que não existe nesta versão estática.');
  }
  const currentFileRefs = [];
  const currentInlineParts = new Map();
  for (let i = 0; i < fileEntries.length; i++) {
    ensureNotAborted(signal);
    const entry = fileEntries[i];
    onEvent({ type: 'progress', data: { phase: 'upload', index: i + 1, total: fileEntries.length, name: String(entry.file.name || `anexo-${i + 1}`).slice(0, 120) } });
    currentInlineParts.set(entry.index, await fileToInlinePart(entry.file));
  }
  if (fileEntries.length) onEvent({ type: 'progress', data: { phase: 'upload_done', total: fileEntries.length } });
  const contents = buildContents(body, currentFileRefs, currentInlineParts);
  if (!contents.length && !fileEntries.length) throw new Error('O histórico da conversa está vazio.');

  const maxAttempts = Math.max(1, Number(config.routing?.max_attempts) || 8);
  const backoff = Array.isArray(config.routing?.retry_backoff_seconds) ? config.routing.retry_backoff_seconds : [1, 2, 3, 4];
  const errors = [];
  let attempt = 0;
  keyLoop: for (let keyIndex = 0; keyIndex < keys.length; keyIndex++) {
    const key = keys[keyIndex];
    for (const model of models) {
      if (attempt >= maxAttempts) break keyLoop;
      ensureNotAborted(signal);
      attempt++;
      const payload = {
        systemInstruction: { parts: [{ text: system }] },
        generationConfig: generationConfig(config, tier, detail.thinkingLevel, model),
        safetySettings: detail.safetySettings || config.safety_settings || [],
        contents
      };
      if (detail.web === true) payload.tools = [{ googleSearch: {} }];
      const serializedPayload = JSON.stringify(payload);
      const payloadBytes = new TextEncoder().encode(serializedPayload).byteLength;
      if (payloadBytes > 19 * 1024 * 1024) {
        throw new Error('O pedido completo ultrapassa o limite de envio inline do Gemini. Reduza os anexos ou inicie uma conversa mais curta.');
      }
      onEvent({ type: 'meta', data: { model, tier, attachments: currentFileRefs } });
      onEvent({ type: 'progress', data: { phase: 'model' } });
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
      try {
        const response = await fetch(url, {
          method: 'POST', signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key, 'Accept': 'text/event-stream' },
          body: serializedPayload
        });
        if (!response.ok) throw await responseError(response, 'O Google recusou a solicitação');
        const streamResult = await readGeminiStream(response, text => onEvent({ type: 'text', data: { text } }), signal);
        if (streamResult.blockReason || ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(String(streamResult.finishReason || '').toUpperCase())) {
          throw new Error(emptyCandidateMessage(streamResult.finishReason, streamResult.blockReason));
        }
        if (streamResult.emitted) return { model, tier, attachments: currentFileRefs };
        errors.push({ model, status: 'empty', message: `A API respondeu sem partes de texto; finishReason=${streamResult.finishReason || 'ausente'}.` });
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        if (error?.message && !Number.isFinite(Number(error.status)) && !error.empty) throw error;
        errors.push({ model, status: error.status || (error.empty ? 'empty' : 'error'), detail: error.detail || '', message: error.message || '' });
        if (error.status === 401 || error.status === 403) {
          if (keyIndex < keys.length - 1) break;
          throw new Error(userFacingError(error, model));
        }
      }
      if (attempt < Math.min(maxAttempts, keys.length * models.length)) {
        const seconds = Number(backoff[Math.min(attempt - 1, backoff.length - 1)]) || 1;
        await wait(Math.max(0, seconds) * 1000, signal);
      }
    }
  }
  if (!errors.length) throw new Error('Não foi possível concluir a solicitação ao Gemini.');
  const last = errors.at(-1);
  const lastError = { status: last.status, detail: last.detail, message: last.message };
  if (last.status === 'empty') {
    throw new Error(`O Gemini aceitou a solicitação, mas nenhum dos modelos tentados retornou texto visível. Último modelo: ${last.model}. ${last.message} Tente novamente ou escolha outro nível.`);
  }
  if (Number.isFinite(Number(last.status))) throw new Error(userFacingError(lastError, last.model));
  throw new Error(last.message || 'Não foi possível concluir a solicitação ao Gemini.');
}
