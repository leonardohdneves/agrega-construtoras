import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ATUACOES_FORNECEDOR, api, formatarDocumento, type AtuacaoFornecedor, type Fornecedor } from '../api';
import { LeituraIa, type DadosLidos } from '../componentes/LeituraIa';

type Dados = {
  id?: string;
  tipoPessoa: 'PJ' | 'PF';
  cnpjCpf: string;
  razaoSocial: string;
  nomeFantasia: string;
  ramo: string;
  atuacao: AtuacaoFornecedor[];
  telefone: string;
  email: string;
  endereco: string;
  cidade: string;
  uf: string;
  chavePix: string;
  observacoes: string;
};

const VAZIO: Dados = { tipoPessoa: 'PJ', cnpjCpf: '', razaoSocial: '', nomeFantasia: '', ramo: '', atuacao: [], telefone: '', email: '', endereco: '', cidade: '', uf: '', chavePix: '', observacoes: '' };

function paraDados(f: Fornecedor): Dados {
  return {
    id: f.id,
    tipoPessoa: f.tipoPessoa,
    cnpjCpf: f.cnpjCpf ? formatarDocumento(f.cnpjCpf) : '',
    razaoSocial: f.razaoSocial,
    nomeFantasia: f.nomeFantasia ?? '',
    ramo: f.ramo ?? '',
    atuacao: f.atuacao ?? [],
    telefone: f.telefone ?? '',
    email: f.email ?? '',
    endereco: f.endereco ?? '',
    cidade: f.cidade ?? '',
    uf: f.uf ?? '',
    chavePix: f.chavePix ?? '',
    observacoes: f.observacoes ?? '',
  };
}

const TEXTOS = {
  fornecedor: {
    titulo: 'Fornecedores',
    sub: 'Quem vende para a construtora: materiais, serviços, equipamentos e locações.',
    novo: 'Novo fornecedor',
    vazio: 'Nenhum fornecedor cadastrado. Fornecedores também serão criados automaticamente ao importar notas fiscais.',
    ramo: 'Ramo (ex.: cimento, oficina, posto)',
  },
  cliente: {
    titulo: 'Clientes',
    sub: 'Quem compra o concreto: construtoras, incorporadoras, empresas e pessoas físicas.',
    novo: 'Novo cliente',
    vazio: 'Nenhum cliente cadastrado.',
    ramo: 'Segmento (ex.: construtora, obra residencial)',
  },
  credor: {
    titulo: 'Credores',
    sub: 'A quem a construtora deve sem ser por compra: bancos, financiamentos, consórcios, impostos e aluguéis.',
    novo: 'Novo credor',
    vazio: 'Nenhum credor cadastrado.',
    ramo: 'Natureza (ex.: financiamento, tributo, aluguel)',
  },
};

/** Junta os campos lidos pela IA no formulário; campos que a IA não leu ficam como estavam. */
function mesclarLeitura(f: Dados, d: DadosLidos): Dados {
  const txt = (k: string, atual: string) => (d[k] !== undefined && d[k] !== null ? String(d[k]) : atual);
  return {
    ...f,
    tipoPessoa: d.tipoPessoa === 'PF' || d.tipoPessoa === 'PJ' ? d.tipoPessoa : f.tipoPessoa,
    cnpjCpf: d.cnpjCpf ? formatarDocumento(String(d.cnpjCpf)) : f.cnpjCpf,
    razaoSocial: txt('razaoSocial', f.razaoSocial),
    nomeFantasia: txt('nomeFantasia', f.nomeFantasia),
    ramo: txt('ramo', f.ramo),
    telefone: txt('telefone', f.telefone),
    email: txt('email', f.email),
    endereco: txt('endereco', f.endereco),
    cidade: txt('cidade', f.cidade),
    uf: txt('uf', f.uf),
    chavePix: txt('chavePix', f.chavePix),
    observacoes: txt('observacoes', f.observacoes),
  };
}

const ROTULO_LIDO: Partial<Record<keyof Dados, string>> = {
  tipoPessoa: 'Pessoa', cnpjCpf: 'CNPJ/CPF', razaoSocial: 'Nome', nomeFantasia: 'Nome fantasia', ramo: 'Ramo', telefone: 'Telefone',
  email: 'E-mail', endereco: 'Endereço', cidade: 'Cidade', uf: 'UF', chavePix: 'Chave PIX',
};

