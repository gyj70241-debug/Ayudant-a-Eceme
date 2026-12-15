import { useEffect, useRef } from 'react';

interface BackgroundVideoLayerProps {
  variant: 'login' | 'dashboard';
}

export function BackgroundVideoLayer({ variant }: BackgroundVideoLayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    video.muted = true;
    video.defaultMuted = true;
    video.volume = 0;

    const playPromise = video.play();
    if (playPromise !== undefined) {
      playPromise.catch(() => {
        // Autoplay silently deferred by browser policy until interaction
      });
    }
  }, [variant]);

  const videoFilterClass =
    variant === 'login'
      ? 'brightness-[0.85] contrast-[1.16] saturate-[1.18] scale-[1.02]'
      : 'brightness-[1.06] contrast-[1.12] saturate-[1.24] scale-[1.02]';

  const scrimClass =
    variant === 'login' ? 'login-hud-video-scrim' : 'dashboard-video-scrim';

  return (
    <div
      aria-hidden="true"
      className="no-print fixed inset-0 z-0 overflow-hidden pointer-events-none select-none"
    >
      <video
        ref={videoRef}
        src="/assets/aistudio/Presentaci_n_institucional_de_we__0e5f57f3_0485b7b6.mp4"
        autoPlay
        loop
        muted
        playsInline
        preload="metadata"
        disablePictureInPicture
        tabIndex={-1}
        className={`w-full h-full object-cover ${videoFilterClass}`}
      />
      <div className={`absolute inset-0 ${scrimClass}`} />
    </div>
  );
}
