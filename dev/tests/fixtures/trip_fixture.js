// Made-up test data only (no real people, hotels or bookings). Used by the snapshot, backup and smoke tests.
// "Today" in the tests is FIXED_NOW (see lib.js), in the middle of the Japan trip.
'use strict';

const JPY_RATE = (day) => ({ ils: 0.0245, usd: 0.0066, day, src: 'live', cur: 'JPY' });
const EUR_RATE = (day) => ({ ils: 3.9, usd: 1.06, day, src: 'live', cur: 'EUR' });
const USD_RATE = (day) => ({ ils: 3.65, usd: 1, day, src: 'live', cur: 'USD' });
const ILS_RATE = (day) => ({ ils: 1, usd: 0.274, day, src: 'live', cur: 'ILS' });
const at = (day, hm = '12:00') => new Date(`${day}T${hm}:00+02:00`).toISOString();

const rates = {
  JPY: { ils: 0.0245, usd: 0.0066 },
  EUR: { ils: 3.9, usd: 1.06 },
  USD: { ils: 3.65, usd: 1 },
  GBP: { ils: 4.6, usd: 1.26 },
};

// ---- the open trip: Japan, JPY, group mode (3 other parties) ----
const japan = {
  version: 4,
  settings: {
    currency: 'JPY', fee: 1.5, rates, people: ['דנה ויוסי', 'רון', 'מיכל'], kinds: { 'רון': 'single', 'מיכל': 'single' },
    autoRates: false, ratesUpdated: '2026-11-20T06:00:00.000Z', ratesDate: '2026-11-20', ratesSource: 'test',
    lastBackup: '2026-11-18T18:00:00.000Z', tripName: 'יפן', tripNameAuto: false, tripYear: 2026, tripId: 'trip-fx-japan',
    plannedFrom: '2026-11-10', plannedTo: '2026-11-24',
    payAuto: { on: true, cashMax: 100, layaMax: 500 }, laya: true, cashSource: 'laya', attrMoveAsked: true,
    solo: false, mode: 'group', cardDay: 2, dailyBudget: 1200,
  },
  balances: { JPY: { cash: 41000, suica: 3000, laya: 20000 }, EUR: { cash: 120, suica: 0, laya: 0 } },
  expenses: [
    { id: 'e-fx-10', amount: 2600, currency: 'JPY', category: 'אוכל', payment: 'מזומן', note: 'ראמן בתחנה', date: at('2026-11-20', '08:40'), rate: JPY_RATE('2026-11-20') },
    { id: 'e-fx-09', amount: 45, currency: 'EUR', category: 'קניות', payment: 'אשראי', note: 'ספר אמנות (אונליין)', date: at('2026-11-19'), rate: EUR_RATE('2026-11-19') },
    { id: 'e-fx-08', amount: 4500, currency: 'JPY', category: 'אטרקציות', payment: 'LAYA', note: 'מוזיאון דוגמה', date: at('2026-11-13'), rate: JPY_RATE('2026-11-13') },
    { id: 'e-fx-07', amount: -1200, currency: 'JPY', category: 'זיכוי', payment: 'מזומן', note: 'החזר מס', date: at('2026-11-12', '18:00'), rate: JPY_RATE('2026-11-12') },
    { id: 'e-fx-06', amount: 15800, currency: 'JPY', category: 'קניות', payment: 'אשראי', note: 'ארוחת קבוצה', date: at('2026-11-12'), rate: JPY_RATE('2026-11-12'),
      shared: { partner: 'דנה ויוסי', their: 11850, splitId: 's-fx-1', parts: [
        { partner: 'דנה ויוסי', their: 3950, splitId: 's-fx-1' }, { partner: 'רון', their: 3950, splitId: 's-fx-2' }, { partner: 'מיכל', their: 3950, splitId: 's-fx-3' }] } },
    { id: 'e-fx-05', amount: 2000, currency: 'JPY', category: 'תחבורה', payment: 'Suica', note: 'רכבת מקומית', date: at('2026-11-11', '10:15'), rate: JPY_RATE('2026-11-11') },
    { id: 'e-fx-04', amount: 3200, currency: 'JPY', category: 'אוכל', payment: 'מזומן', note: 'ארוחת ערב', date: at('2026-11-11', '19:30'), rate: JPY_RATE('2026-11-11') },
    { id: 'e-fx-03', amount: 61200, currency: 'JPY', category: 'מלון', payment: 'אשראי', note: 'חיוב מלון: Fixture Inn Tokyo', date: at('2026-11-10', '15:00'), hotelId: 'h-fx-1', rate: JPY_RATE('2026-11-10') },
    { id: 'e-fx-02', amount: 350, currency: 'ILS', category: 'ביטוח ושירותים', payment: 'אשראי', note: 'ביטוח נסיעות · Sample Insure · 10/11–24/11', date: at('2026-09-01'),
      extraKey: 'x:fx-ins', coverage: { from: '2026-11-10', to: '2026-11-24' }, rate: ILS_RATE('2026-09-01') },
    { id: 'e-fx-01', amount: 2400, currency: 'USD', category: 'תחבורה', payment: 'אשראי', note: 'טיסה FX101 TLV→NRT', date: at('2026-06-01'), resId: 'r-fx-out', rate: USD_RATE('2026-06-01') },
  ],
  splits: [
    { id: 's-fx-1', person: 'דנה ויוסי', amount: 3950, currency: 'JPY', category: 'קניות', note: '🤝 ארוחת קבוצה – החלק של דנה ויוסי', date: at('2026-11-12'), fromExp: 'e-fx-06' },
    { id: 's-fx-2', person: 'רון', amount: 3950, currency: 'JPY', category: 'קניות', note: '🤝 ארוחת קבוצה – החלק של רון', date: at('2026-11-12'), fromExp: 'e-fx-06',
      settled: { how: 'bit', date: '2026-11-13', batch: 'b-fx-2', viaExpense: true } },
    { id: 's-fx-3', person: 'מיכל', amount: 3950, currency: 'JPY', category: 'קניות', note: '🤝 ארוחת קבוצה – החלק של מיכל', date: at('2026-11-12'), fromExp: 'e-fx-06' },
    { id: 's-fx-4', person: 'רון', amount: -2500, currency: 'JPY', category: 'תחבורה', note: 'מונית ששילם רון', date: at('2026-11-14') },
    { id: 's-fx-5', person: 'דנה ויוסי', amount: 6000, currency: 'JPY', category: 'אוכל', note: 'כרטיסים', date: at('2026-11-15'),
      settled: { how: 'cash', date: '2026-11-16', batch: 'b-fx-5' } },
  ],
  hotels: [
    { id: 'h-fx-1', name: 'Fixture Inn Tokyo', checkIn: '2026-11-10', checkOut: '2026-11-14', basePrice: 60000, currency: 'JPY', paid: true, finalPrice: 61200, payment: 'אשראי',
      address: '1-2-3 Example-cho, Tokyo', confirmation: 'FXH-1001' },
    { id: 'h-fx-2', name: 'Sample Ryokan', checkIn: '2026-11-14', checkOut: '2026-11-17', basePrice: 85000, currency: 'JPY', paid: false, finalPrice: null,
      chargeDate: '2026-11-16', city: 'Sampleton', confirmation: 'FXH-2002' },
    { id: 'h-fx-3', name: 'Demo Hotel Osaka', checkIn: '2026-11-17', checkOut: '2026-11-24', basePrice: 900, currency: 'EUR', paid: false, finalPrice: null },
  ],
  reservations: [
    { id: 'r-fx-out', kind: 'flight', name: '✈️ FX101 TLV→NRT', date: '2026-11-10', time: '06:30', airline: 'Example Air', flightNumber: 'FX101', from: 'TLV', to: 'NRT',
      arrivalDate: '2026-11-10', arrivalTime: '23:10', confirmation: 'FXR777', passengers: 'Test One, Test Two', passengersCount: '2', price: 2400, currency: 'USD', bookedOn: '2026-06-01' },
    { id: 'r-fx-back', kind: 'flight', name: '✈️ FX102 NRT→TLV', date: '2026-11-24', time: '11:00', airline: 'Example Air', flightNumber: 'FX102', from: 'NRT', to: 'TLV',
      arrivalDate: '2026-11-24', arrivalTime: '18:40', confirmation: 'FXR777', passengers: 'Test One, Test Two', passengersCount: '2', bookedOn: '2026-06-01' },
    { id: 'r-fx-rest', kind: 'activity', category: 'restaurant', name: 'Example Sushi Bar', date: '2026-11-21', time: '19:00', people: '4', price: 24000, currency: 'JPY', chargeDate: '2026-11-21' },
    { id: 'r-fx-tour', kind: 'activity', category: 'tour', name: 'Demo Walking Tour', date: '2026-11-22', time: '09:00', city: 'Sampleton' },
  ],
};

