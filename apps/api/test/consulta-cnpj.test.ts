import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consultarCnpj, dadosDoCnpj } from '../src/lib/consulta-cnpj.ts';

test('dadosDoCnpj: converte a resposta da Receita nos campos do cadastro', () => {
  const d = dadosDoCnpj('11222333000181', {
    razao_social: 'ALFA CONCRETO LTDA',
    nome_fantasia: 'ALFA CONCRETO',
    cnae_fiscal_descricao: 'Fabricação de cimento',
    ddd_telefone_1: '6232221111',
    email: 'CONTATO@ALFA.COM.BR',
    descricao_tipo_de_logradouro: 'RUA',
    logradouro: 'DAS FLORES',
    numero: '120',
    complemento: 'SALA 2',
    bairro: 'CENTRO',
    municipio: 'GOIANIA',
    uf: 'GO',
    cep: '74000000',
    descricao_situacao_cadastral: 'ATIVA',
  });
  assert.equal(d.razaoSocial, 'ALFA CONCRETO LTDA');
  assert.equal(d.nomeFantasia, 'Alfa Concreto');
  assert.equal(d.ramo, 'Fabricação de Cimento');
  assert.equal(d.telefone, '(62) 3222-1111');
  assert.equal(d.email, 'contato@alfa.com.br');
  assert.equal(d.endereco, 'Rua das Flores, 120 (Sala 2), Centro, Goiania/GO, CEP 74000-000');
  assert.equal(d.cidade, 'Goiania');
  assert.equal(d.uf, 'GO');
  assert.equal(d.situacao, 'ATIVA');
});

test('dadosDoCnpj: campos ausentes viram texto vazio, sem "undefined"', () => {
  const d = dadosDoCnpj('11222333000181', { razao_social: 'BETA SERVICOS' });
  assert.equal(d.nomeFantasia, '');
  assert.equal(d.telefone, '');
  assert.equal(d.endereco, '');
  assert.equal(d.email, '');
});

test('consultarCnpj: número inválido é recusado antes de qualquer consulta externa', async () => {
  await assert.rejects(consultarCnpj('123'), { status: 400 });
  await assert.rejects(consultarCnpj('11.111.111/1111-11'), { status: 400 });
});
