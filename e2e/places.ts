// The trip every test plans: from home in Kiryat Ono (the device's location fix) to Menachem Begin 144.
// Coordinates are the real ones (OpenStreetMap).

/** The start: where the test device says it is, and the address /api/reverse gives for it. */
export const SOURCE = { lat: 32.04787, lon: 34.86562, address: 'רימון 1, קריית אונו' }

/** The destination, as the search results offer it. */
export const DESTINATION = { lat: 32.07763, lon: 34.79304, address: 'מנחם בגין 144, תל אביב' }

/** A second destination along the same street, for tests that change their mind. */
export const OTHER_DESTINATION = { lat: 32.0744, lon: 34.7917, address: 'מנחם בגין 132, תל אביב' }

/** A point as it appears in a /plan link. */
export const ll = (p: { lat: number; lon: number }) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`

/** /plan from SOURCE to DESTINATION. */
export const PLAN_LINK = `/plan?from=${ll(SOURCE)}&to=${ll(DESTINATION)}`
