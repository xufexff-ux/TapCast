import { useEffect, useState } from 'react';
import { STAGE_BACKDROP_WIDE } from '../lib/constants';
import { isVideoBannerUrl } from '../lib/media';
import { isSafeHttpsUrl } from '../lib/security';

interface ProfileBannerMediaProps {
  src?: string | null;
  alt?: string;
  className?: string;
}

export function ProfileBannerMedia({
  src,
  alt = '',
  className = 'h-full w-full object-cover object-center opacity-95',
}: ProfileBannerMediaProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const safeSrc = src && isSafeHttpsUrl(src, false) ? src : null;
  const effectiveSrc = !failed && safeSrc ? safeSrc : STAGE_BACKDROP_WIDE;

  if (!failed && safeSrc && isVideoBannerUrl(safeSrc)) {
    return (
      <video
        key={safeSrc}
        src={safeSrc}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        aria-hidden={alt === ''}
        onError={() => setFailed(true)}
        className={className}
      />
    );
  }

  return (
    <img
      src={effectiveSrc}
      alt={alt}
      aria-hidden={alt === ''}
      referrerPolicy="no-referrer"
      onError={() => {
        if (!failed && src) setFailed(true);
      }}
      className={className}
    />
  );
}
