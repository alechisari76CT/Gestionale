export const EVENT_SETTINGS_KEY = 'partyhouse-event-settings';
export const EVENT_BOOKINGS_KEY = 'partyhouse-event-bookings';

export const DEFAULT_EVENT_SETTINGS = {
  duration: 180,
  startTimes: ['10:30', '11:30', '16:30', '17:30', '20:30', '21:30'],
  eveningExtraPrice: 0,
  supplierDeliveryRules: [],
};

export function readEventSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(EVENT_SETTINGS_KEY));
    if (
      stored
      && Number.isFinite(Number(stored.duration))
      && Array.isArray(stored.startTimes)
      && stored.startTimes.length
    ) {
      return {
        duration: Number(stored.duration),
        startTimes: stored.startTimes,
        eveningExtraPrice: Number(stored.eveningExtraPrice || 0),
        supplierDeliveryRules: Array.isArray(stored.supplierDeliveryRules) ? stored.supplierDeliveryRules : [],
      };
    }
  } catch {
    // Invalid local data falls back to the default event configuration.
  }
  return DEFAULT_EVENT_SETTINGS;
}

export function timeToMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

export function minutesToTime(minutes) {
  const normalized = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`;
}

export function getSlotEnd(start, duration) {
  return minutesToTime(timeToMinutes(start) + Number(duration));
}

export function getLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function readEventBookings() {
  try {
    const value = JSON.parse(localStorage.getItem(EVENT_BOOKINGS_KEY) ?? '[]');
    if (!Array.isArray(value)) return [];
    const today = getLocalDateKey();
    const normalized = value.map((event) => {
      const bookingType = eventBookingType(event);
      const normalizedStatus = bookingType === 'option' ? 'option' : event.completionStatus === 'option' ? 'complete' : event.completionStatus;
      if (event.bookingType === bookingType && event.completionStatus === normalizedStatus) return event;
      return {
        ...event,
        bookingType,
        completionStatus: normalizedStatus,
        optionExpiresAt: bookingType === 'reservation' ? null : event.optionExpiresAt,
      };
    });
    const active = normalized.filter((event) =>
      eventBookingType(event) !== 'option'
      || !event.optionExpiresAt
      || event.optionExpiresAt >= today,
    );
    if (
      active.length !== value.length
      || normalized.some((event, index) => event !== value[index])
    ) {
      localStorage.setItem(EVENT_BOOKINGS_KEY, JSON.stringify(active));
    }
    return active;
  } catch {
    return [];
  }
}

export function eventBookingType(event) {
  const itemizedDeposits = (event.deposits || []).reduce(
    (sum, deposit) => sum + Number(deposit.amount || 0),
    0,
  );
  const depositsTotal = (event.deposits || []).length
    ? itemizedDeposits
    : Number(event.depositsTotal || 0);
  return depositsTotal >= 50 ? 'reservation' : 'option';
}

export function millisecondsUntilNextLocalMidnight() {
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return midnight.getTime() - now.getTime();
}
