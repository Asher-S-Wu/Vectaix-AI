export default function BrandMark({ size = 32, className = '', body = 'var(--mascot-body)', eye = 'var(--mascot-eye)', eyesClassName = '' }) {
  return <svg width={size} height={size} viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    <circle cx="40" cy="40" r="37" fill={body} />
    <g className={eyesClassName}>
      <rect x="26.5" y="26" width="9" height="20" rx="4.5" fill={eye} />
      <rect x="44.5" y="26" width="9" height="20" rx="4.5" fill={eye} />
    </g>
  </svg>;
}
