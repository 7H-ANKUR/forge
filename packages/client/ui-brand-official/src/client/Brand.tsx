import type { CSSProperties } from 'react'
import type { SidebarBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import forgeLogoIconUrl from './assets/forge-logo-icon.svg'

const wordmarkStyle: CSSProperties = {
  fontWeight: 800,
  fontSize: 16,
  letterSpacing: '0.06em',
  lineHeight: 1,
  color: 'var(--dsw-alias-label-primary)',
  display: 'inline-flex',
  alignItems: 'baseline',
}

const dotStyle: CSSProperties = {
  color: 'var(--dsw-alias-button-info-fill)',
}

/** Props injected into {@link OfficialBrandName} from the common locale dictionary. */
export interface OfficialBrandNameProps {
  /** Localized product wordmark supplied by `brand.localBuild`. */
  brandTitle?: string | undefined
}

/**
 * Render the official standalone FORGE icon asset without altering its SVG artwork.
 * @param props - Host-supplied mark presentation.
 * @returns the official FORGE icon artwork.
 */
export function OfficialBrandMark({ size = 24 }: SidebarBrandMarkOwnerProps) {
  return (
    <img
      src={forgeLogoIconUrl}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      style={{ display: 'block', width: size, height: size, flexShrink: 0 }}
    />
  )
}

/**
 * Render the FORGE sidebar wordmark beside the standalone icon mark.
 * @param props - Localized product title supplied from the common dictionary.
 * @returns the FORGE wordmark element.
 */
export function OfficialBrandName({ brandTitle }: OfficialBrandNameProps) {
  const title = brandTitle ?? ''
  return (
    <span style={wordmarkStyle} aria-label={title}>
      {title}<span style={dotStyle} aria-hidden="true">.</span>
    </span>
  )
}
