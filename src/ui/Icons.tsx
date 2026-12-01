// App icons, from lucide (tree-shaken: only these end up in the bundle).
// Stroke width and colour come from the global `svg` rule in styles/global.css.
// Directional icons carry `styles.flip`: they are drawn for Hebrew (RTL) and mirrored by CSS in English.
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  CableCar,
  Footprints,
  CalendarDays,
  History,
  Info,
  Search,
  LocateFixed,
  MapPin,
  MessageSquare,
  Route,
  TrainFront,
  TramFront,
  X,
  CircleAlert,
  CircleCheck,
  Moon,
  Sun,
  SunMoon,
  RefreshCw,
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
export const SearchIcon = () => <Search aria-hidden />
export const CalendarIcon = () => <CalendarDays aria-hidden />
export const CheckIcon = () => <CircleCheck aria-hidden />
export const LightIcon = () => <Sun aria-hidden />
export const DarkIcon = () => <Moon aria-hidden />
export const UpdateIcon = () => <RefreshCw aria-hidden />
/** Filled when `on` (a favorite). */
export const StarIcon = ({ on }: { on: boolean }) => <Star aria-hidden fill={on ? 'currentColor' : 'none'} />
export const AutoThemeIcon = () => <SunMoon aria-hidden />
