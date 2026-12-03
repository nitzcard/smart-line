import { useMutation } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { useI18n } from '../i18n/useI18n'
import { ask, EngineError } from '../lib/engine'
import { cx } from '../lib/cx'
import { shrinkImage } from '../lib/screenshot'
import { useStore } from '../store'
import buttons from '../ui/Buttons.module.css'
import styles from './Feedback.module.css'
import dialogStyles from '../ui/InfoDialog.module.css'
import mapStyles from './MapControls.module.css'
import { AlertIcon, AttachImageIcon, CloseIcon, FeedbackIcon } from '../ui/Icons'

/** The speech-bubble map button and a small form. The server turns what's sent into a GitHub issue. */
export function FeedbackButton() {
  const { m, lang } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [message, setMessage] = useState('')
  const [contact, setContact] = useState('')
  const [shot, setShot] = useState<string | null>(null)
  const [shotError, setShotError] = useState(false)
  const pickShot = async (file: File | undefined) => {
    setShotError(false)
    if (!file) return setShot(null)
    try {
      setShot(await shrinkImage(file))
    } catch {
      setShot(null)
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
      dialog.current?.close()
      useStore.getState().showToast((mm) => mm.feedback.thanks, true)
    },
  })
  return (
    <>
      <button
        type="button"
        className={cx(mapStyles.fab, mapStyles.feedback)}
        aria-label={m.feedback.button}
        title={m.feedback.button}
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        <FeedbackIcon />
      </button>
      <dialog
        ref={dialog}
        className={dialogStyles.dialog}
        aria-labelledby={titleId}
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
        onClose={() => send.reset()}
      >
        <form
          className={dialogStyles.inner}
          onSubmit={(e) => {
            e.preventDefault()
            if (message.trim() && !send.isPending) send.mutate()
          }}
        >
          <div className={dialogStyles.head}>
            <h3 id={titleId} className={dialogStyles.title}>
              {m.feedback.title}
            </h3>
            <button
              type="button"
              className={dialogStyles.close}
              aria-label={m.close}
              onClick={() => dialog.current?.close()}
            >
              <CloseIcon />
            </button>
          </div>
          <p>{m.feedback.intro}</p>
          <label className={styles.field}>
            <span>{m.feedback.message}</span>
            <textarea required rows={5} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
          </label>
          <label className={styles.field}>
            <span>{m.feedback.contact}</span>
            <input type="text" maxLength={300} value={contact} onChange={(e) => setContact(e.target.value)} />
          </label>
          {/* The browser's own file picker says "Choose file" in the browser's language: a button in the app's
              language opens it instead (the input stays, unseen, for the keyboard and screen readers). */}
          {shot ? (
            <div className={styles.shot}>
              <img src={shot} alt={m.feedback.screenshot} />
              <button type="button" className={buttons.text} onClick={() => setShot(null)}>
                {m.feedback.removeScreenshot}
              </button>
            </div>
          ) : (
            <label className={styles.attach}>
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => void pickShot(e.target.files?.[0])}
              />
              <AttachImageIcon />
              {m.feedback.attachScreenshot}
            </label>
          )}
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
          <button
            className={cx(buttons.primary, styles.send)}
            type="submit"
            disabled={send.isPending || !message.trim()}
          >
            {send.isPending ? m.feedback.sending : m.feedback.send}
          </button>
        </form>
      </dialog>
    </>
  )
}