// ---- a past trip in the list: Italy, EUR, pair mode ----
const italy = {
  version: 4,
  settings: {
    currency: 'EUR', fee: 1.5, rates, people: ['שירה ואבי'], kinds: {}, autoRates: false, ratesUpdated: '2026-05-10T06:00:00.000Z',
    ratesDate: '2026-05-10', ratesSource: 'test', lastBackup: '2026-05-11T18:00:00.000Z', tripName: 'איטליה', tripNameAuto: false, tripYear: 2026,
    tripId: 'trip-fx-italy', payAuto: { on: true, cashMax: 100, layaMax: 500 }, laya: false, cashSource: 'bank', solo: false, mode: 'pair', cardDay: 2,
    dailyBudget: 900,
  },
  balances: { EUR: { cash: 35, suica: 0, laya: 0 } },
  expenses: [
    { id: 'i-fx-4', amount: -20, currency: 'EUR', category: 'זיכוי', payment: 'אשראי', note: 'החזר כרטיס', date: at('2026-05-08'), rate: EUR_RATE('2026-05-08') },
    { id: 'i-fx-3', amount: 64, currency: 'EUR', category: 'אוכל', payment: 'מזומן', note: 'פיצה ויין', date: at('2026-05-05', '20:00'), rate: EUR_RATE('2026-05-05'),
      shared: { partner: 'שירה ואבי', their: 32, splitId: 'is-fx-1' } },
    { id: 'i-fx-2', amount: 540, currency: 'EUR', category: 'מלון', payment: 'אשראי', note: 'חיוב מלון: Example Palazzo', date: at('2026-05-03', '16:00'), hotelId: 'ih-fx-1', rate: EUR_RATE('2026-05-03') },
    { id: 'i-fx-1', amount: 1300, currency: 'ILS', category: 'תחבורה', payment: 'אשראי', note: 'טיסה FX201 TLV→FCO', date: at('2026-02-10'), resId: 'ir-fx-out', rate: ILS_RATE('2026-02-10') },
  ],
  splits: [
    { id: 'is-fx-1', person: 'שירה ואבי', amount: 32, currency: 'EUR', category: 'אוכל', note: '🤝 פיצה ויין – החלק של שירה ואבי', date: at('2026-05-05', '20:00'), fromExp: 'i-fx-3' },
  ],
  hotels: [
    { id: 'ih-fx-1', name: 'Example Palazzo', checkIn: '2026-05-03', checkOut: '2026-05-10', basePrice: 540, currency: 'EUR', paid: true, finalPrice: 540, payment: 'אשראי' },
  ],
  reservations: [
    { id: 'ir-fx-out', kind: 'flight', name: '✈️ FX201 TLV→FCO', date: '2026-05-03', time: '08:00', flightNumber: 'FX201', from: 'TLV', to: 'FCO', confirmation: 'FXI555', price: 1300, currency: 'ILS' },
    { id: 'ir-fx-back', kind: 'flight', name: '✈️ FX202 FCO→TLV', date: '2026-05-10', time: '17:00', flightNumber: 'FX202', from: 'FCO', to: 'TLV', confirmation: 'FXI555' },
  ],
};

