import { ART_SCENES } from '../../assets/art/manifest.js'

const INTENSITY_CLASSES = {
  faint: 'opacity-[0.07] sm:opacity-[0.09] dark:opacity-[0.08] sm:dark:opacity-[0.11]',
  soft: 'opacity-[0.11] sm:opacity-[0.14] dark:opacity-[0.12] sm:dark:opacity-[0.16]',
  hero: 'opacity-[0.18] sm:opacity-[0.30] dark:opacity-[0.16] sm:dark:opacity-[0.24]',
}

function buildSrcSet(widthsObj, format) {
  return [640, 1280, 2400]
    .map((w) => (widthsObj[w]?.[format] ? `${widthsObj[w][format]} ${w}w` : null))
    .filter(Boolean)
    .join(', ')
}

/**
 * Decorative illustrated scene backdrop with responsive AVIF/WebP srcset,
 * base64 placeholder, edge-fade CSS mask, and light/dark etching treatment.
 */
export function SceneBackground({
  scene = 'quad',
  intensity = 'faint',
  eager = false,
  position = 'fixed',
  className = '',
  imageClassName = 'object-cover object-center',
  maskStyle,
}) {
  const asset = ART_SCENES[scene] || ART_SCENES.quad
  const avifSrcSet = buildSrcSet(asset.widths, 'avif')
  const webpSrcSet = buildSrcSet(asset.widths, 'webp')
  const fallbackSrc = asset.widths[1280]?.webp || asset.widths[640]?.webp
  const opacityClass = INTENSITY_CLASSES[intensity] || INTENSITY_CLASSES.faint

  const defaultMask =
    intensity === 'hero'
      ? 'radial-gradient(ellipse 85% 80% at 72% 48%, rgba(0,0,0,1) 35%, rgba(0,0,0,0) 95%)'
      : 'linear-gradient(to bottom, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.85) 65%, rgba(0,0,0,0) 100%)'

  const resolvedMask = maskStyle || defaultMask

  return (
    <div
      aria-hidden="true"
      className={`${position} inset-0 pointer-events-none select-none overflow-hidden z-0 ${className}`}
      style={{
        maskImage: resolvedMask,
        WebkitMaskImage: resolvedMask,
      }}
    >
      <div
        className="absolute inset-0 bg-cover bg-center scale-105"
        style={{ backgroundImage: `url("${asset.placeholder}")` }}
      />
      <picture className="absolute inset-0 block h-full w-full">
        {avifSrcSet && (
          <source type="image/avif" srcSet={avifSrcSet} sizes="(max-width: 767px) 100vw, 100vw" />
        )}
        {webpSrcSet && (
          <source type="image/webp" srcSet={webpSrcSet} sizes="(max-width: 767px) 100vw, 100vw" />
        )}
        <img
          src={fallbackSrc}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          className={`h-full w-full ${imageClassName} ${opacityClass} mix-blend-multiply dark:mix-blend-screen dark:grayscale-[0.65] dark:brightness-[0.65] dark:contrast-[1.1] transition-opacity duration-300`}
        />
      </picture>
      <div className="hidden dark:block absolute inset-0 bg-[#0d171c]/45" />
    </div>
  )
}

export default SceneBackground
