// Round flags for the language switch: drawn here (an emoji flag is missing on Windows), cropped square so the
// button's circle shows the middle of each. Colours are the flags' own, the same in light and dark.

/** Israel: the two blue stripes and the Star of David. */
export function IsraelFlag() {
  return (
    <svg viewBox="0 0 30 30" aria-hidden="true">
      <g stroke="none">
        <rect width="30" height="30" fill="#fff" />
        <rect y="4" width="30" height="4" fill="#0038b8" />
        <rect y="22" width="30" height="4" fill="#0038b8" />
        <path
          d="M15 9.2 20.2 18.1H9.8ZM15 20.8 9.8 11.9H20.2Z"
          fill="none"
          stroke="#0038b8"
          strokeWidth="1.3"
          strokeLinejoin="miter"
        />
      </g>
    </svg>
  )
}

/** The Union Jack, for English. */
export function UkFlag() {
  return (
    <svg viewBox="15 0 30 30" aria-hidden="true">
      <clipPath id="uk-flag-diagonals">
        <path d="M30 15h30v15zv15H0zH0V0zV0h30z" />
      </clipPath>
      <g strokeLinecap="butt" fill="none">
        <rect width="60" height="30" fill="#012169" stroke="none" />
        <path d="M0 0l60 30m0-30L0 30" stroke="#fff" strokeWidth="6" />
        <path d="M0 0l60 30m0-30L0 30" stroke="#c8102e" strokeWidth="4" clipPath="url(#uk-flag-diagonals)" />
        <path d="M30 0v30M0 15h60" stroke="#fff" strokeWidth="10" />
        <path d="M30 0v30M0 15h60" stroke="#c8102e" strokeWidth="6" />
      </g>
    </svg>
  )
}
