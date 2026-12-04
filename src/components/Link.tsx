import { createLink, type LinkComponent } from '@tanstack/react-router'
import { Link as AriaLink, type LinkProps as AriaLinkProps } from 'react-aria-components'

// The app's links: the router's typed `to`/`params`/`search` on react-aria's Link, so a link presses exactly like a
// button (`data-pressed` while the finger is down, never when it starts a scroll). See ui/Button.tsx.

const AriaAnchor = (props: Omit<AriaLinkProps, 'className'> & { className?: string }) => <AriaLink {...props} />
const RouterLink = createLink(AriaAnchor)

export const Link: LinkComponent<typeof AriaAnchor> = (props) => <RouterLink {...props} />
