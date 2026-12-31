interface VerifiedBadgeProps {
  size?: number;
  className?: string;
  title?: string;
}

/**
 * Crisp blue verified checkmark badge for Paid Live & verified accounts.
 */
export function VerifiedBadge({
  size = 15,
  className = '',
  title = 'Verified Paid Live Creator',
}: VerifiedBadgeProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-label={title}
      role="img"
      className={`inline-block shrink-0 align-middle ${className}`}
    >
      <title>{title}</title>
      <path
        d="M12 2L14.6 4.1L17.9 4.2L19.1 7.3L21.8 9.2L21.1 12.5L21.8 15.8L19.1 17.7L17.9 20.8L14.6 20.9L12 23L9.4 20.9L6.1 20.8L4.9 17.7L2.2 15.8L2.9 12.5L2.2 9.2L4.9 7.3L6.1 4.2L9.4 4.1L12 2Z"
        fill="#1D9BF0"
      />
      <path
        d="M8.5 12.5L10.9 14.9L15.8 9.6"
        stroke="#FFFFFF"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
