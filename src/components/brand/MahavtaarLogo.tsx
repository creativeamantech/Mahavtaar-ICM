export const MAHAVTAAR_LOGO_SRC = '/assets/aistudio/Mahavtaar-Logo_4c3e3a78.jpg';

export const MAHAVTAAR_SPECTRUM_COLORS = [
  { name: 'Violet', hex: '#85258F', cssVar: '--brand-violet' },
  { name: 'Magenta', hex: '#D51B91', cssVar: '--brand-magenta' },
  { name: 'Blue', hex: '#079BD2', cssVar: '--brand-blue' },
  { name: 'Cyan', hex: '#18B8D0', cssVar: '--brand-cyan' },
  { name: 'Green', hex: '#39A94A', cssVar: '--brand-green' },
  { name: 'Lime', hex: '#A6CE39', cssVar: '--brand-lime' },
  { name: 'Yellow', hex: '#F4D323', cssVar: '--brand-yellow' },
  { name: 'Orange', hex: '#F7941D', cssVar: '--brand-orange' },
  { name: 'Red', hex: '#E52B35', cssVar: '--brand-red' },
] as const;

export interface MahavtaarLogoProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showText?: boolean;
  compact?: boolean;
  title?: string;
  subtitle?: string;
  titleClassName?: string;
  subtitleClassName?: string;
  className?: string;
}

const TILE_SIZES: Record<NonNullable<MahavtaarLogoProps['size']>, string> = {
  sm: 'w-8 h-8 p-1 rounded-[8px]',
  md: 'w-9 h-9 p-1 rounded-[8px]',
  lg: 'w-11 h-11 p-1.5 rounded-[10px]',
  xl: 'w-14 h-14 p-1.5 rounded-[12px]',
};

/**
 * Renders the authoritative multicolour Mahavtaar brand mark inside a crisp white
 * rounded emblem tile so the white meditation silhouette and full colour spectrum
 * remain completely unaltered on both light and dark surfaces.
 */
export function MahavtaarLogo({
  size = 'md',
  showText = true,
  compact = false,
  title = 'MAHAVTAAR',
  subtitle = 'Intelligent Case Manager',
  titleClassName = '',
  subtitleClassName = '',
  className = '',
}: MahavtaarLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2 min-w-0 ${className}`}>
      <span
        className={`bg-white border border-[var(--border-default)] inline-flex items-center justify-center shrink-0 overflow-hidden shadow-2xs ${TILE_SIZES[size]}`}
      >
        <img
          src={MAHAVTAAR_LOGO_SRC}
          alt="Mahavtaar official multicolour brand mark"
          className="w-full h-full object-contain block select-none"
          draggable={false}
        />
      </span>
      {showText && !compact && (
        <span className="min-w-0 flex flex-col">
          <span
            className={`block text-[14px] font-bold tracking-[0.02em] truncate leading-tight ${titleClassName || 'text-[var(--text-primary)]'}`}
          >
            {title}
          </span>
          <span
            className={`block text-[9.5px] font-medium tracking-[0.02em] uppercase whitespace-nowrap mt-0.5 ${subtitleClassName || 'text-[var(--text-muted)]'}`}
          >
            {subtitle}
          </span>
        </span>
      )}
    </span>
  );
}

/**
 * Restrained full-spectrum brand accent bar spanning Violet -> Magenta -> Blue -> Cyan -> Green -> Yellow -> Orange -> Red.
 * Intended sparingly for signature brand headers (Login card, Sidebar header edge, Loading screen, Export headers).
 */
export function BrandSpectrumBar({
  heightClass = 'h-[2px]',
  className = '',
}: {
  heightClass?: string;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      style={{ backgroundImage: 'var(--brand-spectrum-gradient)' }}
      className={`w-full shrink-0 ${heightClass} ${className}`}
    />
  );
}
