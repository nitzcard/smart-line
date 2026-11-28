/** Joins class names, skipping the falsy ones: cx(styles.card, active && styles.active). */
export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')
