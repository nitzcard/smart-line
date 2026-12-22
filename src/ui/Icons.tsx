// App icons, from lucide (tree-shaken: only these end up in the bundle).
// Stroke width and colour come from the global `svg` rule in styles/global.css.
// Directional icons carry `styles.flip`: they are drawn for Hebrew (RTL) and mirrored by CSS in English.
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Bell,
  Check,
  BellRing,
  CableCar,
  Footprints,
  Clock,
  Copy,
  History,
  Info,
  Search,
  LocateFixed,
  MapPin,
  MessageSquare,
  Route,
  ScanQrCode,
  TrainFront,
  TramFront,
  X,
  CircleAlert,
  CircleCheck,
  Moon,
  Sun,
  SunMoon,
  Star,
} from 'lucide-react'
import { cx } from '../lib/cx'
import styles from './Icons.module.css'

/** "Then" between legs and between from → to. Points left: the reading direction in Hebrew. */
export const ArrowIcon = ({ size = 16 }: { size?: number }) => (
  <ArrowLeft className={cx(styles.arrow, styles.flip)} width={size} height={size} aria-hidden />
)
export const BackIcon = () => <ArrowRight className={styles.flip} aria-hidden />
export const SwapIcon = () => <ArrowUpDown aria-hidden />
export const WalkIcon = () => <Footprints aria-hidden />
export const TrainIcon = () => <TrainFront aria-hidden />
export const TramIcon = () => <TramFront aria-hidden />
export const CableIcon = () => <CableCar aria-hidden />
export const LineIcon = () => <Route aria-hidden />
export const HoldIcon = () => <MapPin aria-hidden />
export const LocateIcon = () => <LocateFixed aria-hidden />
export const HistoryIcon = () => <History aria-hidden />
export const CloseIcon = () => <X aria-hidden />
export const InfoIcon = () => <Info aria-hidden />
export const AlertIcon = () => <CircleAlert aria-hidden />
export const FeedbackIcon = () => <MessageSquare aria-hidden />
/** The tick inside a ticked checkbox (ui/Checkbox). */
export const CopyIcon = () => <Copy aria-hidden />
export const TickIcon = () => <Check aria-hidden />
export const SearchIcon = () => <Search aria-hidden />
/** Pay for the ride: scan the bus's QR code. */
export const PayIcon = () => <ScanQrCode aria-hidden />
export const ClockIcon = () => <Clock aria-hidden />
export const CheckIcon = () => <CircleCheck aria-hidden />
export const LightIcon = () => <Sun aria-hidden />
export const DarkIcon = () => <Moon aria-hidden />
/** The star's look (outline, or gold and filled) comes from its button: FavoriteButton.module.css. */
export const StarIcon = () => <Star aria-hidden />
export const BellIcon = () => <Bell aria-hidden />
export const BellRingIcon = () => <BellRing aria-hidden />
export const AutoThemeIcon = () => <SunMoon aria-hidden />

// Outline flags for the language button, drawn in lucide's style (24 grid, the same stroke and colour as the other
// icons), so the button stays as quiet as its neighbours. Not mirrored: a flag reads the same both ways.
/** Israel: the two stripes and the Star of David. */
export const IsraelFlagIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="2" y="4.5" width="20" height="15" rx="2" />
    <path d="M2 7.5h20M2 16.5h20" />
    <path d="M12 8.6l2.9 5H9.1zM12 15.4l-2.9-5h5.8z" strokeWidth="1.3" strokeLinejoin="miter" />
  </svg>
)
/** The United States: the stars' canton (dotted) and the stripes. */
export const UsFlagIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="2" y="4.5" width="20" height="15" rx="2" />
    <path d="M2 12h9.5V4.5M11.5 8.25H22M2 15.75h20" />
    <g fill="currentColor" stroke="none">
      <circle cx="5" cy="7.2" r="0.9" />
      <circle cx="8.5" cy="7.2" r="0.9" />
      <circle cx="6.75" cy="9.6" r="0.9" />
    </g>
  </svg>
)
