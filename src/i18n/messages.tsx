import type { ReactNode } from 'react'
import type { ErrorCode } from '../../shared/engine'
import type { Mode } from '../types'

// All UI copy, per language. Functions take already-formatted values (times, percentages)
// so word order can differ between languages. Some return JSX to keep emphasis inside the sentence.

const he = {
  appName: 'קו חכם',
  tagline: 'בוחרים מסלול לפי מה שקורה בכביש, לא רק לפי הלו״ז',
  nearbyStops: 'תחנות קרובות',
  meters: (n: number) => `${n} מ׳`,
  minutes: 'דק׳',
  minutesN: (n: number) => `${n} דק׳`,
  // Place names come from GTFS in Hebrew; <bdi> isolates them so mixed-direction text keeps its order.
  stopMeta: (city: string, code: number): ReactNode => (
    <>
      <bdi>{city}</bdi>, תחנה {code}
    </>
  ),
  stopCode: (code: number) => `תחנה ${code}`,

  map: 'מפה',
  myLocation: 'המיקום שלי',
  fromPlaceholder: 'מאיפה?',
  toPlaceholder: 'לאן נוסעים?',
  swap: 'החלפת מוצא ויעד',
  whenAria: 'מתי יוצאים',
  departAria: 'שעת יציאה',
  whenNow: 'עכשיו',
  whenLater: 'מאוחר יותר',
  dateAria: 'תאריך יציאה',
  pickDateAria: 'בחירת תאריך מלוח שנה',
  now: 'עכשיו',
  language: 'English',
  languageAria: 'Switch to English',
  themeAria: (theme: string) => `מצב תצוגה: ${theme}`,
  themes: { system: 'לפי המכשיר', light: 'בהיר', dark: 'כהה' },
  trip: 'תכנון נסיעה',
  tripTo: (place: string) => `אל ${place}`,
  feedback: {
    button: 'שליחת משוב',
    title: 'משוב',
    intro: 'מה עבד, מה לא, מה חסר?',
    message: 'המשוב שלך',
    contact: 'איך לחזור אליך (לא חובה)',
    screenshot: 'צילום מסך (לא חובה)',
    removeScreenshot: 'הסרת צילום המסך',
    badImage: 'אי אפשר לקרוא את התמונה. נסו קובץ אחר.',
    attached: 'קישור למסך הנוכחי יצורף למשוב.',
    send: 'שליחה',
    sending: 'שולח…',
    thanks: 'תודה, המשוב התקבל',
    failed: 'שליחת המשוב נכשלה. אפשר לנסות שוב.',
    off: 'שליחת משוב עדיין לא הוגדרה בשרת הזה.',
    busy: 'הגיע הרבה משוב בשעה האחרונה. אפשר לנסות שוב מאוחר יותר.',
  },
  mapCredits: 'קרדיטים למפה',
  zoomForStops: 'יש להתקרב כדי לראות תחנות',
  resizeSheet: 'שינוי גובה החלונית',
  back: 'חזרה',

  searchFrom: 'מאיפה יוצאים?',
  searchTo: 'לאן נוסעים?',
  searchLine: 'חיפוש קו או תחנה',
  lineOrStop: 'קו / תחנה',
  searchLineHint: 'איפה הקו עכשיו, ומתי הוא מגיע לתחנה',
  searchLinePlaceholder: 'מספר קו (למשל 172) או שם תחנה',
  searchLineEmpty: 'הקלידו מספר קו, למשל 172, 5 או ״רכבת קלה״. אפשר גם שם או מספר של תחנה.',
  searchHint: 'אפשר לחפש כתובת, מקום, שם תחנה או מספר תחנה',
  searchLineInstead: 'חיפוש קו',
  pickOnMap: 'בחירה על המפה',
  pickOnMapToast: 'הקישו על המפה כדי לבחור נקודה',
  resultLines: 'קווים',
  resultPlaces: 'מקומות וכתובות',
  resultStops: 'תחנות',
  frequentDestinations: 'יעדים קבועים',
  frequentLines: 'קווים קבועים',
  timesN: (n: number) => (n === 1 ? 'פעם אחת' : `${n} פעמים`),
  mapRetrying: 'המפה לא נטענה, מנסה שוב…',
  tripsN: (n: number) => (n === 1 ? 'נסיעה אחת' : `${n} נסיעות`),
  forgetDestination: (name: string) => `הסרת ${name} מהיעדים הקבועים`,
  noResults: 'לא נמצאו תוצאות',
  noResultsHint: 'נסו שם רחוב, מקום או שם תחנה',
  noResultsLineHint: 'נסו מספר קו אחר, או שם או מספר של תחנה',
  pointOnMap: 'נקודה על המפה',
  locationDenied: 'אין גישה למיקום. אפשר לבחור נקודה בלחיצה ארוכה על המפה',
  // The map's long-press menu.
  startHere: 'יציאה מכאן',
  goHere: 'יעד לכאן',
  chooseBoth: 'בחרו נקודת יציאה ויעד',

  modes: {
    bus: 'אוטובוס',
    brt: 'מטרונית',
    train: 'רכבת',
    lrt: 'רכבת קלה',
    cable: 'רכבל',
    ondemand: 'קו לפי הזמנה',
  } satisfies Record<Mode, string>,
  modeTitles: {
    bus: 'אוטובוס',
    brt: 'מטרונית (BRT)',
    train: 'רכבת ישראל',
    lrt: 'רכבת קלה',
    cable: 'רכבל',
    ondemand: 'קו לפי הזמנה',
  } satisfies Record<Mode, string>,
  toward: (dest: string): ReactNode => (
    <>
      אל <bdi>{dest}</bdi>
    </>
  ),
  joinThen: ' ואז ',
  // RLMs keep all-digit line numbers (26 ← 82) in RTL order instead of one LTR run
  legArrow: '\u200F ← \u200F',

  linesFailed: 'טעינת הקווים נכשלה',
  noRidesSoon: 'אין נסיעות בשעתיים הקרובות',
  noRidesSoonHint: 'נסו תחנה אחרת או שעה אחרת',
  liveEtas: 'זמני הגעה בזמן אמת',
  scheduleOnly: 'אין כאן נתוני זמן אמת, מוצג לוח הזמנים',
  liveAt: (time: string) => `${time} בזמן אמת`,
  scheduledAt: (times: string) => `לפי הלו״ז ${times}`,

  locatingVehicles: 'מאתר את הרכבים של הקו…',
  vehiclesActive: (n: number, kmh: number, _mode: Mode) =>
    `${n === 1 ? 'רכב אחד פעיל' : `${n} רכבים פעילים`} בקו עכשיו, ממוצע ${kmh} קמ״ש`,
  noVehicles: 'אין כרגע רכבים מדווחים בקו',
  noStopList: 'רשימת התחנות של הקו עוד לא פורסמה להיום. הרכבים על המפה מתעדכנים בזמן אמת.',
  liveWord: 'בזמן אמת',
  timetableFailed: 'טעינת לוח הזמנים נכשלה',
  timetableEmpty: 'אין יציאות של הקו מהתחנה הזו היום',
  timetableLabel: (stop: string) => `לוח זמנים בתחנה ${stop}`,
  kmh: (n: number) => `${n} קמ״ש`,
  vehicleId: (id: string) => `מזהה ${id}`,
  updatedAgo: (s: number) => (s < 90 ? `עודכן לפני ${s} שניות` : `עודכן לפני ${Math.round(s / 60)} דק׳`),

  planning: 'מחפש מסלולים',
  planStages: ['מאתר תחנות קרובות', 'בודק קווים', 'מחשב החלפות', 'ממיין לפי שעת הגעה'],
  routesN: (n: number) => (n === 1 ? 'מסלול אחד' : `${n} מסלולים`),
  planSub: (time: string) => `יוצאים ב־${time}`,
  timetableFrom: (day: string) => `הלו״ז של היום הזה עוד לא פורסם, לכן המסלולים לפי ${day}`,
  howTimes: {
    button: 'איך מחשבים את הזמנים',
    title: 'מאיפה הזמנים?',
    body: [
      'הזמנים לא לקוחים מהלו״ז. הם נמדדים מנסיעות אמיתיות: מיקומי ה־GPS של האוטובוסים באותו יום בשבוע ובאותה שעה, ב־4 השבועות האחרונים.',
      'בנסיעה שיוצאת עכשיו מוסיפים גם את זמני ההגעה בזמן אמת ואת מהירות הקו כרגע.',
      'המסלול המומלץ הוא זה שמגיע הכי מוקדם אחרי שמביאים בחשבון עיכובים והחלפות.',
    ],
  },
  noRoute: 'לא נמצא מסלול בשעה הקרובה',
  noRouteHint: 'נבדקו קווים ישירים ומסלולים עם החלפה אחת. נסו נקודה קרובה יותר לתחנה או שעה אחרת.',
  noOriginStops: 'אין תחנות ליד נקודת היציאה',
  noDestinationStops: 'אין תחנות ליד היעד',
  planFailed: 'חישוב המסלול נכשל',
  tryAgain: 'לנסות שוב',
  /** Why an Operation failed. */
  errorCause: {
    'bad-input': 'פרטי הנסיעה לא תקינים',
    'not-found': 'לא נמצא',
    unavailable: 'נתוני התחבורה לא זמינים כרגע',
    'feedback-off': 'המשוב לא מוגדר באתר הזה',
    'rate-limit': 'יותר מדי בקשות כרגע',
  } satisfies Record<ErrorCode, string>,
  pickTwo: 'בחרו 2 מסלולים להשוואה',
  pickOneMore: 'בחרו עוד מסלול אחד',
  compareTwo: 'השוואה בין 2 המסלולים',
  compareMax: 'אפשר להשוות 2 מסלולים. בטלו בחירה כדי לבחור אחר',
  compare: 'השוואה',
  compareOff: 'ביטול',
  myRoute: {
    open: 'מסלול משלי',
    change: 'שינוי המסלול שלי',
    title: 'באילו קווים נוסעים?',
    pickFirst: 'קו ראשון',
    pickNext: 'ואז קו נוסף (לא חובה)',
    placeholder: 'מספר קו, יעד או ״רכבת קלה״',
    loadingOptions: 'מחפש קווים שיוצאים מכאן…',
    noOptions: 'לא נמצא קו שאפשר לעלות עליו מכאן בשעה הקרובה',
    optionsFailed: 'טעינת הקווים נכשלה',
    reaches: 'מגיע ליעד',
    departs: (time: string, stop: string): ReactNode => (
      <>
        {time} מ<bdi>{stop}</bdi>
      </>
    ),
    step: (n: number) => `קו ${n}`,
    removeLine: (line: string, later: boolean) => (later ? `הסרת קו ${line} והקווים שאחריו` : `הסרת קו ${line}`),
    reachedHint: 'הקו האחרון מגיע ליעד. אפשר להציג את המסלול, או להוסיף עוד קו.',
    notReachedHint: 'הקו האחרון לא מגיע ליעד. בחרו קו להחלפה.',
    maxLines: (n: number) => `אפשר עד ${n} קווים`,
    show: 'הצגת המסלול',
    cancel: 'ביטול',
    badge: 'המסלול שלי',
    remove: 'הסרה',
    removeLabel: 'הסרת המסלול שלי',
    planning: (lines: string) => `מחפש מסלול בקווים ${lines}…`,
    failed: 'חישוב המסלול שלך נכשל',
    error: {
      'via-not-near-origin': (lines: string[]) => `קו ${lines[0]} לא יוצא מתחנה קרובה לנקודת היציאה בשעה הקרובה`,
      'via-not-near-destination': (lines: string[]) => `קו ${lines.at(-1)} לא מגיע לתחנה קרובה ליעד`,
      'via-no-route': (lines: string[]) =>
        lines.length === 1
          ? `קו ${lines[0]} לא נוסע מכאן ליעד בשעה הקרובה`
          : `לא נמצאה נקודה להחלפה בזמן בין הקווים ${lines.join(', ')}`,
    },
  },
  recommended: 'מומלץ',
  recoWhy: {
    earlier: (min: number) => `מגיע ${min} דק׳ מוקדם יותר`,
    later: (min: number, why: string | null) => `מגיע ${min} דק׳ מאוחר יותר, אבל ${why ?? 'עם פחות סיכוי לאיחור'}`,
    missRisk: (pct: number, other: string) => `ב־${other} מפספסים את ההחלפה ב־${pct}% מהמקרים`,
    steadier: 'פחות עיכובים בימים עמוסים',
    noTransfer: 'בלי החלפה',
    transfer: 'החלפה קצרה יותר',
    overall: 'הכי מוקדם כשסופרים עיכובים',
    close: (other: string) => `כמעט תיקו עם ${other}`,
  },
  boardAt: (stop: string): ReactNode => (
    <>
      עולים ב<bdi>{stop}</bdi>
    </>
  ),
  tripTimes: (board: string, arrive: string) => `יציאה מהתחנה ${board}, הגעה ${arrive}`,
  timeline: {
    walk: (min: number) => `הליכה ${min} דק׳`,
    ride: (line: string, min: number) => `${line}, ${min} דק׳`,
  },
  durSource: { live: 'לפי המצב עכשיו', usual: 'בדרך כלל', timetable: 'לפי הלו״ז', loading: 'בודק…' },
  keyFact: {
    jam: (line: string) => `${line} תקוע בפקק עכשיו`,
    slow: (line: string) => `${line} איטי מהרגיל עכשיו`,
    unreliable: (n: number, of: number) => `ב־${n} מתוך ${of} הימים האחרונים לא הגיע רכב בזמן`,
    longTransfer: (min: number) => `המתנה ארוכה להחלפה, בערך ${min} דק׳`,
    late: (line: string, min: number) => `${line} מאחר לרוב, בערך ${min} דק׳`,
    nextArrives: (line: string, min: number) => (min <= 0 ? `${line} מגיע עכשיו` : `${line} הבא מגיע בעוד ${min} דק׳`),
  },
  details: {
    button: (min: number | null) => (min == null ? 'פרטים על המסלול' : `איך חושבו ${min} דק׳`),
    title: 'איך חושב הזמן',
    liveHead: 'עכשיו',
    live: 'מתי הרכב מגיע בפועל, ומה מהירות הקו ברגע זה.',
    pastHead: 'ימים קודמים',
    basisWeekday: (days: number, time: string) =>
      `נסיעות אמיתיות (GPS) מ${days === 1 ? 'יום אחד' : `־${days} ימים`}, באותו יום בשבוע, בסביבות ${time}.`,
    basisDaily: (days: number, time: string) =>
      `נסיעות אמיתיות (GPS) מ${days === 1 ? 'היום האחרון' : `־${days} הימים האחרונים`}, בסביבות ${time}.`,
    noData: 'אין מספיק נסיעות מתועדות בשעה הזאת, לכן הזמן לפי הלו״ז.',
    usual: 'בדרך כלל',
    badDay: 'ביום עמוס',
    best: 'במקרה הטוב',
    typicalDelay: 'איחור רגיל',
    transferAt: 'החלפה ב',
    transferWait: 'המתנה להחלפה',
    walk: 'הליכה',
    missed: 'ימים שבהם לא הגיע רכב',
    nOf: (n: number, of: number) => `${n} מתוך ${of}`,
    noGps: (line: string) => `ל${line} אין נתוני GPS, החישוב לפי הלו״ז.`,
  },
  close: 'סגירה',
  compareThis: (route: string) => `השוואה: ${route}`,
  yourStop: 'התחנה שלך',
  vehicleNear: 'רכב בקרבת התחנה',
  fromField: 'מוצא',
  toField: 'יעד',

  compareTitle: 'השוואת מסלולים',
  compareKind: 'סוג ההשוואה',
  tabNow: 'עכשיו',
  tabPast: 'בימים קודמים',
  calculating: 'מחשב…',
  verdictNow: 'עדיף עכשיו',
  verdictPlanned: 'הבחירה הבטוחה יותר',
  raceLane: (label: string, arrive: string, busy: string | null) =>
    `${label}: הגעה ${arrive}${busy ? `, ביום עמוס עד ${busy}` : ''}`,
  raceBusyAt: (time: string) => `ביום עמוס עד ${time}`,
  verdictDiff: (diff: number) =>
    diff ? `בערך ${diff} דק׳ מהר יותר, כולל הסיכון לעיכובים` : 'כמעט אותו זמן, כולל הסיכון לעיכובים',
  why: {
    eta: (a: string, b: string) => `צפי הגעה עכשיו: ${a}, לעומת ${b}`,
    badDay: (a: number, b: number) => `ביום עמוס: ${a} דק׳, לעומת ${b} דק׳`,
    weakTransfer: (min: number) => `במסלול השני מחכים להחלפה ${min} דק׳ בממוצע`,
    stuck: (line: string, rate: string) => `${line} תקוע עכשיו: ${rate} מהמהירות הרגילה`,
    alsoSlow: (line: string) => `שימו לב: גם ${line} איטי כרגע`,
  },
  rows: {
    liveArrive: 'הגעה לפי המצב עכשיו',
    firstVehicle: 'הרכב הראשון',
    speedNow: 'מהירות עכשיו, לעומת הרגיל',
    typical: 'משך הנסיעה בדרך כלל',
    badDay: 'משך הנסיעה ביום עמוס',
    typicalDelay: 'איחור רגיל בתחנה הראשונה',
    transfer: 'המתנה ממוצעת להחלפה',
    walk: 'הליכה',
  },
  live: 'בזמן אמת',
  scheduled: 'לפי הלו״ז',
  noTransfer: 'אין החלפה',
  footNow: '״לפי המצב עכשיו״ משלב זמני הגעה בזמן אמת, זמן הנסיעה הרגיל בשעה הזאת, ואת מהירות הקו כרגע לעומת הרגיל.',
  basis: 'אילו ימים להשוות',
  basisWeekday: 'אותו יום, 4 שבועות',
  basisDaily: '5 ימים אחרונים',
  replaying: 'משחזר נסיעות מימים קודמים…',
  ifYouLeft: (time: string, verdict: string) => `אם הייתם יוצאים ב־${time}: ${verdict}`,
  tie: 'בימים הקודמים זה היה תיקו, אז כדאי להחליט לפי המצב עכשיו',
  fasterOn: (label: string, n: number, of: number) => `${label} היה מהיר יותר ב־${n} מתוך ${of} הימים`,
  noData: 'אין נתונים',
  noBus: 'לא הגיע רכב',
  arriveAt: (time: string) => `הגעה ${time}`,
  loading: 'טוען…',
  median: 'חציון',
  footPast:
    'השחזור משרשר נסיעות שנמדדו ב־GPS: הרכב הראשון שעבר בתחנה אחרי שהייתם מגיעים אליה, זמן הנסיעה האמיתי שלו, ההחלפה וההליכה. ~ מסמן זמן משוער במקום שבו חסרו נתונים. ״5 ימים אחרונים״ הם ימים מאותו סוג: ימי חול או סופי שבוע.',
  dotsAria: 'זמני נסיעה בימים קודמים',
  dotsCaption: 'כל נקודה היא יום אחד בעבר, לפי כמה זמן לקחה הנסיעה',

  trafficHere: (kmh: number) => (
    <>
      אוטובוסים נוסעים כאן עכשיו ב־<b>{kmh} קמ״ש</b>
    </>
  ),
  trafficRoads: (kmh: number) => (
    <>
      התנועה כאן זזה עכשיו ב־<b>{kmh} קמ״ש</b>
    </>
  ),
  trafficFree: (kmh: number) => `בכביש פנוי: ${kmh} קמ״ש`,
  trafficUsual: (kmh: number) => `לפני שבוע באותה שעה: ${kmh} קמ״ש`,
  trafficNoUsual: 'אין כאן נתון מלפני שבוע, הצבע לפי המהירות בלבד',
  trafficSource: 'מיקומי GPS של אוטובוסים (Open Bus Stride)',
  trafficSourceRoads: 'נתוני תנועה בכבישים',
}

