import { lazy, Suspense } from 'react'

// KaTeX and its fonts come only when a formula is first shown (a dialog), not with the screen.
const TexRender = lazy(() => import('./TexRender'))

/** A formula typeset like LaTeX. KaTeX never wraps inside one: give each part that may break its own `Tex`. */
export function Tex({ tex, block }: { tex: string; block?: boolean }) {
  return (
    <Suspense fallback={null}>
      <TexRender tex={tex} block={block} />
    </Suspense>
  )
}
