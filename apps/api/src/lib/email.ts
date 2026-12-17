// E-mails automáticos pelo Resend (https://resend.com), o mesmo do Agrega Hub.
// Só envia com RESEND_API_KEY e EMAIL_FROM definidos; sem eles, nada sai e nada quebra.
// Um envio que falha vai para o log e nunca derruba o pedido que o disparou.
// Cada e-mail sai em HTML com a identidade da Agrega e em texto simples (para quem não abre HTML).

export type Email = {
  para: string | string[];
  assunto: string;
  texto: string;
  html?: string;
  responderPara?: string;
  /** Nome que aparece como remetente (o endereço continua o de EMAIL_FROM). */
  nomeRemetente?: string;
};

/** Troca o nome do remetente mantendo o endereço: "Agrega <a@b>" + "Fulano" → "Fulano <a@b>". */
export function remetenteComNome(de: string, nome?: string): string {
  if (!nome) return de;
  const endereco = de.match(/<([^>]+)>/)?.[1] ?? de;
  return `${nome.replace(/[<>"\r\n]/g, '')} <${endereco}>`;
}

type Ambiente = Record<string, string | undefined>;

export function configEmail(env: Ambiente = process.env) {
  const apiKey = env.RESEND_API_KEY?.trim() || '';
  const de = env.EMAIL_FROM?.trim() || '';
  return {
    ativo: Boolean(apiKey && de),
    apiKey,
    de,
    // Endereço do app nos links dos e-mails (a API não tem URL fixa: no navegador, usa o host do pedido).
    appUrl: (env.APP_URL?.trim() || 'https://app.agregaerp.com.br').replace(/\/+$/, ''),
    // Quem recebe os avisos do sistema (novo interessado, proposta aceita). Padrão: o administrador do sistema.
    avisos: env.EMAIL_AVISOS?.trim() || env.ADMIN_EMAIL?.trim() || '',
    // Contato que aparece na assinatura.
    contato: env.EMAIL_CONTATO?.trim() || 'contato@agregaerp.com.br',
    site: (env.SITE_URL?.trim() || 'https://agregaerp.com.br').replace(/\/+$/, ''),
  };
}

export type ConfigEmail = ReturnType<typeof configEmail>;

