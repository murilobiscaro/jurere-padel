export function calculateEndTime(start, durationMinutes) {
  const [hours, minutes] = String(start).split(':').map(Number)
  const total = hours * 60 + minutes + Number(durationMinutes)
  if (!Number.isInteger(durationMinutes) || durationMinutes < 30 || durationMinutes % 30 !== 0) {
    throw new Error('A duração deve ser múltipla de 30 minutos.')
  }
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error('Informe um horário inicial válido.')
  }
  if (total > 24 * 60) {
    throw new Error('A reserva deve terminar até 23:59 do mesmo dia.')
  }
  if (total === 24 * 60) return '23:59'
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export function hasBookingConflict(bookings, candidate) {
  const start = candidate.start_time.slice(0, 5)
  const end = candidate.end_time.slice(0, 5)
  return bookings.some((booking) => booking.status !== 'cancelled'
    && booking.id !== candidate.id
    && booking.court_id === candidate.court_id
    && booking.date === candidate.date
    && booking.start_time.slice(0, 5) < end
    && booking.end_time.slice(0, 5) > start)
}
