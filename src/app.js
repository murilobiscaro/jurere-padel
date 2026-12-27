import './app.css'
import { createClient } from '@supabase/supabase-js'
import { calculateEndTime, hasBookingConflict } from './domain.js'

const env = import.meta.env
const logoUrl = `${env.BASE_URL}jurere-padel-logo.png`
const supabaseUrl = env.VITE_SUPABASE_URL
const supabaseKey = env.VITE_SUPABASE_ANON_KEY
const configured = Boolean(supabaseUrl && supabaseKey)
const supabase = configured ? createClient(supabaseUrl, supabaseKey) : null
const app = document.querySelector('#app')
const navItems = [
  ['home', 'Início', '⌂'], ['clients', 'Clientes', '♙'], ['games', 'Jogos', '⌁'],
  ['products', 'Produtos e bebidas', '▤'], ['orders', 'Comandas', '▣'],
  ['schedule', 'Agenda das Quadras', '▦'], ['history', 'Histórico', '◷'],
]
const state = { page: 'home', user: null, recoveringPassword: false, data: emptyData(), modal: '', selectedOrder: null, day: today(), search: '', dateFilter: '' }
let toastTimer = null
let lastUserId = null
const pendingConsumptionChanges = new Map()

function emptyData() { return { clients: [], courts: [], products: [], bookings: [], games: [], orders: [], items: [], payments: [] } }
function today() { return localDate(new Date()) }
function localDate(date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` }
function escapeHtml(value = '') { return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]) }
function money(value) { return Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) }
function dateBR(value) { return value ? new Date(`${value}T12:00:00`).toLocaleDateString('pt-BR') : '—' }
function time(value) { return String(value || '').slice(0, 5) }
function byId(list, id) { return list.find((item) => item.id === id) }
function toast(message, error = false) {
  const el = document.querySelector('.toast')
  if (!el) return
  if (toastTimer) window.clearTimeout(toastTimer)
  el.textContent = message
  el.className = `toast visible${error ? ' error' : ''}`
  toastTimer = window.setTimeout(() => { el.className = 'toast'; toastTimer = null }, error ? 6000 : 3500)
}
function friendlyError(error, fallback = 'Não foi possível concluir a ação.') {
  const message = String(error?.message || '').toLowerCase()
  if (message.includes('rate limit') || message.includes('too many emails')) {
    return 'O envio de e-mails atingiu o limite temporário. Aguarde antes de tentar de novo e evite clicar repetidamente. Você também pode usar o convite de acesso que já recebeu.'
  }
  if (message.includes('failed to fetch') || message.includes('networkerror')) {
    return 'Não foi possível conectar ao Supabase. Verifique sua internet ou se o projeto Supabase está ativo.'
  }
  if (message.includes('permission denied') || message.includes('row-level security')) {
    return `Sem permissão no banco de dados. Verifique sua sessão e as políticas RLS no Supabase. (${error?.message || ''})`
  }
  if (message.includes('jwt expired') || message.includes('invalid jwt')) {
    return 'Sua sessão expirou. Saia e entre novamente no sistema.'
  }
  return error?.message || fallback
}
function setFormError(form, message = '') {
  const box = form?.querySelector('[data-form-error]')
  if (!box) return
  box.textContent = message
  box.hidden = !message
}
function icon(name) {
  const paths = {
    home: '<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2h-4v-7H9v7H5a2 2 0 0 1-2-2z"/>',
    clients: '<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    games: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.7c4.6 1.7 7.2 5.8 7.2 10.3 0 1.1-.2 2.1-.5 3.1M18.4 5.7c-4.6 1.7-7.2 5.8-7.2 10.3 0 1.1.2 2.1.5 3.1"/>',
    products: '<path d="M8 3h8m-7 0v4l-3 3v10a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V10l-3-3V3M7 11h10"/>',
    orders: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6m-6 4h6m-6 4h3"/>',
    schedule: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18m-12 4h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01"/>',
    history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2M4 4v5h5"/>',
  }
  return `<span class="nav-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths[name] || ''}</svg></span>`
}

async function loadData() {
  if (!supabase || !state.user) return
  const requests = ['clients', 'courts', 'products', 'bookings', 'games', 'orders', 'order_items', 'payments']
    .map((table) => supabase.from(table).select('*').order('created_at', { ascending: false }).limit(500))
  const results = await Promise.all(requests)
  const keys = ['clients', 'courts', 'products', 'bookings', 'games', 'orders', 'items', 'payments']
  const failed = results.find((result) => result.error)
  if (failed) throw failed.error
  state.data = Object.fromEntries(keys.map((key, index) => [key, results[index].data || []]))
  render()
}

function renderSetup() {
  app.innerHTML = `<main class="setup-screen"><div class="setup-card"><div class="brand-mark">JP</div><span class="eyebrow">JURERÊ PADEL · GESTÃO</span><h1>Seu clube, organizado.</h1><p>Conecte um projeto Supabase para iniciar. As credenciais públicas são configuradas no ambiente de build; nunca use a chave <strong>service_role</strong> no navegador.</p><div class="setup-steps"><span>1</span><div><b>Crie o projeto Supabase</b><small>Execute o script em <strong>supabase/schema.sql</strong>.</small></div><span>2</span><div><b>Configure as variáveis</b><small>VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.</small></div><span>3</span><div><b>Publique pelo GitHub Actions</b><small>Adicione as mesmas variáveis nas configurações do repositório.</small></div></div><div class="notice">A chave anon/publishable pode estar no frontend quando o RLS estiver ativo. A chave service_role é privada e não deve ser compartilhada.</div></div></main>`
}

function renderLogin() {
  app.innerHTML = `<main class="login-screen"><div class="login-art"><div class="brand-mark">JP</div><div class="art-copy"><span>CLUBE JURERÊ</span><h1>O jogo acontece<br>na quadra. O resto,<br><em>deixa com a gente.</em></h1><p>Gestão simples para aproveitar melhor cada partida.</p></div><span class="court-lines"></span></div><div class="login-panel"><div class="login-form-wrap"><span class="eyebrow">ÁREA DA EQUIPE</span><h2>Bem-vindo de volta</h2><p>Entre para acessar a gestão do clube.</p><form id="auth-form"><label>E-mail<input name="email" type="email" autocomplete="email" required placeholder="voce@clube.com"></label><label>Senha<input name="password" type="password" autocomplete="current-password" required minlength="6" placeholder="Sua senha"></label><button class="button primary full" type="submit">Entrar <span>→</span></button><button class="text-button" type="button" data-action="forgot-password">Esqueci minha senha</button></form><small class="login-help">Acesso criado pela administração do Supabase.</small></div><div class="login-foot">JURERÊ PADEL <span>GESTÃO DO CLUBE</span></div></div></main><div class="toast"></div>`
}

function renderPasswordRecovery() {
  app.innerHTML = `<main class="login-screen"><div class="login-art"><div class="brand-mark">JP</div><div class="art-copy"><span>CLUBE JURERÊ</span><h1>Uma nova senha<br>e você volta<br><em>para o jogo.</em></h1><p>Escolha uma senha nova e exclusiva para sua conta.</p></div><span class="court-lines"></span></div><div class="login-panel"><div class="login-form-wrap"><span class="eyebrow">RECUPERAÇÃO DE ACESSO</span><h2>Defina sua senha</h2><p>Crie uma senha nova. Não reutilize a senha que você compartilhou no chat.</p><form id="password-recovery-form"><label>Nova senha<input name="password" type="password" autocomplete="new-password" required minlength="10" placeholder="Pelo menos 10 caracteres"></label><label>Confirme a nova senha<input name="confirmation" type="password" autocomplete="new-password" required minlength="10" placeholder="Digite novamente"></label><button class="button primary full" type="submit">Salvar nova senha <span>→</span></button></form></div><div class="login-foot">JURERÊ PADEL <span>GESTÃO DO CLUBE</span></div></div></main><div class="toast"></div>`
}

function render() {
  if (!configured) return renderSetup()
  if (!state.user) return renderLogin()
  const active = navItems.find(([id]) => id === state.page)
  app.innerHTML = `<aside class="sidebar"><a href="#home" class="brand" aria-label="Jurerê Padel"><img class="brand-logo" src="${logoUrl}" alt="Jurerê Padel"></a><div class="side-label">MENU PRINCIPAL</div><nav>${navItems.map(([id, label]) => `<button class="nav-link ${state.page === id ? 'active' : ''}" data-page="${id}">${icon(id)}<span>${label}</span>${id === 'orders' && openOrdersCount() ? `<i>${openOrdersCount()}</i>` : ''}</button>`).join('')}</nav><div class="sidebar-bottom"><div class="club-chip"><span class="status-dot"></span><span><b>Clube Jurere</b><small>Operação ativa</small></span></div><button class="user-row" data-action="logout"><span class="avatar">${escapeHtml((state.user.email || 'U')[0].toUpperCase())}</span><span class="user-info"><b>${escapeHtml(state.user.email || 'Equipe')}</b><small>Sair da conta</small></span><span class="logout-icon">↗</span></button></div></aside><main class="main-area"><header class="topbar"><div class="mobile-brand"><img class="brand-logo" src="${logoUrl}" alt="Jurerê Padel"></div><div class="breadcrumbs">Clube <span>/</span> <b>${active[1]}</b></div><div class="topbar-right"><span class="today-label">${new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}</span><button class="icon-button" aria-label="Notificações">♧</button><span class="avatar top-avatar">${escapeHtml((state.user.email || 'U')[0].toUpperCase())}</span></div></header><section class="page-content">${renderPage()}</section></main><div class="toast" role="status"></div><div id="modal-root"></div>`
}

