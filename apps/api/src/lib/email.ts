// E-mails automáticos pelo Resend (https://resend.com), o mesmo do Agrega Hub.
// Só envia com RESEND_API_KEY e EMAIL_FROM definidos; sem eles, nada sai e nada quebra.
// Um envio que falha vai para o log e nunca derruba o pedido que o disparou.

export type Email = {
  para: string | string[];
  assunto: string;
  texto: string;
  responderPara?: string;
};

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
        from: cfg.de,
        to: para,
        subject: email.assunto.replace(/[\r\n]+/g, ' ').slice(0, 200),
        text: email.texto,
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

const linha = (rotulo: string, valor: unknown) => (valor === null || valor === undefined || valor === '' ? null : `${rotulo}: ${valor}`);
const juntar = (...partes: (string | null)[]) => partes.filter((p) => p !== null).join('\n');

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
  return {
    para: cfg.avisos,
    assunto: `Novo interessado no Agrega: ${i.empresa}`,
    responderPara: i.email,
    texto: juntar(
      'Chegou um novo cadastro de interesse pelo site.',
      '',
      linha('Empresa', i.empresa),
      linha('Responsável', i.responsavel),
      linha('E-mail', i.email),
      linha('Telefone', i.telefone),
      linha('Cidade', [i.cidade, i.uf].filter(Boolean).join('/')),
      linha('Obras ativas', i.obrasAtivas),
      linha('Usuários', i.usuarios),
      linha('Pacote', i.pacote),
      linha('Origem', i.origem),
      linha('Mensagem', i.mensagem),
      '',
      `Ver no Agrega: ${cfg.appUrl}`,
    ),
  };
}

export function emailConfirmacaoInteressado(i: Pick<Interessado, 'responsavel' | 'email'>, cfg: ConfigEmail): Email {
  const primeiroNome = i.responsavel.trim().split(/\s+/)[0] || i.responsavel;
  return {
    para: i.email,
    assunto: 'Recebemos seu interesse no Agrega',
    ...(cfg.avisos ? { responderPara: cfg.avisos } : {}),
    texto: juntar(
      `Olá, ${primeiroNome}.`,
      '',
      'Recebemos seu cadastro de interesse no Agrega, o ERP para construtoras. Em breve entraremos em contato para combinar uma apresentação.',
      '',
      'Se quiser adiantar alguma informação, é só responder este e-mail.',
      '',
      'Equipe Agrega',
    ),
  };
}

export type Aceite = { empresa: string | null; nome: string; cargo: string; testeInicio: string; testeFim: string };

export function emailPropostaAceita(a: Aceite, cfg: ConfigEmail): Email | null {
  if (!cfg.avisos) return null;
  return {
    para: cfg.avisos,
    assunto: `Proposta aceita${a.empresa ? `: ${a.empresa}` : ''}`,
    texto: juntar(
      'Uma proposta comercial do Agrega foi aceita.',
      '',
      linha('Empresa', a.empresa),
      linha('Aceita por', `${a.nome} (${a.cargo})`),
      linha('Período de testes', `${a.testeInicio} a ${a.testeFim}`),
      '',
      `Ver no Agrega: ${cfg.appUrl}`,
    ),
  };
}

export type NovoUsuario = { nome: string; email: string; empresa: string; quemCadastrou: string };

export function emailBoasVindas(u: NovoUsuario, cfg: ConfigEmail): Email {
  const primeiroNome = u.nome.trim().split(/\s+/)[0] || u.nome;
  return {
    para: u.email,
    assunto: `Seu acesso ao Agrega (${u.empresa})`,
    texto: juntar(
      `Olá, ${primeiroNome}.`,
      '',
      `${u.quemCadastrou} criou seu acesso ao Agrega na empresa ${u.empresa}.`,
      '',
      `Endereço: ${cfg.appUrl}`,
      `Usuário: ${u.email}`,
      '',
      `A senha provisória é passada por ${u.quemCadastrou}. No primeiro acesso, o Agrega pede para você criar a sua própria senha.`,
      '',
      'Equipe Agrega',
    ),
  };
}
