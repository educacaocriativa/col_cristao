"use client";

import { useMemo } from "react";

interface Star {
  id: number;
  x: number;
  y: number;
  size: number;
  duration: number;
  delay: number;
  opacity: number;
}

/**
 * Sorteio com semente fixa (mulberry32): as estrelas parecem aleatórias, mas
 * saem iguais no servidor e no navegador. Com Math.random() cada lado sorteava
 * posições diferentes e o React avisava que o HTML não batia (hidratação).
 */
function seededRandom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeStars(count: number): Star[] {
  const rnd = seededRandom(20260101 + count);
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return Array.from({ length: count }, (_, i) => ({
    id: i,
    x: round(rnd() * 100),
    y: round(rnd() * 100),
    size: round(rnd() * 2.5 + 0.5),
    duration: round(rnd() * 4 + 2),
    delay: round(rnd() * 5),
    opacity: round(rnd() * 0.7 + 0.3),
  }));
}

export default function StarField({ count = 80 }: { count?: number }) {
  const stars = useMemo(() => makeStars(count), [count]);

  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none">
      {stars.map((star) => (
        <div
          key={star.id}
          className="star absolute rounded-full bg-white"
          style={{
            left: `${star.x}%`,
            top: `${star.y}%`,
            width: `${star.size}px`,
            height: `${star.size}px`,
            opacity: star.opacity,
            "--duration": `${star.duration}s`,
            "--delay": `${star.delay}s`,
          } as React.CSSProperties}
        />
      ))}
      {/* Nebulosas decorativas */}
      <div
        className="absolute rounded-full pointer-events-none"
        style={{
          width: "400px",
          height: "400px",
          top: "-100px",
          right: "-100px",
          background: "radial-gradient(circle, rgba(240,192,64,0.08) 0%, transparent 70%)",
        }}
      />
      <div
        className="absolute rounded-full pointer-events-none"
        style={{
          width: "300px",
          height: "300px",
          bottom: "-50px",
          left: "-50px",
          background: "radial-gradient(circle, rgba(27,58,143,0.3) 0%, transparent 70%)",
        }}
      />
    </div>
  );
}