function pageHeading(title, subtitle, action = '') { return `<div class="page-heading"><div><span class="eyebrow">JURERÊ PADEL · OPERAÇÃO</span><h1>${title}</h1><p>${subtitle}</p></div>${action}</div>` }
function actionButton(label, action, iconText = '+') { return `<button class="button primary" data-action="${action}"><span class="button-plus">${iconText}</span>${label}</button>` }
function searchBox(placeholder = 'Buscar...') { return `<label class="search-box"><span>⌕</span><input data-search placeholder="${placeholder}" value="${escapeHtml(state.search)}"></label>` }
function dateFilterBox() { return `<label class="search-box date-filter"><span>◷</span><input type="date" data-date-filter aria-label="Filtrar por data" value="${escapeHtml(state.dateFilter)}"></label>` }
function openOrdersCount() { return state.data.orders.filter((order) => order.status !== 'paid' && order.status !== 'cancelled').length }
function renderPage() {
  const pages = { home: renderHome, clients: renderClients, games: renderGames, products: renderProducts, orders: renderOrders, schedule: renderSchedule, history: renderHistory }
  return pages[state.page]()
}

function renderHome() {
  const activeOrders = state.data.orders
    .filter((order) => !['paid', 'cancelled'].includes(order.status))
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))

  const cards = activeOrders.map((order) => {
    const clientName = byId(state.data.clients, order.client_id)?.name || 'Cliente sem cadastro'
    const lines = state.data.items.filter((line) => line.order_id === order.id)
    const quantity = lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0)
    const orderNumber = order.number || order.id.slice(0, 6)
    return `<article class="command-card" data-order-id="${order.id}">
      <button class="command-card-open" data-action="open-order" data-id="${order.id}" aria-label="Abrir comanda ${escapeHtml(orderNumber)} de ${escapeHtml(clientName)}">
        <span class="command-card-top"><span class="command-number">Abertura: ${dateBR(order.created_at?.slice(0, 10))}</span><span class="status-badge available">Em aberto</span></span>
        <strong class="command-client">${escapeHtml(clientName)}</strong>
        <span class="command-card-details" data-command-items>${quantity} ${quantity === 1 ? 'item' : 'itens'} na comanda</span>
        <span class="command-card-total" data-command-total>${money(orderTotal(order.id))}</span>
      </button>
      <div class="command-actions"><button class="button primary command-add" data-action="add-order-item" data-id="${order.id}"><span class="button-plus">+</span> Adicionar consumo</button><button class="button secondary command-finish" data-action="review-order" data-id="${order.id}">Finalizar</button></div>
    </article>`
  }).join('')

  return `<div class="command-home">
    <header class="command-home-heading">
      <div><span class="eyebrow">ATENDIMENTO</span><div class="command-home-title"><h1>Comandas abertas</h1><span class="command-count">${activeOrders.length}</span><span class="command-home-label">em atendimento</span></div></div>
      <button class="button primary" data-action="new-order"><span class="button-plus">+</span> Abrir comanda</button>
    </header>
    ${activeOrders.length ? `<section class="command-board" aria-label="Comandas em atendimento">${cards}</section>` : `<section class="command-empty"><span class="command-empty-icon">+</span><h2>Nenhuma comanda aberta</h2><p>Quando abrir uma comanda, ela aparecera aqui para facilitar o atendimento.</p><button class="button primary" data-action="new-order"><span class="button-plus">+</span> Abrir primeira comanda</button></section>`}
  </div>`
}

function renderClients() {
  const rows = state.data.clients.filter((client) => client.name.toLowerCase().includes(state.search.toLowerCase()) || (client.playing_category || '').toLowerCase().includes(state.search.toLowerCase()))
  return `${pageHeading('Clientes', 'Uma base simples para cuidar bem de cada partida.', actionButton('Novo cliente', 'new-client'))}<section class="panel data-panel"><div class="table-toolbar"><div class="result-count">${rows.length} ${rows.length === 1 ? 'cliente' : 'clientes'}</div>${searchBox('Buscar por nome ou categoria')}</div>${rows.length ? `<div class="table-wrap mobile-card-table mobile-client-table"><table><thead><tr><th>CLIENTE</th><th>CATEGORIA</th><th></th></tr></thead><tbody>${rows.map((row) => `<tr><td data-label="Cliente"><div class="person-cell"><span class="avatar soft">${escapeHtml(row.name[0]?.toUpperCase() || 'C')}</span><b>${escapeHtml(row.name)}</b></div></td><td data-label="Categoria">${escapeHtml(row.playing_category || '—')}</td><td class="row-actions" data-label=""><button data-action="edit-client" data-id="${row.id}" aria-label="Editar">Editar</button><button class="danger-text" data-action="delete-client" data-id="${row.id}" aria-label="Excluir">Excluir</button></td></tr>`).join('')}</tbody></table></div>` : empty('♙', 'Nenhum cliente encontrado', 'Cadastre o primeiro cliente ou ajuste a busca.', 'new-client', 'Cadastrar cliente')}</section>`
}

function renderGames() {
  const rows = state.data.games.filter((game) => !state.search || `${byId(state.data.clients, game.client_id)?.name || ''} ${(game.responsible_client_ids || []).map((id) => byId(state.data.clients, id)?.name || '').join(' ')}`.toLocaleLowerCase().includes(state.search.toLocaleLowerCase()))
  return `${pageHeading('Jogos', 'Registre partidas e divida o valor do horário entre os responsáveis.', actionButton('Registrar jogo', 'new-game'))}<section class="panel data-panel"><div class="table-toolbar"><div class="result-count">${rows.length} jogos registrados</div>${searchBox('Buscar por responsável')}</div>${rows.length ? `<div class="table-wrap mobile-card-table mobile-game-table"><table><thead><tr><th>DATA</th><th>RESPONSÁVEIS</th><th>QUADRA</th><th>HORÁRIO</th><th>DURAÇÃO</th><th>VALOR</th><th></th></tr></thead><tbody>${rows.map((game) => { const responsibleNames = (game.responsible_client_ids || []).map((id) => byId(state.data.clients, id)?.name).filter(Boolean); return `<tr><td data-label="Data">${dateBR(game.date)}</td><td data-label="Responsáveis">${escapeHtml(responsibleNames.length ? responsibleNames.join(', ') : byId(state.data.clients, game.client_id)?.name || '—')}</td><td data-label="Quadra">${escapeHtml(byId(state.data.courts, game.court_id)?.name || '—')}</td><td data-label="Horário">${time(game.start_time)}${game.end_time ? ` – ${time(game.end_time)}` : ''}</td><td data-label="Duração">${game.hours}h</td><td data-label="Valor"><b>${money(game.price)}</b></td><td class="row-actions" data-label=""><button data-action="edit-game" data-id="${game.id}">Editar</button><button class="danger-text" data-action="delete-game" data-id="${game.id}">Excluir</button></td></tr>` }).join('')}</tbody></table></div>` : empty('⌁', 'Ainda não há jogos', 'Registre uma partida para manter o histórico do clube.', 'new-game', 'Registrar jogo')}</section>`
}

function renderProducts() {
  const rows = state.data.products.filter((product) => !state.search || product.name.toLowerCase().includes(state.search.toLowerCase()))
  return `${pageHeading('Produtos e bebidas', 'Gerencie o que está disponível no balcão do clube.', actionButton('Novo produto', 'new-product'))}<section class="panel data-panel"><div class="table-toolbar"><div class="result-count">${rows.length} produtos</div>${searchBox('Buscar produto')}</div>${rows.length ? `<div class="table-wrap mobile-card-table mobile-product-table"><table><thead><tr><th>PRODUTO</th><th>CATEGORIA</th><th>PREÇO</th><th>STATUS</th><th></th></tr></thead><tbody>${rows.map((product) => `<tr class="${product.active ? '' : 'inactive-row'}"><td data-label="Produto"><b>${escapeHtml(product.name)}</b></td><td data-label="Categoria">${escapeHtml(product.category || 'Outros')}</td><td data-label="Preço"><b>${money(product.price)}</b></td><td data-label="Status"><span class="status-badge ${product.active ? 'available' : 'closed'}">${product.active ? 'Disponível' : 'Desativado'}</span></td><td class="row-actions" data-label=""><button data-action="edit-product" data-id="${product.id}">Editar</button><button class="${product.active ? 'danger-text' : ''}" data-action="toggle-product" data-id="${product.id}">${product.active ? 'Desativar' : 'Ativar'}</button><button class="danger-text" data-action="delete-product" data-id="${product.id}">Excluir</button></td></tr>`).join('')}</tbody></table></div>` : empty('▤', 'Nenhum produto cadastrado', 'Adicione bebidas e produtos para usar nas comandas.', 'new-product', 'Adicionar produto')}</section>`
}

