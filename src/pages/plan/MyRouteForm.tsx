import { useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { Autocomplete, Input, Label, ListBox, ListBoxItem, SearchField } from 'react-aria-components'
import { lineMatches, lineQuery } from '../../../shared/lineQuery'
import { formatViaLine, parseViaLine } from '../../../shared/via'
import { AriaLocale } from '../../ui/AriaLocale'
import { cx } from '../../lib/cx'
import buttons from '../../ui/Buttons.module.css'
import { Chip } from '../../components/Chip'
import { ArrowIcon, BackIcon, CloseIcon } from '../../ui/Icons'
import { HeadRow, SheetBody, SheetFoot, SheetHead } from '../../components/Sheet'
import { useI18n } from '../../i18n/useI18n'
import { useName } from '../../lib/names'
import { parseVia, tripOf, useSetVia, type PlanSearch } from '../../lib/nav'
import { queries } from '../../lib/queries'
import type { LineOption } from '../../types'
import styles from './MyRouteForm.module.css'
import { Button } from '../../ui/Button'

// Loaded on demand (see PlanPage): react-aria's autocomplete stays out of the plan screen's first load.

const MAX_LINES = 5

/** A chosen line: its URL token (name + direction), and the option it was picked from (none when it came from a link). */
type Picked = { token: string; name: string; option?: LineOption }

/**
 * Build your own route one line at a time, on its own screen in the sheet. Each step suggests only lines that
 * work from where the previous line leaves you (first: lines leaving near the start), each direction on its
 * own row, earliest first, with the ones that reach the destination on top. Fully keyboard-driven: type to
 * filter, arrows move through the list from the input, Enter picks.
 */
export function MyRouteForm({ args, onClose }: { args: PlanSearch; onClose: () => void }) {
  const { m } = useI18n()
  const name = useName()
  const setVia = useSetVia(args)
  const [picked, setPicked] = useState<Picked[]>(() =>
    parseVia(args.via).map((token) => ({ token, name: parseViaLine(token).name })),
  )
  const tokens = picked.map((p) => p.token)
  const last = picked.at(-1)
  const canAdd = picked.length < MAX_LINES

  const submit = () => {
    if (!tokens.length) return
    setVia(tokens.join(','))
    onClose()
  }

  return (
    <AriaLocale>
      <form
        className={styles.form}
        aria-labelledby="sheet-title"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.defaultPrevented) {
            e.preventDefault() // handled: the app-wide "Escape goes back" must not also leave the plan
            onClose()
          }
        }}
      >
        <SheetHead>
          <HeadRow
            lead={
              <Button className={cx(buttons.icon, buttons.back)} aria-label={m.back} onPress={onClose}>
                <BackIcon />
              </Button>
            }
            title={m.myRoute.title}
          />
        </SheetHead>
        <SheetBody>
          {picked.length ? (
            <ol className={styles.chosen}>
              {picked.map((p, i) => (
                <li key={`${i}-${p.token}`} className={styles.step}>
                  <span className={styles.stepNo} aria-hidden="true">
                    {i + 1}
                  </span>
                  <Chip
                    route={{ mode: p.option?.mode ?? 'bus', short_name: p.name, operator_ref: p.option?.operator_ref }}
                  />
                  <span className={styles.stepText}>
                    <span className="sr-only">{m.myRoute.step(i + 1)}: </span>
                    {p.option ? m.toward(name(p.option.headsign)) : null}
                    {p.option?.reaches ? <small className={styles.reaches}>{m.myRoute.reaches}</small> : null}
                  </span>
                  <Button
                    className={styles.removeLine}
                    aria-label={m.myRoute.removeLine(p.name, i < picked.length - 1)}
                    onPress={() => setPicked(picked.slice(0, i))}
                  >
                    <CloseIcon />
                  </Button>
                </li>
              ))}
            </ol>
          ) : null}

          {canAdd ? (
            <NextLine
              key={tokens.join(',')}
              args={args}
              via={tokens}
              names={picked.map((p) => p.name)}
              label={picked.length ? m.myRoute.pickNext : m.myRoute.pickFirst}
              autoFocus={!picked.length || !!last?.option}
              onPick={(o) =>
                setPicked([
                  ...picked,
                  { token: formatViaLine({ name: o.name, lineRef: o.line_ref }), name: o.name, option: o },
                ])
              }
            />
          ) : (
            <p className={styles.hint}>{m.myRoute.maxLines(MAX_LINES)}</p>
          )}
        </SheetBody>
        <SheetFoot>
          {last?.option ? (
            <p className={styles.footHint} data-tone={last.option.reaches ? 'good' : 'warn'}>
              {last.option.reaches ? m.myRoute.reachedHint : m.myRoute.notReachedHint}
            </p>
          ) : null}
          <div className={styles.buttons}>
            <Button className={buttons.secondary} onPress={onClose}>
              {m.myRoute.cancel}
            </Button>
            <Button className={buttons.primary} type="submit" isDisabled={!tokens.length}>
              {m.myRoute.show}
            </Button>
          </div>
        </SheetFoot>
      </form>
    </AriaLocale>
  )
}

