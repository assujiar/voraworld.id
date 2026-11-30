export const TRACKING_NUMBER = /^DLV-VORA-(?:[0-9A-HJKMNP-TV-Z]{16}|[CLV][A-F0-9]{10}-\d{6}-\d{5})$/
export const normalizeTracking = (value: string) => value.trim().toUpperCase()
export const trackingLink = (base: string, number: string, locale: 'en'|'id' = 'en') => `${base.replace(/\/$/,'')}/${locale}/track#number=${encodeURIComponent(number)}`
export interface PublicEvent { code: string; label_en: string; label_id: string; at: string; location: string; remarks: string; remarks_en: string; remarks_id: string }
export interface PublicShipment { number: string; status: PublicEvent|null; origin: string; destination: string; eta: string|null; delivered_at: string|null; events: PublicEvent[] }
