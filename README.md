# Jurere Padel · Gestão do Clube

Aplicação web leve para operação diária do clube: clientes, jogos, produtos, comandas, reservas de quadra e histórico. Feita com JavaScript, HTML, CSS, Vite e Supabase. O frontend é estático e pode ser publicado no GitHub Pages.

**Acessar o sistema web:** [Jurere Padel · Gestão do Clube](https://murilobiscaro.github.io/jurere-padel/)

## Requisitos

- Node.js 22 ou superior e npm.
- Projeto Supabase.
- Repositório GitHub com GitHub Pages habilitado para GitHub Actions.

## Executar localmente

1. Copie `.env.example` para `.env.local`.
2. Preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` com a URL e a chave publicável/anon do seu projeto.
3. No SQL Editor do Supabase, execute `supabase/schema.sql`.
4. No Supabase, mantenha desabilitado o cadastro público de usuários e crie os acessos da equipe em **Authentication → Users**. Qualquer conta autenticada deste projeto compartilha os dados do clube.
5. Execute `npm install` e `npm run dev`.

Sem configuração do Supabase, a página inicial mostra os passos de configuração. O app exige autenticação para ler e alterar dados.

## Publicar no GitHub Pages

1. Envie o projeto para um repositório GitHub e use a branch `main`.
2. Em **Settings → Secrets and variables → Actions → Variables**, crie:
   - `VITE_SUPABASE_URL`: URL do projeto.
   - `VITE_SUPABASE_ANON_KEY`: chave publicável (anon) do projeto.
3. Em **Settings → Pages**, selecione **GitHub Actions** como origem.
4. Faça push para `main` ou execute o workflow **Publicar no GitHub Pages** manualmente.

O workflow roda os testes, gera o site e publica o diretório `dist`. Para repositórios de projeto, a configuração do Vite ajusta automaticamente o caminho base. O endereço permitido no Supabase Auth deve incluir a URL de produção e a URL local de desenvolvimento.

## Segurança

- O navegador usa somente `VITE_SUPABASE_URL` e a chave publicável/anon. Ela não é uma chave privada; o controle de acesso é feito por autenticação e RLS.
- **Nunca** inclua `service_role`, senha de banco ou qualquer segredo em `VITE_*`, no código, no histórico Git ou nas variáveis do frontend. Variáveis `VITE_*` são incorporadas ao JavaScript público durante o build.
- RLS é ativado nas tabelas do esquema. As reservas e pagamentos são validados em funções transacionais no banco; a reserva bloqueia sobreposição por quadra/data mesmo quando dois usuários tentam reservar ao mesmo tempo.
- Não habilite o cadastro público: as políticas permitem que usuários autenticados da equipe operem os mesmos dados do clube. Crie e remova acessos pelo painel do Supabase.

## Funcionalidades

- Início com visão rápida de reservas do dia, clientes, comandas abertas e quadras.
- Clientes: cadastrar, editar, excluir e pesquisar por nome/categoria; categoria esportiva opcional entre Open, 2, 3, 4, 5, 6 e Iniciante.
- Jogos: registrar, editar e excluir partidas; adicionar vários clientes responsáveis e dividir o valor do horário, lançando uma parte em cada comanda individual.
- Produtos e bebidas: cadastrar, editar, atualizar preços, pesquisar, ativar/desativar e organizar por bebidas, alimentos, acessórios, outros ou horário de quadra.
- Comandas: criar por cliente, adicionar produtos/jogos, ajustar quantidades, calcular total, registrar pagamentos parciais ou totais, cancelar e filtrar por cliente/data.
- Agenda: grade de 30 minutos, reservas das 00:00 às 23:59 (mesmo dia, de 30 minutos até 24 horas), prévia do horário final durante a seleção, seleção de quadra e bloqueio transacional de sobreposição entre reservas e jogos na mesma quadra. Cancelar uma reserva libera o horário.
- Histórico: consulta simples de reservas, jogos e comandas com filtro por cliente e data.

O esquema inicial semeia quatro quadras (Quadra 1–4). Se o clube tiver outra quantidade, ajuste os registros em `courts` no Supabase. Reservas estão disponíveis entre 00:00 e 23:59 do mesmo dia; altere a função `save_booking` em `supabase/schema.sql` para mudar essa janela.

## Testes e build

- `npm test`: testes unitários das regras de horário e conflitos.
- `npm run build`: verifica e gera a versão estática em `dist`.
- `npm run preview`: visualiza localmente a versão gerada.
