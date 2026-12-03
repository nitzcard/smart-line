import status from './Status.module.css'

/**
 * Placeholder list rows while a list of lines loads: the real rows' height and columns (ui/Rows: a star, a line
 * badge, a title over a meta line, and the trailing time when `trailing`), so nothing jumps when they come.
 */
export function SkeletonRows({ trailing = true }: { trailing?: boolean }) {
  return (
    <ul className={status.skelList} aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <li key={i} className={status.skelItem}>
          <span className={status.skel} style={{ width: 20, height: 20, borderRadius: '50%' }} />
          <span className={status.skel} style={{ width: 44, height: 28 }} />
          <span className={status.skelText}>
            <span className={status.skel} style={{ width: '60%', height: 14 }} />
            <span className={status.skel} style={{ width: '30%', height: 10 }} />
          </span>
          {trailing ? <span className={status.skel} style={{ width: 34, height: 22 }} /> : null}
        </li>
      ))}
    </ul>
  )
}