/** The combobox for the next line: suggestions from the server, filtered by what's typed. */
function NextLine(props: {
  args: PlanSearch
  via: string[]
  names: string[]
  label: string
  autoFocus: boolean
  onPick: (o: LineOption) => void
}) {
  const { m, time } = useI18n()
  const name = useName()
  const { data, isPending, isError } = useQuery(queries.lineOptions(tripOf(props.args), props.via))
  const [text, setText] = useState('')
  const options = data?.options ?? []
  const q = text.trim().toLowerCase()
  // A line is read the way the destination search reads it (shared/lineQuery): a number, with or without
  // "קו" ("1" → 1, 10, 125, R1, from the start while typing; "r1" → R1), or the light rail by any of its names
  // ("הרכבת הקלה", "רק״ל", "אדום"). Any other text: the destination, mode or operator, anywhere.
  const filter = lineQuery(text)
  const matches = (o: LineOption) =>
    (filter && lineMatches(filter, { short_name: o.name, mode: o.mode, agency: o.agency }, true)) ||
    o.name.toLowerCase().startsWith(q) ||
    `${o.headsign} ${name(o.headsign)} ${m.modes[o.mode]} ${o.agency} ${name(o.agency)}`.toLowerCase().includes(q)
  const shown = q ? options.filter(matches) : options
  const keyOf = (o: LineOption) => `${o.mode}:${o.name}:${o.line_ref}`
  const status = isPending
    ? m.myRoute.loadingOptions
    : isError
      ? m.myRoute.optionsFailed
      : data?.errorCode
        ? m.myRoute.error[data.errorCode](props.names)
        : !options.length
          ? m.myRoute.noOptions
          : null

  const labelId = useId()
  return (
    <div className={styles.combo}>
      <Autocomplete inputValue={text} onInputChange={setText}>
        <SearchField className={styles.field} aria-labelledby={labelId} autoFocus={props.autoFocus}>
          <Label id={labelId} className={styles.label}>
            {props.label}
          </Label>
          <Input
            className={styles.input}
            placeholder={m.myRoute.placeholder}
            enterKeyHint="next"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </SearchField>
        {status ? (
          <p className={styles.status} data-loading={isPending || undefined} role="status">
            {status}
          </p>
        ) : null}
        {options.length ? (
          <ListBox
            className={styles.list}
            aria-labelledby={labelId}
            items={shown}
            renderEmptyState={() => <p className={styles.empty}>{m.noResults}</p>}
            onAction={(key) => {
              const o = options.find((x) => keyOf(x) === key)
              if (o) props.onPick(o)
            }}
          >
            {(o: LineOption) => (
              <ListBoxItem id={keyOf(o)} textValue={`${o.name} ${o.headsign}`} className={styles.option}>
                <Chip route={{ mode: o.mode, short_name: o.name, operator_ref: o.operator_ref }} />
                <span className={styles.optionText}>
                  <span className={styles.optionHead}>{m.toward(name(o.headsign))}</span>
                  <small className={styles.optionMeta}>{m.myRoute.departs(time(o.depart), name(o.stop))}</small>
                  {o.reaches ? <small className={styles.reaches}>{m.myRoute.reaches}</small> : null}
                </span>
                <ArrowIcon size={14} />
              </ListBoxItem>
            )}
          </ListBox>
        ) : null}
      </Autocomplete>
    </div>
  )
}