/** Envia um e-mail. Devolve true se o Resend aceitou. Nunca lança erro. */
export async function enviarEmail(
  email: Email,
  cfg: ConfigEmail = configEmail(),
  enviar: typeof fetch = fetch,
  log: (msg: string) => void = console.error,
): Promise<boolean> {
  const para = (Array.isArray(email.para) ? email.para : [email.para]).map((s) => s.trim()).filter(Boolean);
  if (!cfg.ativo || !para.length) return false;
  try {
    const resp = await enviar('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: remetenteComNome(cfg.de, email.nomeRemetente),
        to: para,
        subject: email.assunto.replace(/[\r\n]+/g, ' ').slice(0, 200),
        text: email.texto,
        ...(email.html ? { html: email.html } : {}),
        ...(email.responderPara ? { reply_to: email.responderPara } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) {
      log(`E-mail não enviado (Resend ${resp.status}): ${(await resp.text().catch(() => '')).slice(0, 300)}`);
      return false;
    }
    return true;
  } catch (err) {
    log(`E-mail não enviado: ${(err as Error).message}`);
    return false;
  }
}

/** Dispara sem esperar: o pedido responde na hora e o e-mail segue em segundo plano. */
export function enviarEmSegundoPlano(email: Email, cfg: ConfigEmail = configEmail()): void {
  if (!cfg.ativo) return;
  void enviarEmail(email, cfg);
}

// ---------------------------------------------------------------------------------------------------------------
// Modelo visual. Tabelas e estilos inline, porque Gmail e Outlook ignoram <style> e layout moderno.
// Cores e fontes da marca (site agregaerp.com.br): azul #1F5FAD, grafite #1F2328, Montserrat nos títulos, Inter no texto.

const COR = { azul: '#1F5FAD', grafite: '#1F2328', texto: '#374151', suave: '#6B7280', linha: '#E3E7EC', fundo: '#F3F5F8', azulSuave: '#E8EFF8' };
const FONTE_TEXTO = "Inter, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const FONTE_TITULO = "Montserrat, 'Segoe UI', Helvetica, Arial, sans-serif";

export const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export type Conteudo = {
  /** Texto curto que aparece ao lado do assunto na caixa de entrada. */
  previa: string;
  titulo: string;
  paragrafos: string[];
  dados?: [string, unknown][];
  botao?: { texto: string; url: string };
  /** Parágrafos depois do botão. */
  depois?: string[];
  /** Por que a pessoa recebeu este e-mail (rodapé). */
  motivo: string;
  /** Assinatura pessoal; sem ela, assina a Equipe Agrega. */
  assinatura?: Assinatura;
};

export type Assinatura = { nome: string; cargo: string; email: string; foto: string };

/** Assinatura pessoal do CEO, usada nas boas-vindas. Pode ser trocada por variáveis de ambiente. */
export function assinaturaCeo(env: Ambiente = process.env): Assinatura {
  return {
    nome: env.CEO_NOME?.trim() || 'Leonardo Neves',
    cargo: env.CEO_CARGO?.trim() || 'CEO · Agrega',
    email: env.CEO_EMAIL?.trim() || 'leonardoneves@agregaerp.com.br',
    foto: 'assinatura-leonardo.png',
  };
}

const temValor = (v: unknown) => v !== null && v !== undefined && v !== '';

export function montarTexto(c: Conteudo, cfg: ConfigEmail): string {
  const blocos: string[] = [c.titulo, '', ...c.paragrafos.flatMap((p) => [p, ''])];
  const dados = (c.dados ?? []).filter(([, v]) => temValor(v));
  if (dados.length) blocos.push(...dados.map(([r, v]) => `${r}: ${v}`), '');
  if (c.botao) blocos.push(`${c.botao.texto}: ${c.botao.url}`, '');
  for (const p of c.depois ?? []) blocos.push(p, '');
  const site = cfg.site.replace(/^https?:\/\//, '');
  const a = c.assinatura;
  blocos.push('--', ...(a ? [a.nome, a.cargo, `${a.email} · ${site}`] : ['Equipe Agrega', 'Software de gestão para a construção civil', `${cfg.contato} · ${site}`]), '', c.motivo);
  return blocos.join('\n');
}

export function montarHtml(c: Conteudo, cfg: ConfigEmail): string {
  const p = (t: string) => `<p style="margin:0 0 16px;font-family:${FONTE_TEXTO};font-size:15px;line-height:24px;color:${COR.texto};">${esc(t)}</p>`;
  const dados = (c.dados ?? []).filter(([, v]) => temValor(v));
  const tabela = dados.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 22px;background:${COR.fundo};border-radius:10px;">
        <tr><td style="padding:14px 18px;">
          ${dados
            .map(
              ([r, v], i) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"${i ? ` style="border-top:1px solid ${COR.linha};"` : ''}><tr>
              <td width="38%" valign="top" style="padding:8px 12px 8px 0;font-family:${FONTE_TEXTO};font-size:13px;line-height:20px;color:${COR.suave};">${esc(r)}</td>
              <td valign="top" style="padding:8px 0;font-family:${FONTE_TEXTO};font-size:14px;line-height:20px;color:${COR.grafite};font-weight:600;white-space:pre-line;overflow-wrap:anywhere;">${esc(v)}</td>
            </tr></table>`,
            )
            .join('')}
        </td></tr>
      </table>`
    : '';
  const botao = c.botao
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 24px;"><tr>
        <td align="center" bgcolor="${COR.azul}" style="border-radius:8px;">
          <a href="${esc(c.botao.url)}" target="_blank" style="display:inline-block;padding:13px 26px;font-family:${FONTE_TEXTO};font-size:15px;font-weight:600;line-height:20px;color:#ffffff;text-decoration:none;border-radius:8px;">${esc(c.botao.texto)}</a>
        </td></tr></table>`
    : '';
  const siteCurto = cfg.site.replace(/^https?:\/\//, '');
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light">
<title>${esc(c.titulo)}</title></head>
<body style="margin:0;padding:0;background-color:#F4F5FC">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(c.previa)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#F4F5FC" background="${esc(cfg.appUrl)}/email/email-fundo.png" style="background-color:#F4F5FC;background-image:url('${esc(cfg.appUrl)}/email/email-fundo.png');background-size:cover;background-position:center top;background-repeat:no-repeat"><tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">
    <tr><td style="padding:0 4px 18px;">
      <a href="${esc(cfg.site)}" target="_blank"><img src="${esc(cfg.appUrl)}/email/logo-agrega.png" width="132" height="34" alt="agrega" style="display:block;border:0;width:132px;height:auto;font-family:${FONTE_TITULO};font-size:24px;font-weight:800;color:${COR.grafite};"></a>
    </td></tr>
    <tr><td style="background:#ffffff;border-radius:14px;border:1px solid #E4E7F0;border-top:4px solid ${COR.azul};padding:34px 36px 12px;">
      <h1 style="margin:0 0 18px;font-family:${FONTE_TITULO};font-size:22px;line-height:30px;font-weight:700;color:${COR.grafite};">${esc(c.titulo)}</h1>
      ${c.paragrafos.map(p).join('')}
      ${tabela}
      ${botao}
      ${(c.depois ?? []).map(p).join('')}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px;border-top:1px solid ${COR.linha};"><tr><td style="padding:20px 0 22px;">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          ${assinaturaHtml(c.assinatura, cfg)}
        </tr></table>
      </td></tr></table>
    </td></tr>
    <tr><td style="padding:18px 8px 0;font-family:${FONTE_TEXTO};font-size:12px;line-height:18px;color:${COR.suave};text-align:center;">
      ${esc(c.motivo)}<br>© ${new Date().getFullYear()} Agrega. Todos os direitos reservados.
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

function assinaturaHtml(a: Assinatura | undefined, cfg: ConfigEmail): string {
  const siteCurto = cfg.site.replace(/^https?:\/\//, '');
  const link = (href: string, t: string) => `<a href="${esc(href)}" style="color:${COR.azul};text-decoration:none;">${esc(t)}</a>`;
  const contatos = (mail: string) =>
    `<div style="font-family:${FONTE_TEXTO};font-size:13px;line-height:19px;">${link('mailto:' + mail, mail)} <span style="color:${COR.linha};">|</span> ${link(cfg.site, siteCurto)}</div>`;
  if (!a)
    return `<td valign="middle" style="padding-right:14px;"><img src="${esc(cfg.appUrl)}/email/simbolo-agrega.png" width="40" height="40" alt="" style="display:block;border:0;"></td>
          <td valign="middle" style="border-left:2px solid ${COR.azul};padding-left:14px;">
            <div style="font-family:${FONTE_TITULO};font-size:15px;line-height:20px;font-weight:700;color:${COR.grafite};">Equipe Agrega</div>
            <div style="font-family:${FONTE_TEXTO};font-size:13px;line-height:19px;color:${COR.suave};">Software de gestão para a construção civil</div>
            ${contatos(cfg.contato)}
          </td>`;
  return `<td valign="middle" style="padding-right:12px;"><img src="${esc(cfg.appUrl)}/email/${esc(a.foto)}" width="60" height="60" alt="${esc(a.nome)}" style="display:block;border:0;border-radius:50%;"></td>
          <td valign="middle" style="border-left:2px solid ${COR.azul};padding-left:12px;">
            <div style="font-family:${FONTE_TITULO};font-size:16px;line-height:22px;font-weight:700;color:${COR.grafite};">${esc(a.nome)}</div>
            <div style="font-family:${FONTE_TEXTO};font-size:13px;line-height:19px;color:${COR.suave};">${esc(a.cargo)}</div>
            <div style="font-family:${FONTE_TEXTO};font-size:13px;line-height:19px;overflow-wrap:anywhere;">${link('mailto:' + a.email, a.email)}</div>
            <div style="font-family:${FONTE_TEXTO};font-size:13px;line-height:19px;">${link(cfg.site, siteCurto)}</div>
            <img src="${esc(cfg.appUrl)}/email/logo-agrega.png" width="78" height="20" alt="agrega" style="display:block;border:0;width:78px;height:auto;margin-top:8px;">
          </td>`;
}

export function montar(para: string | string[], assunto: string, c: Conteudo, cfg: ConfigEmail, responderPara?: string): Email {
  return { para, assunto, texto: montarTexto(c, cfg), html: montarHtml(c, cfg), ...(responderPara ? { responderPara } : {}) };
}

export const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] || nome;

// ---------------------------------------------------------------------------------------------------------------
// E-mails do sistema

export type Interessado = {
  empresa: string;
  responsavel: string;
  email: string;
  telefone: string;
  cidade?: string | null;
  uf?: string | null;
  obrasAtivas?: number | null;
  usuarios?: number | null;
  pacote: string;
  mensagem?: string | null;
  origem?: string | null;
};

export function emailNovoInteressado(i: Interessado, cfg: ConfigEmail): Email | null {
  if (!cfg.avisos) return null;
  return montar(
    cfg.avisos,
    `Novo interessado no Agrega: ${i.empresa}`,
    {
      previa: `${i.responsavel}, da ${i.empresa}, quer conhecer o Agrega.`,
      titulo: 'Novo interessado pelo site',
      paragrafos: [`${i.responsavel}, da ${i.empresa}, preencheu o cadastro de interesse. Para falar com a pessoa, é só responder este e-mail.`],
      dados: [
        ['Empresa', i.empresa],
        ['Responsável', i.responsavel],
        ['E-mail', i.email],
        ['Telefone', i.telefone],
        ['Cidade', [i.cidade, i.uf].filter(Boolean).join('/')],
        ['Obras ativas', i.obrasAtivas],
        ['Usuários', i.usuarios],
        ['Pacote', i.pacote],
        ['Origem', i.origem],
        ['Mensagem', i.mensagem],
      ],
      botao: { texto: 'Ver interessados no Agrega', url: cfg.appUrl },
      motivo: 'Você recebe este aviso por ser o administrador do sistema Agrega.',
    },
    cfg,
    i.email,
  );
}

export function emailConfirmacaoInteressado(i: Pick<Interessado, 'responsavel' | 'email' | 'empresa'>, cfg: ConfigEmail): Email {
  return montar(
    i.email,
    'Recebemos seu interesse no Agrega',
    {
      previa: 'Em breve entraremos em contato para combinar uma apresentação.',
      titulo: `Olá, ${primeiroNome(i.responsavel)}. Recebemos seu cadastro.`,
      paragrafos: [
        'Obrigado pelo interesse no Agrega, o software de gestão feito para construtoras: obras, orçamento, suprimentos, financeiro e diário de obra em um só lugar.',
        'Em breve entraremos em contato para combinar uma apresentação. Se quiser adiantar alguma informação sobre a sua empresa, é só responder este e-mail.',
      ],
      botao: { texto: 'Conhecer o Agrega', url: cfg.site },
      motivo: `Você recebeu este e-mail porque cadastrou a ${i.empresa} no site da Agrega.`,
    },
    cfg,
    cfg.contato,
  );
}

export type Aceite = { empresa: string | null; nome: string; cargo: string; testeInicio: string; testeFim: string };

export function emailPropostaAceita(a: Aceite, cfg: ConfigEmail): Email | null {
  if (!cfg.avisos) return null;
  return montar(
    cfg.avisos,
    `Proposta aceita${a.empresa ? `: ${a.empresa}` : ''}`,
    {
      previa: `${a.nome} aceitou a proposta. Período de testes de ${a.testeInicio} a ${a.testeFim}.`,
      titulo: 'Proposta comercial aceita',
      paragrafos: ['Uma proposta comercial do Agrega foi aceita e o período de testes já começou.'],
      dados: [
        ['Empresa', a.empresa],
        ['Aceita por', `${a.nome} (${a.cargo})`],
        ['Período de testes', `${a.testeInicio} a ${a.testeFim}`],
      ],
      botao: { texto: 'Abrir o Agrega', url: cfg.appUrl },
      motivo: 'Você recebe este aviso por ser o administrador do sistema Agrega.',
    },
    cfg,
  );
}

/** Dono da empresa recém-cadastrada pelo Agrega Conta. */
export type NovoDono = { nome: string; email: string; empresa: string };

/**
 * Boas-vindas assinadas pelo CEO. Saem só para o dono, quando o cadastro da empresa é concluído pelo Agrega Conta.
 * Quem entra depois, por convite, recebe o e-mail do convite assinado pela Equipe Agrega.
 */
export function emailBoasVindas(u: NovoDono, cfg: ConfigEmail, ceo: Assinatura = assinaturaCeo()): Email {
  const e = montar(
    u.email,
    `Bem-vindo ao Agrega, ${primeiroNome(u.nome)}`,
    {
      previa: `O Agrega da ${u.empresa} está pronto.`,
      titulo: `Bem-vindo ao Agrega, ${primeiroNome(u.nome)}!`,
      paragrafos: [
        `Aqui é o ${primeiroNome(ceo.nome)}, CEO da Agrega. Obrigado por criar a conta da ${u.empresa} no Agrega. É muito bom ter vocês com a gente.`,
        'Criei o Agrega para que a construtora acompanhe obras, orçamento, compras, financeiro e o diário de obra em um só lugar, no computador ou no celular.',
      ],
      dados: [
        ['Empresa', u.empresa],
        ['Endereço', cfg.appUrl.replace(/^https?:\/\//, '')],
        ['Usuário', u.email],
      ],
      botao: { texto: 'Acessar o Agrega', url: cfg.appUrl },
      depois: [
        'Entre com o e-mail e a senha que você criou no cadastro. Depois, em Usuários, convide a sua equipe: cada pessoa recebe um convite para criar a própria senha.',
        'Se tiver qualquer dúvida ou sugestão, é só responder este e-mail. Ele chega direto para mim.',
        'Um abraço,',
      ],
      motivo: `Você recebeu este e-mail porque concluiu o cadastro da ${u.empresa} no Agrega com ${u.email}.`,
      assinatura: ceo,
    },
    cfg,
    ceo.email,
  );
  return { ...e, nomeRemetente: `${ceo.nome} · Agrega` };
}
