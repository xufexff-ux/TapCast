import { useState } from 'react';
import { Ban, UserRound } from 'lucide-react';
import { VerifiedBadge } from './VerifiedBadge';
import { getInitials } from '../lib/constants';

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: number;
  paidLive?: boolean;
  suspended?: boolean;
  blocked?: boolean;
  borderClassName?: string;
  className?: string;
}

export function Avatar({
  src,
  name,
  size = 40,
  paidLive = false,
  suspended = false,
  blocked = false,
  borderClassName = 'border border-[#222733]',
  className = '',
}: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(!suspended && !blocked && src && !failed);
  const initials = getInitials(name);
  const fontSize = Math.max(11, Math.round(size * 0.36));
  const badgeSize = Math.max(14, Math.round(size * 0.36));
  const suspendedIconSize = Math.max(14, Math.round(size * 0.48));

  if (blocked) {
    return (
      <div
        className={`relative inline-flex shrink-0 items-center justify-center rounded-full border border-[#303746] bg-[#181C25] text-[#636B7D] select-none ${className}`}
        style={{ width: size, height: size }}
        title="TapCast User"
        aria-label="TapCast User"
      >
        <UserRound style={{ width: suspendedIconSize, height: suspendedIconSize }} strokeWidth={2} />
      </div>
    );
  }

  if (suspended) {
    return (
      <div
        className={`relative inline-flex shrink-0 items-center justify-center rounded-full border border-[#EF4444]/60 bg-[#1A0D10] text-[#EF4444] select-none ${className}`}
        style={{ width: size, height: size }}
        title="Suspended Account"
        aria-label="Suspended Account"
      >
        <Ban style={{ width: suspendedIconSize, height: suspendedIconSize }} strokeWidth={2.2} />
      </div>
    );
  }

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full bg-[#181C25] text-[#F6F7FA] select-none ${borderClassName} ${className}`}
      style={{ width: size, height: size }}
    >
      {showImage ? (
        <img
          src={src || ''}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full rounded-full object-cover"
        />
      ) : (
        <span
          className="font-display font-semibold tracking-tight text-[#F6F7FA]"
          style={{ fontSize }}
        >
          {initials}
        </span>
      )}
      {paidLive && (
        <span
          className="absolute -right-0.5 -bottom-0.5 flex items-center justify-center rounded-full bg-[#08090C] p-[1px]"
          style={{ width: badgeSize, height: badgeSize }}
          title="Verified Paid Live Creator"
        >
          <VerifiedBadge size={badgeSize - 2} />
        </span>
      )}
    </div>
  );
}