function renderOrders() {
  const order = byId(state.data.orders, state.selectedOrder)
  if (order) return renderOrderDetail(order)
  const rows = state.data.orders
    .filter((item) => item.status !== 'cancelled')
    .filter((item) => !state.search || (byId(state.data.clients, item.client_id)?.name || '').toLowerCase().includes(state.search.toLowerCase()))
    .filter((item) => !state.dateFilter || item.created_at?.slice(0, 10) === state.dateFilter)
  return `${pageHeading('Comandas', 'Consumo e jogos do cliente, sem complicação.', actionButton('Nova comanda', 'new-order'))}<section class="panel data-panel"><div class="table-toolbar"><div class="result-count">${rows.length} comandas</div><div class="toolbar-filters">${searchBox('Filtrar por cliente')}${dateFilterBox()}</div></div>${rows.length ? `<div class="table-wrap mobile-card-table mobile-order-table"><table><thead><tr><th>COMANDA</th><th>CLIENTE</th><th>ABERTA EM</th><th>ITENS</th><th>TOTAL</th><th>STATUS</th><th></th></tr></thead><tbody>${rows.map((item) => { const items = state.data.items.filter((line) => line.order_id === item.id); return `<tr><td data-label="Comanda"><span class="order-number">#${escapeHtml(item.number || item.id.slice(0, 6))}</span></td><td data-label="Cliente"><b>${escapeHtml(byId(state.data.clients, item.client_id)?.name || 'Cliente removido')}</b></td><td data-label="Aberta em">${dateBR(item.created_at?.slice(0, 10))}</td><td data-label="Itens">${items.reduce((sum, line) => sum + line.quantity, 0)} itens</td><td data-label="Total"><b>${money(orderTotal(item.id))}</b></td><td data-label="Status">${statusBadge(item.status)}</td><td class="row-actions" data-label=""><button data-action="open-order" data-id="${item.id}">Abrir</button><button class="danger-text" data-action="delete-order" data-id="${item.id}">Excluir</button></td></tr>` }).join('')}</tbody></table></div>` : empty('▣', 'Nenhuma comanda encontrada', 'Ajuste os filtros ou crie uma nova comanda.', 'new-order', 'Abrir comanda')}</section>`
}

function orderTotal(orderId) { return state.data.items.filter((item) => item.order_id === orderId).reduce((sum, item) => sum + Number(item.unit_price) * Number(item.quantity), 0) }
function renderOrderDetail(order) {
  const editable = ['open', 'partial'].includes(order.status)
  const lines = state.data.items.filter((item) => item.order_id === order.id)
  const total = orderTotal(order.id)
  const paid = state.data.payments.filter((payment) => payment.order_id === order.id).reduce((sum, payment) => sum + Number(payment.amount), 0)
  return `${pageHeading(`<button class="back-link" data-action="back-orders">←</button> Abertura: ${dateBR(order.created_at?.slice(0, 10))}`, escapeHtml(byId(state.data.clients, order.client_id)?.name || 'Cliente'), `<div class="heading-actions"><button class="button secondary" data-action="add-order-item" data-id="${order.id}">+ Produto ou jogo</button><button class="button primary" data-action="pay-order" data-id="${order.id}">Registrar pagamento</button></div>`)}<div class="order-layout"><section class="panel order-lines"><div class="panel-heading"><div><span class="eyebrow">CONSUMO</span><h2>Itens da comanda</h2></div>${statusBadge(order.status)}</div>${lines.length ? `<div class="order-item-list">${lines.map((line) => `<div class="order-line"><div><b>${escapeHtml(line.description)}</b><small>${money(line.unit_price)} por unidade</small></div><div class="quantity-control"><button data-action="quantity" data-id="${line.id}" data-delta="-1">&minus;</button><span>${line.quantity}</span><button data-action="quantity" data-id="${line.id}" data-delta="1">+</button></div><b>${money(line.unit_price * line.quantity)}</b><button class="remove-item" data-action="remove-item" data-id="${line.id}" aria-label="Remover">×</button></div>`).join('')}</div>` : `<div class="empty-state compact"><span>▣</span><b>Comanda vazia</b><small>Adicione um produto ou jogo.</small></div>`}<div class="order-total"><span>Total</span><strong>${money(total)}</strong></div><div class="payment-summary"><span>Pago até agora</span><b>${money(paid)}</b><span>Saldo</span><b>${money(Math.max(0, total - paid))}</b></div></section><aside class="panel order-summary"><span class="eyebrow">RESUMO</span><h2>Fechamento</h2><div class="summary-row"><span>Subtotal</span><b>${money(total)}</b></div><div class="summary-row"><span>Pagamentos</span><b>${money(paid)}</b></div><div class="summary-total"><span>Saldo restante</span><strong>${money(Math.max(0, total - paid))}</strong></div><div class="summary-actions"><button class="button primary full" data-action="pay-order" data-id="${order.id}">Registrar pagamento</button><button class="text-button danger-text" data-action="cancel-order" data-id="${order.id}">Cancelar comanda</button><button class="text-button danger-text" data-action="delete-order" data-id="${order.id}">Excluir comanda</button></div></aside></div>`
}

