import { Package } from 'lucide-react'
import { ART_ICONS } from '../../assets/art/manifest.js'

const CATEGORY_ICON_MAP = {
  bags: 'backpack',
  bag: 'backpack',
  backpack: 'backpack',
  books: 'diary',
  book: 'diary',
  notes: 'diary',
  documents: 'diary',
  document: 'diary',
  'id cards': 'diary',
  'id card': 'diary',
  diary: 'diary',
  bottles: 'bottle',
  bottle: 'bottle',
  'water bottle': 'bottle',
  phones: 'phone',
  phone: 'phone',
  electronics: 'phone',
  audio: 'headphones',
  headphones: 'headphones',
  earbuds: 'headphones',
  keys: 'keys',
  key: 'keys',
}

/**
 * Maps a campus item category to its circular hand-drawn icon (or a neutral
 * generic icon badge for unmapped categories).
 */
export function CategoryIcon({ category, size = 36, className = '' }) {
  const key = CATEGORY_ICON_MAP[String(category || '').trim().toLowerCase()]
  const icon = key ? ART_ICONS[key] : null

  if (!icon) {
    return (
      <span
        aria-hidden="true"
        style={{ width: size, height: size }}
        className={`inline-flex shrink-0 items-center justify-center rounded-full border border-[#d2c8b8] dark:border-[#344d5b] bg-[#f2ede4] dark:bg-[#182932] text-[#4b5d61] dark:text-[#a6b7bf] ${className}`}
      >
        <Package style={{ width: Math.round(size * 0.48), height: Math.round(size * 0.48) }} />
      </span>
    )
  }

  return (
    <picture className={`inline-block shrink-0 ${className}`} style={{ width: size, height: size }}>
      <source type="image/webp" srcSet={`${icon.webp256} 1x, ${icon.webp512} 2x`} />
      <img
        src={icon.png256}
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        className="h-full w-full rounded-full object-cover"
      />
    </picture>
  )
}

export default CategoryIcon
