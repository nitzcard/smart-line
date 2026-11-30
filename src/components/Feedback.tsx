import { useMutation } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { useI18n } from '../i18n/useI18n'
import { ApiError, postJson } from '../lib/api'
import { cx } from '../lib/cx'
import { useStore } from '../store'
import buttons from '../ui/Buttons.module.css'
import styles from './Feedback.module.css'
import dialogStyles from '../ui/InfoDialog.module.css'
import mapStyles from './MapControls.module.css'
import { AlertIcon, CloseIcon, FeedbackIcon } from '../ui/Icons'

/** The speech-bubble map button and a small form. The server turns what's sent into a GitHub issue. */
export function FeedbackButton() {
  const { m, lang } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [message, setMessage] = useState('')
  const [contact, setContact] = useState('')
  const send = useMutation({
    mutationFn: () =>
      postJson('/api/feedback', {
        message,
        contact,
        lang,
        page: `${location.pathname}${location.search}`,
        browser: navigator.userAgent,
      }),
    onSuccess: () => {
      setMessage('')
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
          {/* Right above Send, where the eye is after pressing it; replaces the "link included" note. */}
          {send.isError ? (
            <p className={styles.error} role="alert">
              <AlertIcon />
              {send.error instanceof ApiError && send.error.code === 'feedback-off'
                ? m.feedback.off
                : send.error instanceof ApiError && send.error.code === 'rate-limit'
                  ? m.feedback.busy
                  : m.feedback.failed}
            </p>
          ) : (
            <p className={styles.note}>{m.feedback.attached}</p>
          )}
          <button className={buttons.primary} type="submit" disabled={send.isPending || !message.trim()}>
            {send.isPending ? m.feedback.sending : m.feedback.send}
          </button>
        </form>
      </dialog>
    </>
  )
}
