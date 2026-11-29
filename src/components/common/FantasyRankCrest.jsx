/**
 * Big fantasy-style heraldic crest SVG for user rank levels (Lv.1 - Lv.4).
 */
export function FantasyRankCrest({ level = 1, size = 88, className = '' }) {
  const paletteByLevel = {
    1: {
      shield: '#1D787C',
      shieldDark: '#0F4C5C',
      trim: '#E88A56',
      gem: '#FAF8F5',
      wing: '#7CBBC0',
    },
    2: {
      shield: '#256D85',
      shieldDark: '#133C4B',
      trim: '#E2E8F0',
      gem: '#38BDF8',
      wing: '#BAE6FD',
    },
    3: {
      shield: '#0F4C5C',
      shieldDark: '#07242C',
      trim: '#F59E0B',
      gem: '#10B981',
      wing: '#FCD34D',
    },
    4: {
      shield: '#1C1917',
      shieldDark: '#0C0A09',
      trim: '#FBBF24',
      gem: '#F97316',
      wing: '#FDE68A',
    },
  }

  const p = paletteByLevel[level] || paletteByLevel[1]

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label={`Level ${level} Fantasy Crest`}
    >
      {/* Outer arcane aura ring */}
      <circle cx="60" cy="62" r="52" stroke={p.trim} strokeOpacity="0.28" strokeWidth="1.5" strokeDasharray="4 4" />

      {/* Left & Right Fantasy Wings (Lv.2+) */}
      {level >= 2 && (
        <g opacity="0.95">
          <path
            d="M26 50C12 44 8 32 10 24C18 28 26 32 32 40L26 50Z"
            fill={p.wing}
          />
          <path
            d="M24 62C12 58 9 50 11 43C18 46 24 49 29 55L24 62Z"
            fill={p.wing}
            fillOpacity="0.8"
          />
          <path
            d="M94 50C108 44 112 32 110 24C102 28 94 32 88 40L94 50Z"
            fill={p.wing}
          />
          <path
            d="M96 62C108 58 111 50 109 43C102 46 96 49 91 55L96 62Z"
            fill={p.wing}
            fillOpacity="0.8"
          />
        </g>
      )}

      {/* Crown (Lv.3+) */}
      {level >= 3 && (
        <path
          d="M42 26L48 13L60 22L72 13L78 26H42Z"
          fill={p.trim}
          stroke={p.shieldDark}
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      )}

      {/* Heraldic Shield */}
      <path
        d="M30 30L60 22L90 30V60C90 81 76 96 60 104C44 96 30 81 30 60V30Z"
        fill={p.shield}
        stroke={p.trim}
        strokeWidth="3.5"
        strokeLinejoin="round"
      />

      {/* Inner Shield Split */}
      <path
        d="M60 24V101C74 94 87 80 87 60V32L60 24Z"
        fill={p.shieldDark}
        fillOpacity="0.45"
      />

      {/* Center Emblem Star / Gem */}
      <path
        d="M60 40L66 54L80 56L69 65L72 79L60 71L48 79L51 65L40 56L54 54L60 40Z"
        fill={p.trim}
      />
      <circle cx="60" cy="60" r="6" fill={p.gem} />

      {/* Level Roman / Numeric Banner */}
      <rect x="42" y="88" width="36" height="16" rx="8" fill={p.trim} />
      <text
        x="60"
        y="99"
        textAnchor="middle"
        fill={p.shieldDark}
        fontSize="9.5"
        fontWeight="800"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        LV.{level}
      </text>
    </svg>
  )
}