// ---- an upcoming trip in the list: only planned days (v71) ----
const greece = {
  version: 4,
  settings: {
    currency: 'EUR', fee: 1.5, rates, people: ['רון'], kinds: { 'רון': 'single' }, autoRates: false, tripName: 'יוון', tripNameAuto: false, tripYear: 2027,
    tripId: 'trip-fx-greece', plannedFrom: '2027-04-10', plannedTo: '2027-04-17', payAuto: { on: true, cashMax: 100, layaMax: 500 }, laya: false,
    solo: false, mode: 'pair', cardDay: 2,
  },
  balances: { EUR: { cash: 0, suica: 0, laya: 0 } }, expenses: [], splits: [], hotels: [], reservations: [],
};

const row = (d, title, slug, atIso) => ({ id: d.settings.tripId, title, slug, at: atIso, json: JSON.stringify(d) });

const savings = {
  v: 1, year: 2027, remind: true, del: [],
  entries: [
    { id: 'sv-fx-1', date: '2026-01-15', amount: 1500, type: 'deposit', note: 'הפקדה חודשית' },
    { id: 'sv-fx-2', date: '2026-02-15', amount: 1500, type: 'deposit', note: '' },
    { id: 'sv-fx-3', date: '2026-04-20', amount: 2000, type: 'withdraw', note: 'לאיטליה' },
    { id: 'sv-fx-4', date: '2026-10-15', amount: 1800, type: 'deposit', note: 'בונוס' },
  ],
};

module.exports = {
  storage: {
    japanTrackerData_v4: JSON.stringify(japan),
    japanTrackerTrips_v1: JSON.stringify([row(italy, 'איטליה 2026', 'Italy-2026', '2026-05-11T18:00:00.000Z'), row(greece, 'יוון 2027', 'Greece-2027', '2026-10-01T10:00:00.000Z')]),
    japanTrackerSavings_v1: JSON.stringify(savings),
    yudaleBackupMeta_v1: JSON.stringify({ lastBackup: '2026-11-18T18:00:00.000Z' }),
    tripTracker_installTipDismissed: '1',
  },
  japan, italy, greece, savings,
};