/** Na edição, a leitura troca o que o documento traz, mas devolve o valor anterior para conferência. Observações já escritas ficam. */
function lerNaEdicao(f: Dados, d: DadosLidos, rotuloRamo: string): { dados: Dados; trocados: string[] } {
  const dados = { ...mesclarLeitura(f, d), observacoes: f.observacoes.trim() ? f.observacoes : mesclarLeitura(f, d).observacoes };
  const trocados = (Object.keys(ROTULO_LIDO) as (keyof Dados)[])
    .filter((k) => String(f[k] ?? '').trim() && String(f[k]).trim().toLowerCase() !== String(dados[k] ?? '').trim().toLowerCase())
    .map((k) => `${k === 'ramo' ? rotuloRamo : k === 'razaoSocial' && f.tipoPessoa === 'PJ' ? 'Razão social' : ROTULO_LIDO[k]} (antes: ${k === 'tipoPessoa' ? (f.tipoPessoa === 'PJ' ? 'Jurídica' : 'Física') : f[k]})`);
  return { dados, trocados };
}

export function Fornecedores({ categoria }: { categoria: 'fornecedor' | 'credor' | 'cliente' }) {
  const t = TEXTOS[categoria];
  const base = categoria === 'cliente' ? '/adm/clientes' : '/adm/fornecedores';
  const [lista, setLista] = useState<Fornecedor[] | null>(null);
  const [form, setForm] = useState<Dados | null>(null);
  const [busca, setBusca] = useState('');
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  // Consulta do CNPJ na Receita: ao completar os 14 dígitos, preenche os campos que ainda estão vazios.
  const [consulta, setConsulta] = useState<{ estado: 'buscando' | 'ok' | 'erro'; texto: string } | null>(null);
  const ultimoCnpj = useRef('');
  const [trocados, setTrocados] = useState<string[]>([]);

  // Ao abrir ou fechar o formulário, zera o estado da consulta; o CNPJ já cadastrado não é consultado de novo.
  const formAberto = form !== null;
  const formId = form?.id;
  useEffect(() => {
    setConsulta(null);
    setTrocados([]);
    ultimoCnpj.current = formId ? (form?.cnpjCpf ?? '').replace(/\D/g, '') : '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formAberto, formId]);

  async function digitarDocumento(valor: string) {
    setForm((f) => (f ? { ...f, cnpjCpf: valor } : f));
    const digitos = valor.replace(/\D/g, '');
    if (digitos.length !== 14 || form?.tipoPessoa !== 'PJ') {
      if (digitos.length < 14) setConsulta(null);
      return;
    }
    if (digitos === ultimoCnpj.current) return;
    ultimoCnpj.current = digitos;
    setConsulta({ estado: 'buscando', texto: 'Consultando o CNPJ na Receita…' });
    try {
      const { dados } = await api<{ dados: Record<string, string> }>(`/adm/consulta-cnpj/${digitos}`);
      if (ultimoCnpj.current !== digitos) return;
      const preencher = (atual: string, novo: string) => (atual.trim() ? atual : novo ?? '');
      setForm((f) =>
        f
          ? {
              ...f,
              cnpjCpf: formatarDocumento(digitos),
              razaoSocial: preencher(f.razaoSocial, dados.razaoSocial),
              nomeFantasia: preencher(f.nomeFantasia, dados.nomeFantasia),
              ramo: preencher(f.ramo, dados.ramo),
              telefone: preencher(f.telefone, dados.telefone),
              email: preencher(f.email, dados.email),
              endereco: preencher(f.endereco, dados.endereco),
              cidade: preencher(f.cidade, dados.cidade),
              uf: preencher(f.uf, dados.uf),
            }
          : f,
      );
      const situacao = dados.situacao && dados.situacao.toUpperCase() !== 'ATIVA' ? ` Atenção: situação cadastral ${dados.situacao.toLowerCase()}.` : '';
      setConsulta({ estado: 'ok', texto: `Dados preenchidos pela Receita. Confira antes de salvar.${situacao}` });
    } catch (e) {
      if (ultimoCnpj.current !== digitos) return;
      ultimoCnpj.current = '';
      setConsulta({ estado: 'erro', texto: (e as Error).message });
    }
  }

  const carregar = useCallback(async () => {
    try {
      if (categoria === 'cliente') setLista((await api<{ clientes: Fornecedor[] }>('/adm/clientes')).clientes);
      else setLista((await api<{ fornecedores: Fornecedor[] }>(`/adm/fornecedores?categoria=${categoria}`)).fornecedores);
    } catch (e) {
      setErro((e as Error).message);
    }
  }, [categoria]);

  useEffect(() => {
    setLista(null);
    setForm(null);
    setAviso('');
    carregar();
  }, [carregar]);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setErro('');
    setAviso('');
    setOcupado(true);
    try {
      const { id, ...corpo } = form;
      if (id) await api(`${base}/${id}`, { metodo: 'PATCH', corpo });
      else await api(base, { corpo: categoria === 'cliente' ? corpo : { ...corpo, categoria } });
      setAviso(`${form.nomeFantasia || form.razaoSocial} ${id ? 'atualizado' : 'cadastrado'}.`);
      setForm(null);
      await carregar();
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  async function alternar(f: Fornecedor) {
    setOcupado(true);
    try {
      await api(`${base}/${f.id}`, { metodo: 'PATCH', corpo: { ativo: !f.ativo } });
      await carregar();
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  const termo = busca.trim().toLowerCase();
  const visiveis = (lista ?? []).filter(
    (f) => !termo || [f.razaoSocial, f.nomeFantasia, f.ramo, f.cnpjCpf, f.cidade].some((x) => (x ?? '').toLowerCase().includes(termo.replace(/[./-]/g, '')) || (x ?? '').toLowerCase().includes(termo)),
  );

  return (
    <>
      <div className="cabecalho">
        <div className="titulo">
          <h1>{t.titulo}</h1>
          <span className="muted">{t.sub}</span>
        </div>
        {!form && (
          <button className="btn btn-primario" type="button" onClick={() => setForm(VAZIO)}>
            {t.novo}
          </button>
        )}
      </div>
      {erro && <div className="alerta alerta-erro" role="alert">{erro}</div>}
      {aviso && <div className="alerta alerta-ok" role="status">{aviso}</div>}

      {form && (
        <form className="card form" onSubmit={salvar}>
          <h2>{form.id ? `Editar ${form.nomeFantasia || form.razaoSocial}` : t.novo}</h2>
          <LeituraIa
            key={form.id ?? 'novo'}
            entidade={categoria}
            aoLer={(d) =>
              // Se outro cadastro foi aberto durante a leitura, os dados são descartados.
              setForm((f) => {
                if (!f || f.id !== form.id) return f;
                if (!f.id) return mesclarLeitura(f, d);
                const r = lerNaEdicao(f, d, t.ramo.split(' (')[0]);
                setTrocados(r.trocados);
                return r.dados;
              })
            }
          />
          {trocados.length > 0 && (
            <div className="alerta alerta-aviso" role="status">
              O documento substituiu: {trocados.join('; ')}. Confira antes de salvar, ou clique em Cancelar para manter o cadastro como estava.
            </div>
          )}
          <div className="campos">
            <div className="campo">
              <span className="rotulo" id="f-pessoa">Pessoa</span>
              <div className="segmentado" role="group" aria-labelledby="f-pessoa">
                <button type="button" aria-pressed={form.tipoPessoa === 'PJ'} className={form.tipoPessoa === 'PJ' ? 'ativo' : ''} onClick={() => setForm({ ...form, tipoPessoa: 'PJ' })}>
                  Jurídica
                </button>
                <button type="button" aria-pressed={form.tipoPessoa === 'PF'} className={form.tipoPessoa === 'PF' ? 'ativo' : ''} onClick={() => setForm({ ...form, tipoPessoa: 'PF' })}>
                  Física
                </button>
              </div>
            </div>
            <div className="campo">
              <label htmlFor="f-doc">{form.tipoPessoa === 'PJ' ? 'CNPJ' : 'CPF'}</label>
              <input id="f-doc" className="mono" inputMode="numeric" value={form.cnpjCpf} onChange={(e) => digitarDocumento(e.target.value)} aria-describedby="f-doc-aj" />
              <span className={`ajuda${consulta?.estado === 'erro' ? ' tom-aviso' : ''}`} id="f-doc-aj" role="status">
                {consulta?.texto ?? (form.tipoPessoa === 'PJ' ? 'Ao digitar o CNPJ completo, os demais dados são preenchidos.' : '')}
              </span>
            </div>
            <div className="campo">
              <label htmlFor="f-razao">{form.tipoPessoa === 'PJ' ? 'Razão social' : 'Nome'}</label>
              <input id="f-razao" value={form.razaoSocial} onChange={(e) => setForm({ ...form, razaoSocial: e.target.value })} />
            </div>
            <div className="campo">
              <label htmlFor="f-fantasia">Nome fantasia / apelido</label>
              <input id="f-fantasia" value={form.nomeFantasia} onChange={(e) => setForm({ ...form, nomeFantasia: e.target.value })} />
            </div>
            <div className="campo">
              <label htmlFor="f-ramo">{t.ramo}</label>
              <input id="f-ramo" value={form.ramo} onChange={(e) => setForm({ ...form, ramo: e.target.value })} />
            </div>
            {categoria === 'fornecedor' && (
              <fieldset className="campo" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend>Atua com (define em quais cotações aparece)</legend>
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                  {ATUACOES_FORNECEDOR.map((a) => (
                    <label key={a.valor} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input
                        type="checkbox"
                        checked={form.atuacao.includes(a.valor)}
                        onChange={(e) => setForm({ ...form, atuacao: e.target.checked ? [...form.atuacao, a.valor] : form.atuacao.filter((x) => x !== a.valor) })}
                      />
                      {a.rotulo}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <div className="campo">
              <label htmlFor="f-tel">Telefone</label>
              <input id="f-tel" inputMode="tel" value={form.telefone} onChange={(e) => setForm({ ...form, telefone: e.target.value })} />
            </div>
            <div className="campo">
              <label htmlFor="f-email">E-mail</label>
              <input id="f-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div className="campo">
              <label htmlFor="f-endereco">Endereço completo (para contratos)</label>
              <input id="f-endereco" maxLength={300} value={form.endereco} onChange={(e) => setForm({ ...form, endereco: e.target.value })} placeholder="Rua, número, bairro, cidade/UF, CEP" />
            </div>
            <div className="campo">
              <label htmlFor="f-cidade">Cidade</label>
              <input id="f-cidade" value={form.cidade} onChange={(e) => setForm({ ...form, cidade: e.target.value })} />
            </div>
            <div className="campo">
              <label htmlFor="f-uf">UF</label>
              <input id="f-uf" maxLength={2} value={form.uf} onChange={(e) => setForm({ ...form, uf: e.target.value.toUpperCase() })} />
            </div>
            <div className="campo">
              <label htmlFor="f-pix">Chave PIX</label>
              <input id="f-pix" value={form.chavePix} onChange={(e) => setForm({ ...form, chavePix: e.target.value })} />
            </div>
          </div>
          <div className="campo">
            <label htmlFor="f-obs">Observações</label>
            <input id="f-obs" value={form.observacoes} onChange={(e) => setForm({ ...form, observacoes: e.target.value })} />
          </div>
          <div className="acoes">
            <button className="btn btn-primario" type="submit" disabled={ocupado}>
              {form.id ? 'Salvar alterações' : 'Cadastrar'}
            </button>
            <button className="btn btn-secundario" type="button" onClick={() => setForm(null)}>
              Cancelar
            </button>
          </div>
        </form>
      )}

      <div className="filtros">
        <input className="busca" style={{ marginLeft: 0 }} type="search" aria-label="Buscar" placeholder="Buscar nome, CNPJ, ramo ou cidade" value={busca} onChange={(e) => setBusca(e.target.value)} />
      </div>

      <div className="card tabela-caixa">
        {!lista ? (
          <p className="muted">Carregando…</p>
        ) : visiveis.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>{lista.length ? 'Nenhum cadastro encontrado na busca.' : t.vazio}</p>
        ) : (
          <table className="tabela">
            <thead>
              <tr>
                <th>Nome</th>
                <th>CNPJ / CPF</th>
                <th>{categoria === 'fornecedor' ? 'Ramo' : categoria === 'cliente' ? 'Segmento' : 'Natureza'}</th>
                <th>Contato</th>
                <th>Cidade</th>
                <th><span style={{ position: 'absolute', left: -9999 }}>Ações</span></th>
              </tr>
            </thead>
            <tbody>
              {visiveis.map((f) => (
                <tr key={f.id} style={f.ativo ? undefined : { opacity: 0.6 }}>
                  <td>
                    {f.nomeFantasia || f.razaoSocial}
                    {f.nomeFantasia && <div className="small muted">{f.razaoSocial}</div>}
                  </td>
                  <td className="mono small">{formatarDocumento(f.cnpjCpf)}</td>
                  <td className="small">{f.ramo ?? '—'}</td>
                  <td className="small">{[f.telefone, f.email].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="small">{[f.cidade, f.uf].filter(Boolean).join(' / ') || '—'}</td>
                  <td>
                    <div className="acoes" style={{ flexWrap: 'nowrap' }}>
                      <button className="btn btn-link" type="button" onClick={() => { setForm(paraDados(f)); window.scrollTo({ top: 0 }); }}>
                        Editar
                      </button>
                      <button className="btn btn-link" type="button" disabled={ocupado} onClick={() => alternar(f)}>
                        {f.ativo ? 'Desativar' : 'Reativar'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
