import { useMutation } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useI18n } from '../i18n/useI18n'
import { ask, EngineError } from '../lib/engine'
import { cx } from '../lib/cx'
import { useKeyboardInset } from '../lib/keyboardInset'
import { captureScreen } from '../lib/screenshot'
import { useStore } from '../store'
import buttons from '../ui/Buttons.module.css'
import styles from './Feedback.module.css'
import { Modal } from '../ui/Dialog'
import mapStyles from './MapControls.module.css'
import { AlertIcon, FeedbackIcon } from '../ui/Icons'
import { Checkbox } from '../ui/Checkbox'
import { Button } from '../ui/Button'

/** While the form is open, its sheet keeps above the on-screen keyboard on iOS (ui/InfoDialog.module.css). */
function KeyboardInset() {
  useKeyboardInset()
  return null
}

/** The speech-bubble map button and a small form. The server turns what's sent into a GitHub issue. */
export function FeedbackButton() {
  const { m, lang } = useI18n()
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [contact, setContact] = useState('')
  const [shot, setShot] = useState<string | null>(null)
  const [withShot, setWithShot] = useState(false)
  const [shotError, setShotError] = useState(false)
  const shotRow = useRef<HTMLDivElement>(null)
  const takes = useRef(0) // a later tick or untick wins over a picture still being taken
  // Ticking the box takes the picture at once, of the screen under the form (the form itself is left out), so the
  // preview shows exactly what will be sent.
  const tickShot = async (on: boolean) => {
    const take = ++takes.current
    setWithShot(on)
    setShot(null)
    setShotError(false)
    if (!on) return
    // The form's portal: the page's child that holds the dialog.
    let form: Element | null = shotRow.current
    while (form?.parentElement && form.parentElement !== document.body) form = form.parentElement
    try {
      const url = await captureScreen(form)
      if (take === takes.current) setShot(url)
    } catch {
      if (take !== takes.current) return
      setWithShot(false)
      setShotError(true)
    }
  }
  const send = useMutation({
    mutationFn: () =>
      ask('feedback', {
        message,
        contact,
        lang,
        page: `${location.pathname}${location.search}`,
        browser: navigator.userAgent,
        ...(shot ? { screenshot: shot } : {}),
      }),
    onSuccess: () => {
      setMessage('')
      setShot(null)
      setWithShot(false)
      setOpen(false)
      useStore.getState().showToast((mm) => mm.feedback.thanks, true)
    },
  })
  return (
    <>
      <Button
        haptic
        className={cx(mapStyles.fab, mapStyles.feedback)}
        aria-label={m.feedback.button}
        title={m.feedback.button}
        aria-haspopup="dialog"
        onPress={() => setOpen(true)}
      >
        <FeedbackIcon />
      </Button>
      {open ? <KeyboardInset /> : null}
      <Modal
        title={m.feedback.title}
        isOpen={open}
        onOpenChange={(o) => {
          setOpen(o)
          if (!o) send.reset()
        }}
        onSubmit={(e) => {
          e.preventDefault()
          if (message.trim() && !send.isPending) send.mutate()
        }}
      >
        <p>{m.feedback.intro}</p>
        <label className={styles.field}>
          <span>{m.feedback.message}</span>
          <textarea required rows={5} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
        </label>
        <label className={styles.field}>
          <span>{m.feedback.contact}</span>
          <input type="text" maxLength={300} value={contact} onChange={(e) => setContact(e.target.value)} />
        </label>
        <div ref={shotRow} className={styles.shotRow}>
          <Checkbox isSelected={withShot} onChange={(on) => void tickShot(on)}>
            {m.feedback.attachScreenshot}
          </Checkbox>
          {shot ? <img className={styles.shot} src={shot} alt={m.feedback.screenshot} /> : null}
        </div>
        {shotError ? (
          <p className={styles.error} role="alert">
            <AlertIcon />
            {m.feedback.badImage}
          </p>
        ) : null}
        {/* Right above Send, where the eye is after pressing it; replaces the "link included" note. */}
        {send.isError ? (
          <p className={styles.error} role="alert">
            <AlertIcon />
            {send.error instanceof EngineError && send.error.code === 'feedback-off'
              ? m.feedback.off
              : send.error instanceof EngineError && send.error.code === 'rate-limit'
                ? m.feedback.busy
                : m.feedback.failed}
          </p>
        ) : (
          <p className={styles.note}>{m.feedback.attached}</p>
        )}
        <Button
          className={cx(buttons.primary, styles.send)}
          type="submit"
          isDisabled={send.isPending || !message.trim() || (withShot && !shot)}
        >
          {send.isPending ? m.feedback.sending : m.feedback.send}
        </Button>
      </Modal>
    </>
  )
}