function renderSchedule() {
  const courts = state.data.courts.filter((court) => court.active !== false)
  const bookings = state.data.bookings.filter((booking) => booking.date === state.day && booking.status !== 'cancelled')
  const hours = Array.from({ length: 48 }, (_, index) => { const mins = index * 30; return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}` })
  const bookingAt = (court, slot) => bookings.find((item) => item.court_id === court.id && item.start_time <= `${slot}:00` && item.end_time > `${slot}:00`)
  const desktopGrid = `<div class="schedule-grid" style="--court-count:${Math.max(courts.length, 1)}"><div class="time-head">HORÁRIO</div>${courts.map((court) => `<div class="court-head"><b>${escapeHtml(court.name)}</b><small>Quadra</small></div>`).join('') || '<div class="court-head">Cadastre quadras no banco</div>'}${hours.map((slot) => `<div class="time-cell ${slot.endsWith(':00') ? 'hour-mark' : ''}">${slot}</div>${courts.map((court) => { const booking = bookingAt(court, slot); const starts = booking && time(booking.start_time) === slot; return `<button class="slot-cell ${booking ? 'is-booked' : ''} ${starts ? 'slot-start' : ''} ${slot.endsWith(':00') ? 'hour-mark' : ''}" ${booking ? `data-action="booking-details" data-id="${booking.id}" title="${escapeHtml(byId(state.data.clients, booking.client_id)?.name || booking.customer_name || 'Reserva')}"` : `data-action="slot-book" data-court="${court.id}" data-time="${slot}"`} aria-label="${escapeHtml(court.name)}, ${slot}${booking ? ', reservado' : ', livre'}">${starts ? `<span>${escapeHtml(byId(state.data.clients, booking.client_id)?.name || booking.customer_name || 'Reservado')}</span><small>${time(booking.start_time)}–${time(booking.end_time)}</small>` : ''}</button>` }).join('')}`).join('')}</div>`
  const mobileList = courts.length ? hours.map((slot) => `<div class="mobile-schedule-slot"><b class="mobile-schedule-time">${slot}</b><div class="mobile-schedule-courts">${courts.map((court) => { const booking = bookingAt(court, slot); const starts = booking && time(booking.start_time) === slot; const client = booking ? byId(state.data.clients, booking.client_id)?.name || booking.customer_name || 'Reservado' : ''; return `<button class="mobile-court-slot ${booking ? 'is-booked' : ''}" ${booking ? `data-action="booking-details" data-id="${booking.id}"` : `data-action="slot-book" data-court="${court.id}" data-time="${slot}"`}><b>${escapeHtml(court.name)}</b><span>${booking ? starts ? `${escapeHtml(client)} · ${time(booking.start_time)}–${time(booking.end_time)}` : 'Reservado' : 'Livre'}</span></button>` }).join('')}</div></div>`).join('') : '<p class="schedule-note">Cadastre uma quadra para montar a agenda.</p>'
  return `${pageHeading('Agenda das Quadras', 'Horários em blocos de 30 minutos. Toque em um espaço livre para reservar.', actionButton('Nova reserva', 'new-booking'))}<div class="schedule-tools"><div class="date-picker"><button class="icon-button" data-action="day-shift" data-delta="-1">‹</button><label><span>⌑</span><input type="date" data-day value="${state.day}"></label><button class="icon-button" data-action="day-shift" data-delta="1">›</button><button class="today-button" data-action="day-today">Hoje</button></div><div class="legend"><span><i class="legend-free"></i> Livre</span><span><i class="legend-booked"></i> Reservado</span></div></div><section class="panel schedule-panel"><div class="schedule-scroll desktop-schedule">${desktopGrid}</div><div class="mobile-schedule">${mobileList}</div></section><p class="schedule-note">Reservas na mesma quadra não podem se sobrepor. Quadras diferentes podem ter reservas simultâneas.</p>`
}

function renderHistory() {
  const all = [
    ...state.data.bookings.filter((booking) => booking.status !== 'cancelled').map((item) => ({ ...item, kind: 'Reserva' })),
    ...state.data.games.map((item) => ({ ...item, kind: 'Jogo' })),
    ...state.data.orders.map((item) => ({ ...item, kind: 'Comanda', date: item.created_at?.slice(0, 10), start_time: '', client_id: item.client_id })),
  ].sort((a, b) => `${b.date || ''}${b.start_time || ''}`.localeCompare(`${a.date || ''}${a.start_time || ''}`))
    .filter((item) => (!state.search || (byId(state.data.clients, item.client_id)?.name || '').toLowerCase().includes(state.search.toLowerCase())) && (!state.dateFilter || item.date === state.dateFilter))
  return `${pageHeading('Histórico', 'Consulte reservas, jogos e comandas do clube.') }<section class="panel data-panel"><div class="table-toolbar"><div class="result-count">${all.length} registros</div><div class="toolbar-filters">${searchBox('Filtrar por cliente')}${dateFilterBox()}</div></div>${all.length ? `<div class="table-wrap mobile-card-table mobile-history-table"><table><thead><tr><th>TIPO</th><th>CLIENTE</th><th>DATA</th><th>HORÁRIO</th><th>QUADRA / TOTAL</th><th>STATUS</th></tr></thead><tbody>${all.map((item) => `<tr><td data-label="Tipo"><span class="type-label">${item.kind}</span></td><td data-label="Cliente">${escapeHtml(byId(state.data.clients, item.client_id)?.name || '—')}</td><td data-label="Data">${dateBR(item.date)}</td><td data-label="Horário">${time(item.start_time) || '—'}</td><td data-label="Quadra / total">${item.kind === 'Comanda' ? money(orderTotal(item.id)) : escapeHtml(byId(state.data.courts, item.court_id)?.name || '—')}</td><td data-label="Status">${item.kind === 'Comanda' ? statusBadge(item.status) : statusBadge(item.status || 'confirmed')}</td></tr>`).join('')}</tbody></table></div>` : empty('◷', 'Nenhum registro no histórico', 'As movimentações aparecerão aqui.')}</section>`
}
function statusBadge(status) { const labels = { open: 'Em aberto', partial: 'Parcial', paid: 'Paga', pending: 'Pendente', confirmed: 'Confirmada', cancelled: 'Cancelada' }; return `<span class="status-badge ${status === 'paid' || status === 'confirmed' || status === 'open' || status === 'partial' ? 'available' : status === 'cancelled' ? 'closed' : 'pending'}">${labels[status] || status}</span>` }
function empty(glyph, title, copy, action = '', label = '') { return `<div class="empty-state"><span>${glyph}</span><b>${title}</b><small>${copy}</small>${action ? `<button class="button secondary" data-action="${action}">${label}</button>` : ''}</div>` }

function field(label, name, type = 'text', value = '', options = {}) {
  const required = options.required ? 'required' : ''
  const placeholder = options.placeholder ? `placeholder="${escapeHtml(options.placeholder)}"` : ''
  const step = options.step ? `step="${options.step}"` : ''
  const min = options.min !== undefined ? `min="${options.min}"` : ''
  const max = options.max !== undefined ? `max="${options.max}"` : ''
  if (type === 'textarea') return `<label class="form-field ${options.wide ? 'wide' : ''}">${label}<textarea name="${name}" ${required} ${placeholder}>${escapeHtml(value || '')}</textarea></label>`
  if (type === 'select') return `<label class="form-field ${options.wide ? 'wide' : ''}">${label}<select name="${name}" ${required}>${options.items.map(([id, text]) => `<option value="${escapeHtml(id)}" ${String(id) === String(value) ? 'selected' : ''}>${escapeHtml(text)}</option>`).join('')}</select></label>`
  if (type === 'checkbox') return `<label class="checkbox-field ${options.wide ? 'wide' : ''}"><input type="checkbox" name="${name}" ${value ? 'checked' : ''}><span>${label}</span></label>`
  return `<label class="form-field ${options.wide ? 'wide' : ''}">${label}<input name="${name}" type="${type}" value="${escapeHtml(value ?? '')}" ${required} ${placeholder} ${step} ${min} ${max}></label>`
}
function showModal(title, subtitle, formType, contents, submitLabel = 'Salvar') {
  state.modal = formType
  const root = document.querySelector('#modal-root')
  if (!root) return
  root.innerHTML = `<div class="modal-backdrop" data-action="close-modal"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><button class="modal-close" data-action="close-modal" aria-label="Fechar">×</button><span class="eyebrow">JURERÊ PADEL</span><h2 id="modal-title">${title}</h2><p class="modal-subtitle">${subtitle}</p><form id="data-form" data-form="${formType}"><div class="form-grid">${contents}</div><div class="form-error" data-form-error role="alert" hidden></div><div class="modal-actions"><button type="button" class="button secondary" data-action="close-modal">Cancelar</button><button type="submit" class="button primary">${submitLabel}</button></div></form></section></div>`
}
function closeModal() { state.modal = ''; const root = document.querySelector('#modal-root'); if (root) root.innerHTML = '' }

function openClientForm(row = null) {
  showModal(row ? 'Editar cliente' : 'Novo cliente', 'Informe o nome e a categoria em que o atleta joga.', 'client', `${field('Nome completo', 'name', 'text', row?.name, { required: true, wide: true, placeholder: 'Ex.: Marina Costa' })}${field('Categoria do atleta', 'playing_category', 'select', row?.playing_category || '', { wide: true, items: [['', 'Sem categoria'], ['Open', 'Open'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6'], ['Iniciante', 'Iniciante']] })}<input type="hidden" name="id" value="${row?.id || ''}">`)
}
function openProductForm(row = null) {
  showModal(row ? 'Editar produto' : 'Novo produto', 'Cadastre itens para adicionar às comandas.', 'product', `${field('Nome do produto', 'name', 'text', row?.name, { required: true, wide: true })}${field('Categoria', 'category', 'select', row?.category || 'Bebidas', { required: true, items: [['Bebidas', 'Bebidas'], ['Alimentos', 'Alimentos'], ['Acessórios', 'Acessórios'], ['Outros', 'Outros'], ['Horário quadra', 'Horário quadra']] })}${field('Preço', 'price', 'number', row?.price ?? 0, { required: true, step: '0.01', min: '0' })}${field('Disponível para venda', 'active', 'checkbox', row?.active !== false, { wide: true })}<input type="hidden" name="id" value="${row?.id || ''}">`)
}
function openGameForm(row = null) {
  const courtOptions = state.data.courts.map((court) => [court.id, court.name])
  const selectedResponsibleIds = (row?.responsible_client_ids?.length ? row.responsible_client_ids : row?.client_id ? [row.client_id] : []).filter((id) => byId(state.data.clients, id))
  const responsibleRows = row
    ? selectedResponsibleIds.map((id, index) => `<div class="game-responsible-existing"><span>Responsável ${index + 1}</span><b>${escapeHtml(byId(state.data.clients, id)?.name || '')}</b></div>`).join('') || '<small>Este jogo não tem responsáveis vinculados.</small>'
    : (selectedResponsibleIds.length ? selectedResponsibleIds : ['']).map((id, index) => gameResponsibleRow(index, id, index > 0)).join('')
  const options = `${field('Data', 'date', 'date', row?.date || state.day, { required: true })}${field('Horário inicial', 'start_time', 'time', row?.start_time || '08:00', { required: true })}${field('Quadra', 'court_id', 'select', row?.court_id || courtOptions[0]?.[0], { required: true, items: courtOptions.length ? courtOptions : [['', 'Cadastre uma quadra']] })}${field('Duração (horas)', 'hours', 'number', row?.hours || 1, { required: true, min: 0.5, step: 0.5 })}${field('Valor total do horário (R$)', 'price', 'number', row?.price || 0, { required: true, min: 0, step: '0.01' })}<div class="game-responsibles form-field wide"><span>Clientes responsáveis pela comanda</span><div class="game-responsible-list" ${row ? '' : 'data-responsible-list'}>${responsibleRows}</div>${row ? '' : '<button class="button secondary" type="button" data-action="add-game-responsible">+ Adicionar mais um responsável</button>'}</div><div class="booking-end-preview wide" data-split-preview></div>${row ? '' : field('Dividir o valor e adicionar às comandas individuais', 'add_to_order', 'checkbox', false, { wide: true })}${field('Observações', 'notes', 'textarea', row?.notes, { wide: true })}<input type="hidden" name="id" value="${row?.id || ''}">`
  showModal(row ? 'Editar jogo' : 'Registrar jogo', 'Horários sobrepostos na mesma quadra serão bloqueados. Adicione os responsáveis e marque a opção para lançar uma parte em cada comanda.', 'game', options)
  updateGameSplitPreview()
}
function gameResponsibleRow(index, selectedId = '', removable = false) {
  const options = state.data.clients.map((client) => `<option value="${client.id}" ${client.id === selectedId ? 'selected' : ''}>${escapeHtml(client.name)}</option>`).join('')
  return `<div class="game-responsible-row" data-responsible-row><label class="form-field">Responsável ${index + 1}<select name="responsible_client_ids"><option value="">Selecione o responsável</option>${options}</select></label>${removable ? '<button class="text-button danger-text" type="button" data-action="remove-game-responsible">Remover</button>' : ''}</div>`
}
function refreshGameResponsibleRows(selectedIds) {
  const list = document.querySelector('#data-form[data-form="game"] [data-responsible-list]')
  if (!list) return
  const ids = selectedIds.length ? selectedIds : ['']
  list.innerHTML = ids.map((id, index) => gameResponsibleRow(index, id, index > 0)).join('')
  updateGameSplitPreview()
}
function splitPriceCents(price, people) {
  const totalCents = Math.round(Number(price || 0) * 100)
  const count = Math.max(1, Math.trunc(Number(people) || 1))
  const base = Math.floor(totalCents / count)
  const remainder = totalCents % count
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0))
}
function updateGameSplitPreview() {
  const form = document.querySelector('#data-form[data-form="game"]')
  const preview = form?.querySelector('[data-split-preview]')
  if (!form || !preview) return
  const price = Number(form.elements.price.value)
  const responsibleSelections = [...form.querySelectorAll('[name="responsible_client_ids"]')].map((select) => select.value)
  const responsibleIds = responsibleSelections.filter(Boolean)
  const uniqueIds = [...new Set(responsibleIds)]
  if (!Number.isFinite(price) || price < 0) {
    preview.textContent = 'Informe o valor total do horário para calcular o rateio.'
    preview.classList.add('invalid')
    return
  }
  if (uniqueIds.length !== responsibleIds.length) {
    preview.textContent = 'Escolha um responsável diferente em cada linha.'
    preview.classList.add('invalid')
    return
  }
  if (!form.elements.add_to_order?.checked) {
    preview.textContent = form.elements.add_to_order
      ? 'Marque “Dividir o valor e adicionar às comandas individuais” para criar as partes.'
      : 'Editar o jogo não altera os valores que já estão nas comandas.'
    preview.classList.remove('invalid')
    return
  }
  if (responsibleIds.length !== responsibleSelections.length) {
    preview.textContent = 'Selecione um cliente em cada linha de responsável.'
    preview.classList.add('invalid')
    return
  }
  if (!uniqueIds.length) {
    preview.textContent = 'Adicione pelo menos um responsável para dividir o valor.'
    preview.classList.add('invalid')
    return
  }
  const shares = splitPriceCents(price, uniqueIds.length)
  const grouped = [...new Set(shares)]
    .map((cents) => `${money(cents / 100)} para ${shares.filter((share) => share === cents).length} pessoa(s)`)
  preview.textContent = `Rateio: ${grouped.join(' + ')} · Total ${money(price)}`
  preview.classList.remove('invalid')
}
function bookingDurationMinutes(startTime, endTime) {
  const [sh, sm] = time(startTime).split(':').map(Number)
  const [eh, em] = time(endTime).split(':').map(Number)
  const endMins = time(endTime) === '23:59' ? 24 * 60 : eh * 60 + em
  return endMins - (sh * 60 + sm)
}
function openBookingForm(courtId = '', start = '08:00', booking = null) {
  const clientOptions = [['', 'Reserva sem cliente'], ...state.data.clients.map((client) => [client.id, client.name])]
  const courtOptions = state.data.courts.filter((court) => court.active !== false).map((court) => [court.id, court.name])
  const durations = Array.from({ length: 48 }, (_, index) => (index + 1) * 30)
  const durationOptions = durations.map((minutes) => [minutes, minutes >= 60 ? `${Math.floor(minutes / 60)}h${minutes % 60 ? '30' : ''}` : '30 min'])
  const selectedDuration = booking ? bookingDurationMinutes(booking.start_time, booking.end_time) : 60
  const contents = `${field('Data', 'date', 'date', booking?.date || state.day, { required: true })}${field('Quadra', 'court_id', 'select', booking?.court_id || courtId || courtOptions[0]?.[0], { required: true, items: courtOptions })}${field('Horário inicial', 'start_time', 'time', booking ? time(booking.start_time) : start, { required: true })}${field('Duração', 'duration_minutes', 'select', selectedDuration, { required: true, items: durationOptions })}<div class="booking-end-preview wide" data-end-preview></div>${field('Cliente', 'client_id', 'select', booking?.client_id || '', { items: clientOptions, wide: true })}${field('Observações', 'notes', 'textarea', booking?.notes, { wide: true })}<input type="hidden" name="id" value="${booking?.id || ''}">`
  showModal(booking ? 'Editar reserva' : 'Nova reserva', 'O sistema verifica conflitos também no banco de dados.', 'booking', contents)
  updateBookingPreview()
}
function updateBookingPreview() {
  const form = document.querySelector('#data-form[data-form="booking"]')
  const preview = form?.querySelector('[data-end-preview]')
  if (!form || !preview) return
  try {
    preview.textContent = `Horário final · ${calculateEndTime(form.elements.start_time.value, Number(form.elements.duration_minutes.value))}`
    preview.classList.remove('invalid')
  } catch (error) {
    preview.textContent = error.message
    preview.classList.add('invalid')
  }
}
function openOrderForm() {
  const clients = state.data.clients
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  const options = clients.map((client) => `<button type="button" class="client-picker-option" data-action="select-order-client" data-id="${client.id}" data-client-name="${escapeHtml(client.name.toLocaleLowerCase())}"><strong>${escapeHtml(client.name)}</strong>${client.phone ? `<span>${escapeHtml(client.phone)}</span>` : ''}</button>`).join('')
  const contents = `<label class="form-field wide client-picker-field">Buscar cliente<input name="client_name" type="search" data-order-client-search autocomplete="off" placeholder="Digite o nome ou escolha na lista" autofocus required><input type="hidden" name="client_id"><small data-client-picker-hint>Escolha um cliente cadastrado ou digite um nome novo.</small><div class="client-picker-list" role="listbox">${options || '<p class="client-picker-empty">Nenhum cliente cadastrado. Digite o nome para criar um novo.</p>'}<p class="client-picker-empty" data-client-picker-empty hidden>Nenhum cliente encontrado. O cadastro sera criado ao abrir a comanda.</p></div></label>`
  showModal('Abrir comanda', 'Busque um cliente ou digite um nome novo.', 'order', contents, 'Abrir comanda')
  document.querySelector('[data-order-client-search]')?.focus()
}

function openOrderItemForm(orderId) {
  const categoryOrder = ['Bebidas', 'Alimentos', 'Acessórios', 'Outros', 'Horário quadra']
  const products = state.data.products
    .filter((product) => product.active !== false)
    .sort((a, b) => {
      const normalizedCategory = (category) => categoryOrder.includes(category) ? category : 'Outros'
      const categoryRank = (category) => {
        const index = categoryOrder.indexOf(normalizedCategory(category || 'Outros'))
        return index < 0 ? categoryOrder.length - 1 : index
      }
      return categoryRank(a.category) - categoryRank(b.category) || a.name.localeCompare(b.name, 'pt-BR')
    })
  const productRow = (product) => {
    const quantity = state.data.items.filter((line) => line.order_id === orderId && line.item_type === 'product' && line.reference_id === product.id).reduce((sum, line) => sum + Number(line.quantity || 0), 0)
    return `<div class="consumption-row" data-product-name="${escapeHtml(product.name.toLocaleLowerCase())}" data-product-id="${product.id}">
      <div class="consumption-product"><b>${escapeHtml(product.name)}</b><strong class="consumption-price">${money(product.price)}</strong></div>
      <div class="consumption-controls"><button type="button" data-action="consumption-quantity" data-order="${orderId}" data-product="${product.id}" data-delta="-1" aria-label="Retirar ${escapeHtml(product.name)}">&minus;</button><span data-quantity-for="${product.id}" aria-live="polite">${quantity}</span><button type="button" data-action="consumption-quantity" data-order="${orderId}" data-product="${product.id}" data-delta="1" aria-label="Adicionar ${escapeHtml(product.name)}">+</button></div>
    </div>`
  }
  const groupedRows = categoryOrder.map((category) => {
    const categoryProducts = products.filter((product) => (categoryOrder.includes(product.category) ? product.category : 'Outros') === category)
    if (!categoryProducts.length) return ''
    return `<section class="consumption-category" data-consumption-category><h3>${category}</h3>${categoryProducts.map(productRow).join('')}</section>`
  }).join('')
  const extraConsumption = `<section class="consumption-extra" data-consumption-extra><label>Consumo avulso<input name="extra_description" type="text" maxlength="120" placeholder="Ex.: item fora do cardápio" autocomplete="off"></label><label>Valor (R$)<input name="extra_amount" type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="0,00"></label><button type="button" class="button primary" data-action="save-extra-consumption" data-order="${orderId}">Salvar</button></section>`
  const contents = `<input type="hidden" name="order_id" value="${orderId}">${extraConsumption}${products.length
    ? `<label class="consumption-search"><span>Buscar produto</span><input type="search" data-consumption-search placeholder="Digite o nome do produto" autocomplete="off"></label><div class="consumption-list">${groupedRows}<p class="consumption-no-results" data-consumption-no-results hidden>Nenhum produto encontrado.</p></div>`
    : '<div class="consumption-empty">Nenhum produto ativo cadastrado.</div>'}`
  showModal('Adicionar consumo', '', 'order-consumption', contents, 'Fechar')
}
function openOrderReview(orderId) {
  const order = byId(state.data.orders, orderId)
  if (!order) return
  const lines = state.data.items.filter((line) => line.order_id === orderId)
  const paid = state.data.payments.filter((payment) => payment.order_id === orderId).reduce((sum, payment) => sum + Number(payment.amount), 0)
  const total = orderTotal(orderId)
  const contents = lines.length
    ? `<div class="order-review-list">${lines.map((line) => `<div class="order-review-row"><span><b>${escapeHtml(line.description)}</b><small>${line.quantity} x ${money(line.unit_price)}</small></span><strong>${money(line.quantity * line.unit_price)}</strong></div>`).join('')}</div><div class="order-review-total"><span>Total da comanda</span><strong>${money(total)}</strong></div><div class="order-review-total"><span>Saldo a receber</span><strong>${money(Math.max(0, total - paid))}</strong></div>`
    : `<div class="consumption-empty">Esta comanda ainda nao tem itens. Adicione o consumo antes de finalizar.</div>`
  showModal('Conferir comanda', 'Confira os itens consumidos antes de registrar o pagamento.', 'order-review', `<input type="hidden" name="order_id" value="${orderId}">${contents}`, 'Confirmar e registrar pagamento')
  if (!lines.length) {
    const submit = document.querySelector('#data-form button[type="submit"]')
    if (submit) submit.disabled = true
  }
}

function openPaymentForm(order) {
  const balance = Math.max(0, orderTotal(order.id) - state.data.payments.filter((item) => item.order_id === order.id).reduce((sum, item) => sum + Number(item.amount), 0))
  showModal('Registrar pagamento', `Saldo desta comanda: ${money(balance)}.`, 'payment', `${field('Valor recebido (R$)', 'amount', 'number', balance.toFixed(2), { required: true, min: '0.01', step: '0.01' })}${field('Forma de pagamento', 'method', 'select', 'pix', { required: true, items: [['pix', 'Pix'], ['debit', 'Cartão de débito'], ['credit', 'Cartão de crédito'], ['cash', 'Dinheiro'], ['other', 'Outro']] })}<input type="hidden" name="order_id" value="${order.id}">`)
}

async function saveForm(form) {
  const type = form.dataset.form
  const data = Object.fromEntries(new FormData(form).entries())
  if (type === 'client') {
    const name = String(data.name || '').trim()
    if (!name) throw new Error('Informe o nome completo do cliente.')
    const payload = { name, playing_category: data.playing_category || null }
    const query = data.id
      ? supabase.from('clients').update(payload).eq('id', data.id).select('id').single()
      : supabase.from('clients').insert(payload).select('id').single()
    await checked(query)
  } else if (type === 'product') {
    const name = String(data.name || '').trim()
    const price = Number(String(data.price ?? '').replace(',', '.'))
    if (!name) throw new Error('Informe o nome do produto.')
    if (!Number.isFinite(price) || price < 0) throw new Error('Informe um preço válido.')
    const payload = { name, category: data.category, price, active: Boolean(form.elements.active?.checked) }
    const query = data.id
      ? supabase.from('products').update(payload).eq('id', data.id).select('id').single()
      : supabase.from('products').insert(payload).select('id').single()
    await checked(query)
  } else if (type === 'game') {
    const hours = Number(data.hours)
    const startTime = time(data.start_time)
    const endTime = calculateEndTime(startTime, Math.round(hours * 60))
    const price = Number(String(data.price ?? '').replace(',', '.'))
    const existingGame = data.id ? byId(state.data.games, data.id) : null
    const rawResponsibleIds = existingGame
      ? (existingGame.responsible_client_ids?.length ? existingGame.responsible_client_ids : existingGame.client_id ? [existingGame.client_id] : []).filter((id) => byId(state.data.clients, id))
      : formDataValues(form, 'responsible_client_ids')
    const responsibleIds = [...new Set(rawResponsibleIds.map((id) => id.trim()).filter(Boolean))]
    if (!data.court_id) throw new Error('Selecione uma quadra para registrar o jogo.')
    if (!Number.isFinite(price) || price < 0) throw new Error('Informe um valor total válido para o horário.')
    const addToOrder = Boolean(form.elements.add_to_order?.checked && !data.id)
    if (addToOrder && rawResponsibleIds.some((id) => !id.trim())) throw new Error('Selecione um cliente em cada linha de responsável.')
    if (addToOrder && !responsibleIds.length) throw new Error('Adicione pelo menos um responsável para lançar o rateio.')
    if (addToOrder && responsibleIds.length !== rawResponsibleIds.length) throw new Error('Cada responsável precisa ser diferente.')
    const candidate = { id: data.id || null, court_id: data.court_id, date: data.date, start_time: startTime, end_time: endTime }
    if (hasBookingConflict([...state.data.bookings, ...state.data.games], candidate)) throw new Error('Conflito: este horário já está ocupado nesta quadra por uma reserva ou jogo.')
    await checked(supabase.rpc('save_game_with_responsibles', {
      p_game_id: data.id || null,
      p_court_id: data.court_id,
      p_date: data.date,
      p_start_time: `${startTime}:00`,
      p_end_time: `${endTime}:00`,
      p_hours: hours,
      p_price: price,
      p_responsible_client_ids: responsibleIds,
      p_notes: String(data.notes || '').trim() || null,
      p_add_to_order: addToOrder,
    }))
  } else if (type === 'booking') {
    if (!data.court_id) throw new Error('Selecione uma quadra para salvar a reserva.')
    const startTime = time(data.start_time)
    const durationMinutes = Number(data.duration_minutes)
    const endTime = calculateEndTime(startTime, durationMinutes)
    const candidate = { id: data.id || null, court_id: data.court_id, date: data.date, start_time: startTime, end_time: endTime }
    if (hasBookingConflict([...state.data.bookings, ...state.data.games], candidate)) throw new Error('Conflito: este horário já está ocupado nesta quadra por uma reserva ou jogo.')
    const args = { p_booking_id: data.id || null, p_court_id: data.court_id, p_client_id: data.client_id || null, p_date: data.date, p_start_time: `${startTime}:00`, p_duration_minutes: durationMinutes, p_notes: String(data.notes || '').trim() || null }
    const result = await checked(supabase.rpc('save_booking', args))
    state.day = data.date
    if (result?.error) throw result.error
  } else if (type === 'order') {
    const clientName = String(data.client_name || '').trim()
    if (!clientName) throw new Error('Digite ou escolha o nome do cliente.')
    const normalized = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase()
    let client = state.data.clients.find((item) => item.id === data.client_id)
      || state.data.clients.find((item) => normalized(item.name) === normalized(clientName))
    if (!client) client = await checked(supabase.from('clients').insert({ name: clientName }).select('id, name').single())
    await checked(supabase.from('orders').insert({ client_id: client.id, status: 'open' }))
  } else if (type === 'payment') {
    const order = byId(state.data.orders, data.order_id)
    const amount = Number(data.amount)
    const previouslyPaid = state.data.payments.filter((item) => item.order_id === order.id).reduce((sum, item) => sum + Number(item.amount), 0)
    const total = orderTotal(order.id)
    if (amount > total - previouslyPaid + 0.01) throw new Error('O pagamento não pode ser maior que o saldo da comanda.')
    await checked(supabase.rpc('register_payment', { p_order_id: order.id, p_amount: amount, p_method: data.method }))
  }
  try {
    await loadData()
    closeModal()
    toast('Alterações salvas com sucesso.')
  } catch (loadError) {
    console.error('Salvo, mas erro ao atualizar dados:', loadError)
    closeModal()
    toast(`Salvo no banco, mas houve erro ao atualizar a tela: ${friendlyError(loadError)}`, true)
  }
}
async function checked(query) { const result = await query; if (result?.error) throw result.error; return result?.data }
function formDataValues(form, name) { return new FormData(form).getAll(name).map((value) => String(value || '')) }

async function handleClick(event) {
  const target = event.target.closest('[data-page], [data-action]')
  if (!target) return
  if (target.dataset.page) { state.page = target.dataset.page; state.search = ''; state.selectedOrder = null; render(); return }
  const { action, id } = target.dataset
  try {
    if (action === 'forgot-password') {
      const email = document.querySelector('#auth-form [name="email"]')?.value.trim()
      if (!email) { toast('Informe seu e-mail para receber o link de recuperação.', true); document.querySelector('#auth-form [name="email"]')?.focus(); return }
      const redirectTo = `${window.location.origin}${window.location.pathname}`
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo })
      if (error) throw error
      toast('Se o e-mail estiver cadastrado, enviaremos um link para criar uma senha nova.')
    }
    else if (action === 'logout') { await supabase.auth.signOut(); state.user = null; renderLogin() }
    else if (action === 'new-client') openClientForm()
    else if (action === 'new-product') openProductForm()
    else if (action === 'new-game') openGameForm()
    else if (action === 'add-game-responsible') {
      const list = document.querySelector('#data-form[data-form="game"] [data-responsible-list]')
      const index = list?.querySelectorAll('[data-responsible-row]').length || 0
      list?.insertAdjacentHTML('beforeend', gameResponsibleRow(index, '', true))
      updateGameSplitPreview()
    }
    else if (action === 'remove-game-responsible') {
      const list = document.querySelector('#data-form[data-form="game"] [data-responsible-list]')
      const row = target.closest('[data-responsible-row]')
      const rows = [...(list?.querySelectorAll('[data-responsible-row]') || [])]
      const index = rows.indexOf(row)
      if (index > 0) {
        const selected = rows.filter((_, rowIndex) => rowIndex !== index).map((item) => item.querySelector('select')?.value || '')
        refreshGameResponsibleRows(selected)
      }
    }
    else if (action === 'new-booking') openBookingForm()
    else if (action === 'new-order') openOrderForm()
    else if (action === 'select-order-client') {
      const client = byId(state.data.clients, id)
      const input = document.querySelector('[data-order-client-search]')
      const hidden = document.querySelector('#data-form input[name="client_id"]')
      if (client && input && hidden) {
        input.value = client.name
        hidden.value = client.id
        document.querySelectorAll('.client-picker-option').forEach((option) => option.classList.toggle('selected', option.dataset.id === client.id))
        const hint = document.querySelector('[data-client-picker-hint]')
        if (hint) hint.textContent = `Cliente selecionado: ${client.name}`
      }
    }
    else if (action === 'slot-book') openBookingForm(target.dataset.court, target.dataset.time)
    else if (action === 'booking-details') { const booking = byId(state.data.bookings, id); if (booking) openBookingDetails(booking) }
    else if (action === 'edit-client') openClientForm(byId(state.data.clients, id))
    else if (action === 'edit-product') openProductForm(byId(state.data.products, id))
    else if (action === 'edit-game') openGameForm(byId(state.data.games, id))
    else if (action === 'delete-client') await removeRow('clients', id, 'Excluir este cliente? O histórico de comandas, jogos e reservas será mantido sem vínculo ao cliente.')
    else if (action === 'delete-game') await removeRow('games', id, 'Excluir este jogo?')
    else if (action === 'toggle-product') { const product = byId(state.data.products, id); await checked(supabase.from('products').update({ active: !product.active }).eq('id', id)); await loadData() }
    else if (action === 'delete-product') await removeRow('products', id, 'Excluir este produto do cadastro? Os itens ja lancados nas comandas serao mantidos.')
    else if (action === 'open-order') { state.page = 'orders'; state.selectedOrder = id; render() }
    else if (action === 'back-orders') { state.selectedOrder = null; render() }
    else if (action === 'delete-order') await removeRow('orders', id, 'Excluir esta comanda permanentemente? Os itens e pagamentos registrados nela também serão excluídos. Esta ação não pode ser desfeita.')
    else if (action === 'add-order-item') {
      const order = byId(state.data.orders, id)
      if (!['open', 'partial'].includes(order?.status)) throw new Error('Esta comanda já foi encerrada.')
      openOrderItemForm(id)
    }
    else if (action === 'pay-order') openPaymentForm(byId(state.data.orders, id))
    else if (action === 'review-order') openOrderReview(id)
    else if (action === 'consumption-quantity') changeConsumptionQuantity(target.dataset.order, target.dataset.product, Number(target.dataset.delta), target)
    else if (action === 'save-extra-consumption') await saveExtraConsumption(target.dataset.order, target)
    else if (action === 'quantity') await changeQuantity(id, Number(target.dataset.delta))
    else if (action === 'remove-item') await removeRow('order_items', id, 'Remover este item da comanda?')
    else if (action === 'cancel-order') { if (confirm('Cancelar esta comanda?')) { await checked(supabase.rpc('cancel_order', { p_order_id: id })); await loadData() } }
    else if (action === 'day-shift') { const date = new Date(`${state.day}T12:00:00`); date.setDate(date.getDate() + Number(target.dataset.delta)); state.day = localDate(date); render() }
    else if (action === 'day-today') { state.day = today(); render() }
    else if (action === 'close-modal') { if (target === event.target || target.classList.contains('modal-close')) closeModal() }
    else if (action === 'cancel-booking') { if (confirm('Cancelar esta reserva e liberar o horário?')) { await checked(supabase.rpc('cancel_booking', { p_booking_id: id })); closeModal(); await loadData(); toast('Reserva cancelada e horário liberado.') } }
    else if (action === 'edit-booking') { const booking = byId(state.data.bookings, id); closeModal(); openBookingForm('', '', booking) }
  } catch (error) { toast(friendlyError(error), true) }
}
function openBookingDetails(booking) {
  const client = byId(state.data.clients, booking.client_id)?.name || booking.customer_name || 'Reserva sem cliente'
  const duration = bookingDurationMinutes(booking.start_time, booking.end_time)
  showModal('Detalhes da reserva', `${dateBR(booking.date)} · ${time(booking.start_time)}–${time(booking.end_time)}`, 'booking-details', `<div class="booking-detail"><span>Cliente</span><b>${escapeHtml(client)}</b><span>Quadra</span><b>${escapeHtml(byId(state.data.courts, booking.court_id)?.name || '—')}</b><span>Duração</span><b>${duration} minutos</b><span>Observações</span><b>${escapeHtml(booking.notes || '—')}</b></div><input type="hidden" name="id" value="${booking.id}">`, 'Fechar')
  const form = document.querySelector('#data-form'); form?.querySelector('.modal-actions')?.insertAdjacentHTML('afterbegin', `<button type="button" class="button secondary" data-action="edit-booking" data-id="${booking.id}">Editar</button><button type="button" class="button danger" data-action="cancel-booking" data-id="${booking.id}">Cancelar e liberar</button>`)
  form?.querySelector('button[type="submit"]')?.setAttribute('data-action', 'close-modal')
}
async function removeRow(table, id, question) {
  if (table === 'order_items') {
    const item = byId(state.data.items, id)
    const order = byId(state.data.orders, item?.order_id)
    if (!['open', 'partial'].includes(order?.status)) throw new Error('Esta comanda já foi encerrada.')
  }
  if (!confirm(question)) return
  await checked(supabase.from(table).delete().eq('id', id))
  if (table === 'orders') state.selectedOrder = null
  await loadData()
  toast('Registro removido.')
}
async function saveExtraConsumption(orderId, target) {
  const order = byId(state.data.orders, orderId)
  if (!order || !['open', 'partial'].includes(order.status)) throw new Error('Esta comanda já foi encerrada.')
  const section = target.closest('[data-consumption-extra]')
  const descriptionInput = section?.querySelector('[name="extra_description"]')
  const amountInput = section?.querySelector('[name="extra_amount"]')
  const description = descriptionInput?.value.trim() || ''
  const amount = Number(amountInput?.value)
  if (!description) { descriptionInput?.focus(); throw new Error('Digite o nome do consumo avulso.') }
  if (!Number.isFinite(amount) || amount <= 0) { amountInput?.focus(); throw new Error('Informe um valor maior que zero.') }
  target.disabled = true
  const label = target.textContent
  target.textContent = 'Salvando...'
  try {
    const inserted = await checked(supabase.from('order_items').insert({ order_id: orderId, item_type: 'product', reference_id: null, description, unit_price: amount, quantity: 1 }).select().single())
    state.data.items.push(inserted)
    descriptionInput.value = ''
    amountInput.value = ''
    descriptionInput.focus()
    const card = document.querySelector(`.command-card[data-order-id="${orderId}"]`)
    if (card) {
      const itemCount = state.data.items.filter((line) => line.order_id === orderId).reduce((sum, line) => sum + Number(line.quantity || 0), 0)
      const itemsLabel = card.querySelector('[data-command-items]')
      const totalLabel = card.querySelector('[data-command-total]')
      if (itemsLabel) itemsLabel.textContent = `${itemCount} ${itemCount === 1 ? 'item' : 'itens'} na comanda`
      if (totalLabel) totalLabel.textContent = money(orderTotal(orderId))
    }
    toast('Consumo avulso adicionado à comanda.')
  } finally {
    target.disabled = false
    target.textContent = label
  }
}

function changeConsumptionQuantity(orderId, productId, delta, target) {
  const order = byId(state.data.orders, orderId)
  const product = byId(state.data.products, productId)
  if (!order || !['open', 'partial'].includes(order.status)) throw new Error('Esta comanda ja foi encerrada.')
  if (!product || product.active === false) throw new Error('Este produto nao esta disponivel.')
  const key = `${orderId}:${productId}`
  const pending = pendingConsumptionChanges.get(key)
  const matches = state.data.items.filter((line) => line.order_id === orderId && line.item_type === 'product' && line.reference_id === productId)
  const current = pending?.quantity ?? matches.reduce((sum, line) => sum + Number(line.quantity || 0), 0)
  const next = Math.max(0, current + delta)
  if (next === current) return
  const row = target.closest('.consumption-row')
  const change = pending || { orderId, productId, row, quantity: current, timer: null, saving: false }
  change.quantity = next
  change.row = row
  pendingConsumptionChanges.set(key, change)
  row?.classList.add('is-saving')
  const display = row?.querySelector(`[data-quantity-for="${productId}"]`)
  if (display) display.textContent = String(next)
  if (change.timer) window.clearTimeout(change.timer)
  if (!change.saving) change.timer = window.setTimeout(() => savePendingConsumptionChange(key), 1200)
}

async function savePendingConsumptionChange(key) {
  const change = pendingConsumptionChanges.get(key)
  if (!change || change.saving) return
  change.saving = true
  change.timer = null
  const savedQuantity = change.quantity
  try {
    await persistConsumptionQuantity(change.orderId, change.productId, savedQuantity)
  } catch (error) {
    toast(friendlyError(error), true)
    const matches = state.data.items.filter((line) => line.order_id === change.orderId && line.item_type === 'product' && line.reference_id === change.productId)
    const display = document.querySelector(`[data-quantity-for="${change.productId}"]`)
    if (display) display.textContent = String(matches.reduce((sum, line) => sum + Number(line.quantity || 0), 0))
    change.row?.classList.remove('is-saving')
    pendingConsumptionChanges.delete(key)
  } finally {
    change.saving = false
    if (pendingConsumptionChanges.get(key) !== change) return
    if (change.quantity !== savedQuantity) {
      change.timer = window.setTimeout(() => savePendingConsumptionChange(key), 1200)
    } else {
      pendingConsumptionChanges.delete(key)
      change.row?.classList.remove('is-saving')
    }
  }
}

async function persistConsumptionQuantity(orderId, productId, next) {
  const product = byId(state.data.products, productId)
  const matches = state.data.items.filter((line) => line.order_id === orderId && line.item_type === 'product' && line.reference_id === productId)
  if (next === 0) {
    for (const line of matches) await checked(supabase.from('order_items').delete().eq('id', line.id))
    state.data.items = state.data.items.filter((line) => !matches.some((match) => match.id === line.id))
  } else if (matches.length) {
    const [primary, ...duplicates] = matches
    const updated = await checked(supabase.from('order_items').update({ quantity: next }).eq('id', primary.id).select().single())
    for (const line of duplicates) await checked(supabase.from('order_items').delete().eq('id', line.id))
    state.data.items = state.data.items.filter((line) => !duplicates.some((duplicate) => duplicate.id === line.id)).map((line) => line.id === primary.id ? updated : line)
  } else {
    const inserted = await checked(supabase.from('order_items').insert({ order_id: orderId, item_type: 'product', reference_id: product.id, description: product.name, unit_price: product.price, quantity: next }).select().single())
    state.data.items.push(inserted)
  }
  const card = document.querySelector(`.command-card[data-order-id="${orderId}"]`)
  if (card) {
    const itemCount = state.data.items.filter((line) => line.order_id === orderId).reduce((sum, line) => sum + Number(line.quantity || 0), 0)
    const itemsLabel = card.querySelector('[data-command-items]')
    const totalLabel = card.querySelector('[data-command-total]')
    if (itemsLabel) itemsLabel.textContent = `${itemCount} ${itemCount === 1 ? 'item' : 'itens'} na comanda`
    if (totalLabel) totalLabel.textContent = money(orderTotal(orderId))
  }
}

async function changeQuantity(id, delta) {
  const item = byId(state.data.items, id)
  const order = byId(state.data.orders, item?.order_id)
  if (!['open', 'partial'].includes(order?.status)) throw new Error('Esta comanda já foi encerrada.')
  const quantity = item.quantity + delta
  if (quantity < 1) return
  await checked(supabase.from('order_items').update({ quantity }).eq('id', id))
  await loadData()
}

app.addEventListener('click', handleClick)
app.addEventListener('submit', async (event) => {
  event.preventDefault()
  const formId = event.target.getAttribute?.('id')
  if (formId === 'auth-form') {
    const values = new FormData(event.target)
    const { error } = await supabase.auth.signInWithPassword({ email: values.get('email'), password: values.get('password') })
    if (error) toast('E-mail ou senha incorretos.', true)
    return
  }
  if (formId === 'password-recovery-form') {
    const values = new FormData(event.target)
    const password = values.get('password')
    if (password !== values.get('confirmation')) { toast('As senhas não correspondem.', true); return }
    const { error } = await supabase.auth.updateUser({ password })
    if (error) { toast(error.message || 'Não foi possível atualizar a senha.', true); return }
    state.recoveringPassword = false
    toast('Senha atualizada. Entrando no sistema...')
    try { await loadData() } catch (loadError) { toast(`Senha atualizada, mas houve um erro ao carregar os dados: ${loadError.message}`, true) }
    return
  }
  if (formId === 'data-form') {
    const form = event.target
    if (form.dataset.form === 'booking-details') { closeModal(); return }
    if (form.dataset.form === 'order-consumption') { closeModal(); await loadData(); return }
    if (form.dataset.form === 'order-review') {
      const order = byId(state.data.orders, form.elements.order_id.value)
      closeModal()
      if (order) openPaymentForm(order)
      return
    }
    if (form.dataset.saving === 'true') return
    const submitButton = form.querySelector('button[type="submit"]')
    const originalLabel = submitButton?.textContent || 'Salvar'
    form.dataset.saving = 'true'
    setFormError(form, '')
    if (submitButton) { submitButton.disabled = true; submitButton.textContent = 'Salvando...' }
    try {
      await saveForm(form)
    } catch (error) {
      console.error('Erro ao salvar formulário:', error)
      const message = friendlyError(error, 'Não foi possível salvar.')
      setFormError(form, message)
      toast(message, true)
    } finally {
      form.dataset.saving = 'false'
      if (submitButton) { submitButton.disabled = false; submitButton.textContent = originalLabel }
    }
  }
})
app.addEventListener('input', (event) => {
  if (event.target.matches('#data-form [name="start_time"]')) updateBookingPreview()
  if (event.target.matches('#data-form[data-form="game"] [name="price"]')) updateGameSplitPreview()
  if (event.target.matches('#data-form [name="client_id"]')) {
    const isNew = event.target.value === '__new__'
    const field = document.querySelector('[data-new-order-client]')
    const input = field?.querySelector('input[name="client_name"]')
    if (field) field.hidden = !isNew
    if (input) { input.disabled = !isNew; input.required = isNew; if (isNew) input.focus() }
  }
  if (event.target.matches('[data-order-client-search]')) {
    const query = event.target.value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase()
    const hidden = document.querySelector('#data-form input[name="client_id"]')
    if (hidden) hidden.value = ''
    let visible = 0
    for (const option of document.querySelectorAll('.client-picker-option')) {
      const name = option.dataset.clientName.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      const matches = name.includes(query)
      option.hidden = !matches
      if (matches) visible += 1
    }
    const empty = document.querySelector('[data-client-picker-empty]')
    if (empty) empty.hidden = visible > 0 || !query
    const hint = document.querySelector('[data-client-picker-hint]')
    if (hint) hint.textContent = visible ? 'Toque em um nome para selecionar.' : (query ? 'Cliente nao encontrado. O cadastro sera criado ao abrir.' : 'Escolha um cliente cadastrado ou digite um nome novo.')
  }
  if (event.target.matches('[data-consumption-search]')) {
    const query = event.target.value.trim().toLocaleLowerCase()
    let visible = 0
    for (const category of document.querySelectorAll('[data-consumption-category]')) {
      let categoryVisible = 0
      for (const row of category.querySelectorAll('.consumption-row')) {
        const matches = row.dataset.productName.includes(query)
        row.hidden = !matches
        if (matches) { visible += 1; categoryVisible += 1 }
      }
      category.hidden = categoryVisible === 0
    }
    const emptyState = document.querySelector('[data-consumption-no-results]')
    if (emptyState) emptyState.hidden = visible > 0
  }
  if (event.target.matches('[data-search]')) {
    state.search = event.target.value
    const selection = event.target.selectionStart
    render()
    const search = document.querySelector('[data-search]')
    search?.focus()
    search?.setSelectionRange(selection, selection)
  }
})
app.addEventListener('change', (event) => {
  if (event.target.matches('#data-form [name="client_id"]')) {
    const isNew = event.target.value === '__new__'
    const field = document.querySelector('[data-new-order-client]')
    const input = field?.querySelector('input[name="client_name"]')
    if (field) field.hidden = !isNew
    if (input) { input.disabled = !isNew; input.required = isNew; if (isNew) input.focus() }
  }
  if (event.target.matches('#data-form [name="duration_minutes"], #data-form [name="start_time"]')) updateBookingPreview()
  if (event.target.matches('#data-form[data-form="game"] [name="price"], #data-form[data-form="game"] [name="responsible_client_ids"], #data-form[data-form="game"] [name="add_to_order"]')) updateGameSplitPreview()
  if (event.target.matches('[data-day]')) { state.day = event.target.value || today(); render() }
  if (event.target.matches('[data-date-filter]')) { state.dateFilter = event.target.value; render() }
})

if (!configured) renderSetup()
else {
  supabase.auth.getSession().then(async ({ data }) => {
    state.user = data.session?.user || null
    lastUserId = state.user?.id || null
    if (state.user) {
      try { await loadData() } catch (error) { render(); toast(`Erro ao carregar dados: ${friendlyError(error)}`, true) }
    } else renderLogin()
  })
  supabase.auth.onAuthStateChange((event, session) => {
    const nextUser = session?.user || null
    const nextUserId = nextUser?.id || null
    state.user = nextUser
    if (event === 'PASSWORD_RECOVERY') { state.recoveringPassword = true; lastUserId = nextUserId; renderPasswordRecovery() }
    else if (event === 'USER_UPDATED' && state.recoveringPassword) { state.recoveringPassword = false; lastUserId = nextUserId; loadData().catch((error) => toast(friendlyError(error), true)) }
    else if (state.recoveringPassword) renderPasswordRecovery()
    else if (!nextUser) { lastUserId = null; renderLogin() }
    else if (event === 'TOKEN_REFRESHED') return
    else if (state.modal && lastUserId === nextUserId) return
    else if (event === 'INITIAL_SESSION' && lastUserId === nextUserId) return
    else { lastUserId = nextUserId; loadData().catch((error) => toast(friendlyError(error), true)) }
  })
}
