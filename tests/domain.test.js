import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateEndTime, hasBookingConflict } from '../src/domain.js'

test('calcula o horário final atravessando a hora cheia', () => {
  assert.equal(calculateEndTime('09:30', 90), '11:00')
})

test('permite reservas em qualquer faixa das 24 horas do dia', () => {
  assert.equal(calculateEndTime('00:00', 60), '01:00')
  assert.equal(calculateEndTime('23:00', 60), '23:59')
  assert.equal(calculateEndTime('23:30', 30), '23:59')
  assert.equal(calculateEndTime('00:00', 1440), '23:59')
})

test('rejeita duração fora de blocos de 30 minutos', () => {
  assert.throws(() => calculateEndTime('10:00', 45), /múltipla de 30/)
})

test('rejeita horários que ultrapassam o fim do mesmo dia', () => {
  assert.throws(() => calculateEndTime('23:30', 60), /até 23:59/)
})

test('bloqueia sobreposição na mesma quadra e permite quadra ou intervalo diferente', () => {
  const existing = [{ id: 'a', court_id: 'court-1', date: '2026-12-18', start_time: '10:00:00', end_time: '11:30:00', status: 'confirmed' }]
  assert.equal(hasBookingConflict(existing, { court_id: 'court-1', date: '2026-12-18', start_time: '11:00', end_time: '12:00' }), true)
  assert.equal(hasBookingConflict(existing, { court_id: 'court-2', date: '2026-12-18', start_time: '11:00', end_time: '12:00' }), false)
  assert.equal(hasBookingConflict(existing, { court_id: 'court-1', date: '2026-12-18', start_time: '11:30', end_time: '12:00' }), false)
})

test('ignora reserva cancelada e a própria reserva quando editando', () => {
  const existing = [{ id: 'a', court_id: 'court-1', date: '2026-12-18', start_time: '10:00', end_time: '11:00', status: 'cancelled' }]
  assert.equal(hasBookingConflict(existing, { id: 'b', court_id: 'court-1', date: '2026-12-18', start_time: '10:00', end_time: '11:00' }), false)
  existing[0].status = 'confirmed'
  assert.equal(hasBookingConflict(existing, { id: 'a', court_id: 'court-1', date: '2026-12-18', start_time: '10:00', end_time: '11:00' }), false)
})