export type Messages = typeof he

/** What the line screen counts, by mode: [one, many]. */
const EN_UNITS: Record<Mode, [string, string]> = {
  bus: ['bus', 'buses'],
  brt: ['bus', 'buses'],
  ondemand: ['bus', 'buses'],
  train: ['train', 'trains'],
  lrt: ['train', 'trains'],
  cable: ['cabin', 'cabins'],
}

const en: Messages = {
  appName: 'Smart Line',
  tagline: 'Pick a route by what happens on the road, not just the timetable',
  nearbyStops: 'Nearby stops',
  meters: (n) => `${n} m`,
  minutes: 'min',
  minutesN: (n) => `${n} min`,
  stopMeta: (city, code) => (
    <>
      <bdi>{city}</bdi>, stop {code}
    </>
  ),
  stopCode: (code) => `Stop ${code}`,

  map: 'Map',
  myLocation: 'My location',
  fromPlaceholder: 'From where?',
  toPlaceholder: 'Where to?',
  swap: 'Swap start and destination',
  whenAria: 'When are you leaving',
  departAria: 'Departure time',
  whenNow: 'Now',
  whenLater: 'Later',
  dateAria: 'Departure date',
  pickDateAria: 'Pick a date from the calendar',
  now: 'Now',
  language: 'עברית',
  languageAria: 'החלפה לעברית',
  themeAria: (theme) => `Theme: ${theme}`,
  themes: { system: 'same as device', light: 'light', dark: 'dark' },
  trip: 'Plan a trip',
  tripTo: (place) => `To ${place}`,
  feedback: {
    button: 'Send feedback',
    title: 'Feedback',
    intro: 'What worked, what didn’t, what’s missing?',
    message: 'Your feedback',
    contact: 'How to reach you (optional)',
    screenshot: 'Screenshot (optional)',
    removeScreenshot: 'Remove screenshot',
    badImage: 'Couldn’t read that image. Try another file.',
    attached: 'A link to the screen you’re on is included.',
    send: 'Send',
    sending: 'Sending…',
    thanks: 'Thanks, feedback received',
    failed: 'Sending the feedback failed. You can try again.',
    off: 'Feedback isn’t set up on this server yet.',
    busy: 'A lot of feedback came in this hour. You can try again later.',
  },
  mapCredits: 'Map credits',
  zoomForStops: 'Zoom in to see stops',
  resizeSheet: 'Resize panel',
  back: 'Back',

  searchFrom: 'Where are you leaving from?',
  searchTo: 'Where to?',
  searchLine: 'Find a line or stop',
  lineOrStop: 'Line / stop',
  searchLineHint: 'Where the line is now, and when it reaches your stop',
  searchLinePlaceholder: 'Line number (like 172) or stop name',
  searchLineEmpty: 'Type a line number, like 172, 5 or “light rail”. A stop name or number works too.',
  searchHint: 'Search an address, place, stop name or stop number',
  searchLineInstead: 'Find a line',
  pickOnMap: 'Pick on the map',
  pickOnMapToast: 'Tap the map to choose a point',
  resultLines: 'Lines',
  resultPlaces: 'Places and addresses',
  resultStops: 'Stops',
  frequentDestinations: 'Frequent destinations',
  frequentLines: 'Frequent lines',
  timesN: (n) => (n === 1 ? 'once' : `${n} times`),
  mapRetrying: 'The map didn’t load. Retrying…',
  tripsN: (n) => (n === 1 ? '1 trip' : `${n} trips`),
  forgetDestination: (name) => `Remove ${name} from frequent destinations`,
  noResults: 'No results',
  noResultsHint: 'Try a street name, place or stop name',
  noResultsLineHint: 'Try another line number, or a stop name or number',
  pointOnMap: 'Point on the map',
  locationDenied: 'No access to your location. Long-press the map to choose a point instead',
  startHere: 'Start here',
  goHere: 'Go here',
  chooseBoth: 'Choose a start point and a destination',

  modes: {
    bus: 'Bus',
    brt: 'Metronit',
    train: 'Train',
    lrt: 'Light rail',
    cable: 'Cable car',
    ondemand: 'On-demand line',
  },
  modeTitles: {
    bus: 'Bus',
    brt: 'Metronit (BRT)',
    train: 'Israel Railways',
    lrt: 'Light rail',
    cable: 'Cable car',
    ondemand: 'On-demand line',
  },
  toward: (dest) => (
    <>
      To <bdi>{dest}</bdi>
    </>
  ),
  joinThen: ' then ',
  legArrow: ' → ',

  linesFailed: 'Loading the lines failed',
  noRidesSoon: 'No rides in the next two hours',
  noRidesSoonHint: 'Try another stop or another time',
  liveEtas: 'Live arrival times',
  scheduleOnly: 'No live data at this stop, showing the timetable',
  liveAt: (time) => `${time} live`,
  scheduledAt: (times) => `Scheduled ${times}`,

  locatingVehicles: 'Finding this line’s buses…',
  vehiclesActive: (n, kmh, mode) => {
    const [one, many] = EN_UNITS[mode]
    return `${n === 1 ? `1 ${one}` : `${n} ${many}`} running on the line now, averaging ${kmh} km/h`
  },
  noVehicles: 'Nothing is running on this line right now',
  noStopList: 'Today’s stop list for this line isn’t published yet. Buses on the map are live.',
  liveWord: 'live',
  timetableFailed: 'Loading the timetable failed',
  timetableEmpty: 'This line has no departures from this stop today',
  timetableLabel: (stop) => `Timetable at ${stop}`,
  kmh: (n) => `${n} km/h`,
  vehicleId: (id) => `ID ${id}`,
  updatedAgo: (s) => (s < 90 ? `Updated ${s} s ago` : `Updated ${Math.round(s / 60)} min ago`),

  planning: 'Finding routes',
  planStages: ['Finding nearby stops', 'Checking lines', 'Working out transfers', 'Sorting by arrival'],
  routesN: (n) => (n === 1 ? '1 route' : `${n} routes`),
  planSub: (time) => `Leaving at ${time}`,
  timetableFrom: (day) => `This day’s timetable isn’t out yet, so routes follow ${day}`,
  howTimes: {
    button: 'How trip times are worked out',
    title: 'Where do the times come from?',
    body: [
      'Times don’t come from the timetable. They’re measured from real rides: bus GPS positions on the same weekday and hour over the last 4 weeks.',
      'For a trip leaving now, live arrival times and the line’s current speed are added in.',
      'The recommended route is the one that arrives earliest once delays and transfers are counted.',
    ],
  },
  noRoute: 'No route found in the next hour',
  noRouteHint: 'Direct lines and routes with one transfer were checked. Try a point closer to a stop, or another time.',
  noOriginStops: 'No stops near your start point',
  noDestinationStops: 'No stops near your destination',
  planFailed: 'Route planning failed',
  tryAgain: 'Try again',
  errorCause: {
    'bad-input': "The trip details aren't valid",
    'not-found': 'Not found',
    unavailable: "Transit data isn't available right now",
    'feedback-off': "Feedback isn't set up on this site",
    'rate-limit': 'Too many requests just now',
  },
  pickTwo: 'Pick 2 routes to compare',
  pickOneMore: 'Pick one more route',
  compareTwo: 'Compare the 2 routes',
  compareMax: 'You can compare 2 routes. Unpick one to choose another',
  compare: 'Compare',
  compareOff: 'Cancel',
  myRoute: {
    open: 'My own route',
    change: 'Change my route',
    title: 'Which lines do you want to take?',
    pickFirst: 'First line',
    pickNext: 'Then another line (optional)',
    placeholder: 'Line number, destination or light rail',
    loadingOptions: 'Finding lines that leave from here…',
    noOptions: 'No line you can board from here in the next hour',
    optionsFailed: 'Loading the lines failed',
    reaches: 'reaches your destination',
    departs: (time, stop) => (
      <>
        {time} from <bdi>{stop}</bdi>
      </>
    ),
    step: (n) => `Line ${n}`,
    removeLine: (line, later) => (later ? `Remove line ${line} and the lines after it` : `Remove line ${line}`),
    reachedHint: 'The last line reaches your destination. Show the route, or add another line.',
    notReachedHint: 'The last line doesn’t reach your destination. Pick a line to change to.',
    maxLines: (n) => `Up to ${n} lines`,
    show: 'Show route',
    cancel: 'Cancel',
    badge: 'My route',
    remove: 'Remove',
    removeLabel: 'Remove my route',
    planning: (lines) => `Looking for a route on lines ${lines}…`,
    failed: 'Planning your route failed',
    error: {
      'via-not-near-origin': (lines) => `Line ${lines[0]} doesn't leave from a stop near your start in the next hour`,
      'via-not-near-destination': (lines) => `Line ${lines.at(-1)} doesn't reach a stop near your destination`,
      'via-no-route': (lines) =>
        lines.length === 1
          ? `Line ${lines[0]} doesn't run from here to your destination in the next hour`
          : `No transfer point in time was found between lines ${lines.join(', ')}`,
    },
  },
  recommended: 'Recommended',
  recoWhy: {
    earlier: (min) => `Arrives ${min} min earlier`,
    later: (min, why) =>
      `Arrives ${min} min later, but ${why ? why[0]!.toLowerCase() + why.slice(1) : 'is less likely to run late'}`,
    missRisk: (pct, other) => `On ${other} the transfer is missed ${pct}% of the time`,
    steadier: 'Fewer delays on busy days',
    noTransfer: 'No transfer',
    transfer: 'Shorter transfer',
    overall: 'Earliest once delays are counted',
    close: (other) => `Close call with ${other}`,
  },
  boardAt: (stop) => (
    <>
      Board at <bdi>{stop}</bdi>
    </>
  ),
  tripTimes: (board, arrive) => `Leaves the stop ${board}, arrives ${arrive}`,
  timeline: {
    walk: (min) => `${min} min walk`,
    ride: (line, min) => `${line}, ${min} min`,
  },
  durSource: { live: 'with traffic now', usual: 'usually', timetable: 'timetable', loading: 'checking…' },
  keyFact: {
    jam: (line) => `${line} is stuck in traffic now`,
    slow: (line) => `${line} is slower than usual now`,
    unreliable: (n, of) => `On ${n} of the last ${of} days no bus came in time`,
    longTransfer: (min) => `Long transfer wait, about ${min} min`,
    late: (line, min) => `${line} usually runs about ${min} min late`,
    nextArrives: (line, min) => (min <= 0 ? `${line} is arriving now` : `Next ${line} in ${min} min`),
  },
  details: {
    button: (min) => (min == null ? 'Route details' : `How ${min} min was calculated`),
    title: 'How the time was calculated',
    liveHead: 'Right now',
    live: 'When the bus is actually arriving, and how fast the line is moving at the moment.',
    pastHead: 'Past days',
    basisWeekday: (days, time) =>
      `Real rides (GPS) from ${days === 1 ? '1 day' : `${days} days`}, on the same weekday, around ${time}.`,
    basisDaily: (days, time) =>
      `Real rides (GPS) from the last ${days === 1 ? 'day' : `${days} days`}, around ${time}.`,
    noData: 'Not enough recorded rides at this hour, so this uses the timetable.',
    usual: 'Usually',
    badDay: 'On a busy day',
    best: 'At best',
    typicalDelay: 'Typical delay',
    transferAt: 'Change at',
    transferWait: 'Transfer wait',
    walk: 'Walking',
    missed: 'Days no bus came',
    nOf: (n, of) => `${n} of ${of}`,
    noGps: (line) => `${line} has no GPS data, so this uses the timetable.`,
  },
  close: 'Close',
  compareThis: (route) => `Compare: ${route}`,
  yourStop: 'Your stop',
  vehicleNear: 'Bus near this stop',
  fromField: 'From',
  toField: 'To',

  compareTitle: 'Compare routes',
  compareKind: 'Comparison type',
  tabNow: 'Now',
  tabPast: 'Past days',
  calculating: 'Calculating…',
  verdictNow: 'Better right now',
  verdictPlanned: 'The safer choice',
  raceLane: (label, arrive, busy) => `${label}: arrive ${arrive}${busy ? `, up to ${busy} on a busy day` : ''}`,
  raceBusyAt: (time) => `busy day: by ${time}`,
  verdictDiff: (diff) =>
    diff ? `About ${diff} min faster once delay risk is counted` : 'About the same once delay risk is counted',
  why: {
    eta: (a, b) => `Expected arrival now: ${a}, versus ${b}`,
    badDay: (a, b) => `On a busy day: ${a} min, versus ${b} min`,
    weakTransfer: (min) => `On the other route the transfer wait averages ${min} min`,
    stuck: (line, rate) => `${line} is stuck right now: ${rate} of its usual speed`,
    alsoSlow: (line) => `Heads up: ${line} is slow right now too`,
  },
  rows: {
    liveArrive: 'Arrival with conditions now',
    firstVehicle: 'First bus',
    speedNow: 'Speed now, compared with usual',
    typical: 'Usual trip time',
    badDay: 'Trip time on a busy day',
    typicalDelay: 'Typical delay at the first stop',
    transfer: 'Average transfer wait',
    walk: 'Walking',
  },
  live: 'live',
  scheduled: 'scheduled',
  noTransfer: 'No transfer',
  footNow:
    '“With conditions now” combines live arrival times, the usual ride time at this hour, and the line’s current speed compared with usual.',
  basis: 'Which past days to compare',
  basisWeekday: 'Same weekday, 4 weeks',
  basisDaily: 'Last 5 days',
  replaying: 'Replaying rides from past days…',
  ifYouLeft: (time, verdict) => `If you’d left at ${time}: ${verdict}`,
  tie: 'It was a tie on past days, so decide by conditions now',
  fasterOn: (label, n, of) => `${label} was faster on ${n} of ${of} days`,
  noData: 'No data',
  noBus: 'No bus came',
  arriveAt: (time) => `arrive ${time}`,
  loading: 'Loading…',
  median: 'Median',
  footPast:
    'The replay chains rides measured by GPS: the first bus that passed the stop after you’d have reached it, its real ride time, the transfer and the walk. ~ marks an estimate where data was missing. “Last 5 days” counts days of the same kind: weekdays or weekends.',
  dotsAria: 'Trip times on past days',
  dotsCaption: 'Each dot is one past day, placed by how long the trip took',

  trafficHere: (kmh) => (
    <>
      Buses are moving here at <b>{kmh} km/h</b>
    </>
  ),
  trafficRoads: (kmh) => (
    <>
      Traffic is moving here at <b>{kmh} km/h</b>
    </>
  ),
  trafficFree: (kmh) => `On a clear road: ${kmh} km/h`,
  trafficUsual: (kmh) => `Same time last week: ${kmh} km/h`,
  trafficNoUsual: 'No data from last week here, so the colour shows speed only',
  trafficSource: 'Bus GPS positions (Open Bus Stride)',
  trafficSourceRoads: 'Road traffic data',
}

export const MESSAGES = { he, en } as const
