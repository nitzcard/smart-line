import { parseDate, Time, type CalendarDate } from '@internationalized/date'
import {
  Button,
  Calendar,
  CalendarCell,
  CalendarGrid,
  DateInput,
  DatePicker,
  DateSegment,
  Dialog,
  Group,
  Heading,
  Popover,
  TimeField,
} from 'react-aria-components'
import { AriaLocale } from './AriaLocale'
import { BackIcon, CalendarIcon } from './Icons'
import styles from './TimeInput.module.css'

// Loaded on demand (see SearchCard) so react-aria's date code isn't in the first page load.

/**
 * Hours and minutes as typeable segments: arrow keys step them, phones show a numeric keypad.
 */
export function TimeInput({
  value,
  onChange,
  label,
}: {
  value: string
  onChange: (hhmm: string) => void
  label: string
}) {
  const [h, m] = value.split(':').map(Number)
  return (
    <AriaLocale>
      <TimeField
        className={styles.field}
        aria-label={label}
        hourCycle={24}
        shouldForceLeadingZeros
        value={new Time(h ?? 0, m ?? 0)}
        onChange={(t) => t && onChange(`${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}`)}
      >
        <DateInput className={styles.input}>
          {(segment) => <DateSegment segment={segment} className={styles.segment} />}
        </DateInput>
      </TimeField>
    </AriaLocale>
  )
}

/**
 * A date: typeable day/month segments plus a calendar button. Arrow keys move around the calendar,
 * Page Up/Down change month, Escape closes it. Limited to `min`…`max` (`YYYY-MM-DD`).
 */
export function DateField(props: {
  value: string
  min: string
  max: string
  onChange: (ymd: string) => void
  label: string
  calendarLabel: string
}) {
  const toYmd = (d: CalendarDate) => d.toString()
  return (
    <AriaLocale>
      <DatePicker
        className={styles.field}
        aria-label={props.label}
        value={parseDate(props.value)}
        minValue={parseDate(props.min)}
        maxValue={parseDate(props.max)}
        onChange={(d) => d && props.onChange(toYmd(d))}
        shouldForceLeadingZeros
      >
        <Group className={styles.input}>
          <DateInput className={styles.dateSegments}>
            {(segment) => <DateSegment segment={segment} className={styles.segment} />}
          </DateInput>
          <Button className={styles.calButton} aria-label={props.calendarLabel}>
            <CalendarIcon />
          </Button>
        </Group>
        <Popover className={styles.popover} placement="bottom">
          <Dialog className={styles.dialog} aria-label={props.label}>
            <Calendar className={styles.calendar}>
              <header className={styles.calHead}>
                <Button slot="previous" className={styles.navButton}>
                  <span className={styles.prev}>
                    <BackIcon />
                  </span>
                </Button>
                <Heading className={styles.month} />
                <Button slot="next" className={styles.navButton}>
                  <span className={styles.next}>
                    <BackIcon />
                  </span>
                </Button>
              </header>
              <CalendarGrid className={styles.grid}>
                {(date) => <CalendarCell date={date} className={styles.cell} />}
              </CalendarGrid>
            </Calendar>
          </Dialog>
        </Popover>
      </DatePicker>
    </AriaLocale>
  )
}
