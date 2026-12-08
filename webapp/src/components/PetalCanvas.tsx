import React, { useEffect, useRef } from 'react';

interface PetalCanvasProps {
  enabled?: boolean;
}

interface Petal {
  x: number;
  y: number;
  size: number;
  speedX: number;
  speedY: number;
  angle: number;
  angleSpeed: number;
  opacity: number;
}

export const PetalCanvas: React.FC<PetalCanvasProps> = ({ enabled = true }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!enabled) return;

    // Check prefers-reduced-motion
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number | null = null;
    let previousTime = 0;
    let width = 0;
    let height = 0;
    let inView = true;
    const petals: Petal[] = [];

    const handleResize = () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.ceil(width * scale);
      canvas.height = Math.ceil(height * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);

      const count = width < 560 ? 15 : 22;
      petals.splice(0, petals.length, ...Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        size: Math.random() * 5 + 4,
        speedX: Math.random() * 20 - 6,
        speedY: Math.random() * 22 + 19,
        angle: Math.random() * Math.PI * 2,
        angleSpeed: (Math.random() - 0.5) * 1.7,
        opacity: Math.random() * 0.36 + 0.34,
      })));
    };

    const drawPetal = (x: number, y: number, size: number, angle: number, opacity: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.fillStyle = `rgba(227, 105, 156, ${opacity})`;

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(size / 2, -size / 2, size, -size / 4, size, size / 2);
      ctx.bezierCurveTo(size, size, size / 2, size, 0, size * 1.2);
      ctx.bezierCurveTo(-size / 2, size, -size, size, -size, size / 2);
      ctx.bezierCurveTo(-size, -size / 4, -size / 2, -size / 2, 0, 0);
      ctx.fill();

      ctx.restore();
    };

    const render = (time: number) => {
      const elapsed = previousTime ? Math.min(time - previousTime, 40) / 1000 : 0;
      previousTime = time;
      ctx.clearRect(0, 0, width, height);

      for (const p of petals) {
        p.x += p.speedX * elapsed;
        p.y += p.speedY * elapsed;
        p.angle += p.angleSpeed * elapsed;

        if (p.y > height + 20) {
          p.y = -20;
          p.x = Math.random() * width;
        }
        if (p.x > width + 20) {
          p.x = -20;
        } else if (p.x < -20) {
          p.x = width + 20;
        }

        drawPetal(p.x, p.y, p.size, p.angle, p.opacity);
      }

      animationFrameId = requestAnimationFrame(render);
    };

    const syncAnimation = () => {
      if (document.hidden || !inView) {
        if (animationFrameId !== null) cancelAnimationFrame(animationFrameId);
        animationFrameId = null;
        previousTime = 0;
      } else if (animationFrameId === null) {
        animationFrameId = requestAnimationFrame(render);
      }
    };

    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      syncAnimation();
    });
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(handleResize);
    handleResize();
    syncAnimation();
    observer?.observe(canvas);
    resizeObserver?.observe(canvas);
    document.addEventListener('visibilitychange', syncAnimation);
    if (!resizeObserver) window.addEventListener('resize', handleResize);

    return () => {
      observer?.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', syncAnimation);
      if (animationFrameId !== null) cancelAnimationFrame(animationFrameId);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full overflow-hidden"
    />
  );
};
