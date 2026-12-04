import { renderToString } from 'katex'
import 'katex/dist/katex.min.css'
import styles from './Tex.module.css'

export default function TexRender({ tex, block = false }: { tex: string; block?: boolean }) {
  return (
    <span
      className={block ? styles.block : styles.inline}
      // Mathematics reads left to right in Hebrew too.
      dir="ltr"
      dangerouslySetInnerHTML={{ __html: renderToString(tex, { displayMode: block, throwOnError: false }) }}
    />
  )
}
