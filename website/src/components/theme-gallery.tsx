"use client";

import Image from "next/image";
import { useRef, useState } from "react";

const THEMES = [
  {
    id: "light",
    name: "Light",
    src: "/media/theme-light.webp",
    swatch: "#f4efe6",
    mark: "#6d4ad4",
    line: "Soft white and violet. System default looks like this when your OS is set to light.",
    alt: "InfinityKeys vault in the Light theme: a pale page, violet accents, and demo keys marked FAKE.",
  },
  {
    id: "dark",
    name: "Dark",
    src: "/media/theme-dark.webp",
    swatch: "#24143f",
    mark: "#8b6cff",
    line: "Deep-space violet. System default looks like this when your OS is set to dark.",
    alt: "InfinityKeys vault in the Dark theme: a deep violet page and demo keys marked FAKE.",
  },
  {
    id: "galaxy",
    name: "Modern Galaxy",
    src: "/media/theme-galaxy.webp",
    swatch: "#f3eadf",
    mark: "#6a35c9",
    line: "Parchment pages with a purple-galaxy sidebar.",
    alt: "InfinityKeys vault in Modern Galaxy: parchment pages and a purple galaxy sidebar. Demo keys only.",
  },
  {
    id: "red",
    name: "Dark & Red",
    src: "/media/theme-dark-red.webp",
    swatch: "#14080c",
    mark: "#e23b48",
    line: "Black, with crimson accents.",
    alt: "InfinityKeys vault in Dark and Red: a black page with crimson accents. Demo keys only.",
  },
  {
    id: "terminal",
    name: "Pro Terminal",
    src: "/media/theme-pro-terminal.webp",
    swatch: "#1b1b1b",
    mark: "linear-gradient(135deg, #6b8cff, #b06cff)",
    line: "Terminal “Pro” style: dark gray and mono type.",
    alt: "InfinityKeys vault in Pro Terminal: a dark terminal page and gray type. Demo keys only.",
  },
  {
    id: "colorblind",
    name: "Colorblind",
    src: "/media/theme-colorblind.webp",
    swatch: "#f7f4ee",
    mark: "#0072b2",
    line: "Okabe–Ito colors, with patterns and shapes, so a status never depends on color alone.",
    alt: "InfinityKeys vault in the Colorblind theme: Okabe-Ito colors and status shapes. Demo keys only.",
  },
  {
    id: "cotton-candy",
    name: "Cotton Candy",
    src: "/media/theme-cotton-candy.webp",
    swatch: "#ffe2f1",
    mark: "#2844cc",
    line: "Pink and lilac, with royal-blue buttons and yellow highlights.",
    alt: "InfinityKeys vault in Cotton Candy: a pink-to-lilac sidebar fading to yellow, royal-blue buttons and a yellow selected item. Demo keys only.",
  },
  {
    id: "lagoon",
    name: "Lagoon",
    src: "/media/theme-lagoon.webp",
    swatch: "#081c23",
    mark: "#5eead4",
    line: "Deep teal with turquoise highlights.",
    alt: "InfinityKeys vault in Lagoon: a deep teal page with turquoise accents and blue usage bars. Demo keys only.",
  },
  {
    id: "matcha",
    name: "Matcha",
    src: "/media/theme-matcha.webp",
    swatch: "#cbd7c1",
    mark: "#183b29",
    line: "Ivory cards on sage, with a forest-green sidebar.",
    alt: "InfinityKeys vault in Matcha: ivory cards on a sage page and a forest-green sidebar. Demo keys only.",
  },
  {
    id: "blue-hour",
    name: "Blue Hour",
    src: "/media/theme-blue-hour.webp",
    swatch: "#10162c",
    mark: "#f7ce60",
    line: "White pages, midnight-navy navigation, and warm-yellow buttons.",
    alt: "InfinityKeys vault in Blue Hour: white pages, a midnight-navy sidebar and chart panel, and yellow buttons. Demo keys only.",
  },
  {
    id: "daybreak",
    name: "Daybreak",
    src: "/media/theme-daybreak.webp",
    swatch: "#fff6eb",
    mark: "#982d35",
    line: "Cream, with brick-red controls and mint charts.",
    alt: "InfinityKeys vault in Daybreak: cream pages, brick-red buttons and mint chart fills. Demo keys only.",
  },
  {
    id: "graphite",
    name: "Graphite",
    src: "/media/theme-graphite.webp",
    swatch: "#17181b",
    mark: "#a78bfa",
    line: "Charcoal with a carbon-fiber weave and violet controls.",
    alt: "InfinityKeys vault in Graphite: a carbon-fiber sidebar and header, charcoal tables and violet accents. Demo keys only.",
  },
] as const;

export function ThemeGallery() {
  const [index, setIndex] = useState(2);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const theme = THEMES[index];

  function move(next: number) {
    const clamped = Math.max(0, Math.min(THEMES.length - 1, next));
    setIndex(clamped);
    tabs.current[clamped]?.focus();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      move(index + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      move(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      move(0);
    } else if (event.key === "End") {
      event.preventDefault();
      move(THEMES.length - 1);
    }
  }

  return (
    <div className="gallery">
      <div className="gallery-tabs" role="tablist" aria-label="Themes" onKeyDown={onKeyDown}>
        {THEMES.map((item, itemIndex) => {
          const selected = itemIndex === index;
          return (
            <button
              key={item.id}
              ref={(node) => {
                tabs.current[itemIndex] = node;
              }}
              type="button"
              role="tab"
              id={`theme-tab-${item.id}`}
              aria-selected={selected}
              aria-controls="theme-panel"
              tabIndex={selected ? 0 : -1}
              className="theme-tab"
              onClick={() => setIndex(itemIndex)}
            >
              <span className="swatch" style={{ background: item.swatch }} aria-hidden="true">
                <i style={{ background: item.mark }} />
              </span>
              {item.name}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id="theme-panel"
        aria-labelledby={`theme-tab-${theme.id}`}
        tabIndex={0}
        className="gallery-panel"
      >
        <figure className="window">
          <div className="window-chrome" aria-hidden="true">
            <span className="dots">
              <i />
              <i />
              <i />
            </span>
            <span>{theme.name}</span>
          </div>
          <Image
            key={theme.id}
            src={theme.src}
            alt={theme.alt}
            width={1440}
            height={900}
            sizes="(max-width: 720px) 100vw, 960px"
          />
        </figure>
        <p className="gallery-line">{theme.line}</p>
      </div>
    </div>
  );
}
