import type { ReactNode } from "react";
import "./product-page-hero.css";

const styles = {
  art: "pph-art",
  codeLabel: "pph-code-label",
  copy: "pph-copy",
  description: "pph-description",
  details: "pph-details",
  diagramLabel: "pph-diagram-label",
  diagramNote: "pph-diagram-note",
  eyebrow: "pph-eyebrow",
  hardwareLabel: "pph-hardware-label",
  hero: "pph-hero",
  layout: "pph-layout",
  navTitle: "pph-nav-title",
  navigator: "pph-navigator",
  signal: "pph-signal",
  title: "pph-title",
  visual: "pph-visual",
} as const;

type Variant = "features" | "tailscale" | "security";
type SectionLink = { href: string; label: string };

type ProductPageHeroProps = {
  variant: Variant;
  eyebrow: string;
  title: string;
  description: ReactNode;
  sections: readonly SectionLink[];
  navigatorId: string;
  children?: ReactNode;
};

const descriptions: Record<Variant, string> = {
  features: "An encrypted vault connects to the local gateway, which routes requests from agents using ik- keys. Provider keys remain in the vault.",
  tailscale: "A computer running InfinityKeys connects over Tailscale to a phone dashboard and a remote VM. Provider keys stay on the computer; the VM uses a separate network or unique key.",
  security: "Five separate protection layers: agent ik- keys, approval for raw secrets, app lock, encrypted vault, and the macOS Keychain or a local key file. Each layer has documented limits.",
};

function Lock({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M-9 0v-8a9 9 0 0 1 18 0v8" />
      <rect x="-14" y="0" width="28" height="23" rx="5" fill="#11132c" />
      <path d="M0 8v7" />
    </g>
  );
}

function Tube({ d }: { d: string }) {
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} stroke="#090b20" strokeWidth="15" transform="translate(0 6)" />
      <path d={d} stroke="#414874" strokeWidth="12" />
      <path d={d} stroke="#80caff" strokeWidth="5" />
      <path className={styles.signal} d={d} stroke="#e5f5ff" strokeWidth="3" strokeDasharray="4 38" />
    </g>
  );
}

function Vault({ x, y, prefix }: { x: number; y: number; prefix: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d="M0 26 35 7 143 39 108 59Z" fill="#aa9aff" stroke="#c7bcff" />
      <path d="m108 59 35-20v122l-35 20Z" fill="#484276" stroke="#7164a7" />
      <path d="M0 26 108 59v122L0 148Z" fill={`url(#${prefix}-metal)`} stroke="#9895c8" />
      <path d="m12 47 81 25v90l-81-25Z" fill="#1b203f" stroke="#7f86b8" />
      <path d="m20 59 65 20v67l-65-20Z" fill="#262b4c" />
      <g transform="translate(54 96) skewY(17)">
        <circle r="24" fill="#80caff" stroke="#d9f1ff" strokeWidth="2" />
        <circle r="15" fill="#292d51" stroke="#aa9aff" strokeWidth="3" />
        <path d="M-21 0h42M0-21v42" stroke="#80caff" strokeWidth="3" />
        <circle r="5" fill="#e5f5ff" />
      </g>
      <path d="m5 64 9 3m-9 49 9 3" stroke="#d5d7f0" strokeWidth="5" />
      <circle cx="95" cy="166" r="3" fill="#91e6b8" />
    </g>
  );
}

function FeaturesVisual({ prefix }: { prefix: string }) {
  return (
    <>
      <path d="m44 316 231-133 286 118-222 127Z" fill="#191d3b" stroke="#33395f" />
      <path d="m44 316 295 112 222-127v12L339 440 44 328Z" fill="#0a0d22" />
      <Tube d="M164 266v22q0 16 18 22l81 29q17 6 31-3l63-37" />
      <Tube d="m365 259 75-43q16-9 16-28v-27" />
      <Tube d="m382 285 97 36q18 6 18-13v-32" />
      <Vault x={76} y={105} prefix={prefix} />
      <text x="86" y="92" className={styles.diagramLabel}>Encrypted vault</text>
      <g transform="translate(256 224)">
        <path d="m0 35 77-44 106 39-77 46Z" fill="#b6a9ff" stroke="#e2d9ff" />
        <path d="m0 35 106 41v51L0 87Z" fill="#60558c" stroke="#9583c7" />
        <path d="m106 76 77-46v52l-77 45Z" fill="#373255" stroke="#706599" />
        <path d="m27 35 49-28 69 26-49 29Z" fill="#292744" stroke="#8475bf" />
        <path d="m55 33 15-8 23 8-15 9Zm24 9 15-9 23 9-15 9Z" fill="#80caff" />
        <text x="15" y="67" transform="rotate(21 15 67)" className={styles.hardwareLabel}>Gateway</text>
        <circle cx="144" cy="79" r="4" fill="#91e6b8" />
        <circle cx="159" cy="70" r="4" fill="#91e6b8" />
      </g>
      <g transform="translate(401 90)">
        <path d="m0 14 23-13 80 26-23 14Z" fill="#8dbddc" />
        <path d="m80 41 23-14v65l-23 14Z" fill="#3e5b7c" />
        <path d="M0 14 80 41v65L0 79Z" fill="#27334e" stroke="#80caff" />
        <text x="16" y="49" transform="skewY(18)" className={styles.codeLabel}>ik-</text>
        <path d="m15 69 27 9" stroke="#91e6b8" strokeWidth="3" />
      </g>
      <g transform="translate(449 221)">
        <path d="m0 0 17-10 66 23-17 10Z" fill="#ada0e1" />
        <path d="m66 23 17-10v48L66 71Z" fill="#524775" />
        <path d="m0 0 66 23v48L0 48Z" fill="#393456" stroke="#aa9aff" />
        <path d="m14 22 10 9-10 3m20 9 17 6" fill="none" stroke="#e4ddff" strokeWidth="3" />
      </g>
      <text x="407" y="69" className={styles.diagramLabel}>Your agents</text>
      <text x="325" y="396" className={styles.diagramNote}>One local gateway</text>
    </>
  );
}

function TailscaleVisual({ prefix }: { prefix: string }) {
  return (
    <>
      <path d="m38 319 223-126 299 117-221 127Z" fill="#191d3b" stroke="#33395f" />
      <Tube d="M227 289v29q0 13 19 19l93 31q21 7 37-4l60-39" />
      <Tube d="M260 249 364 188q15-9 34-3l43 14" />
      <g transform="translate(57 96)">
        <path d="m0 10 18-10 197 65-18 12Z" fill="#a7c7e3" />
        <path d="m197 77 18-12v143l-18 12Z" fill="#3b5275" />
        <path d="M0 10 197 77v143L0 153Z" fill={`url(#${prefix}-metal)`} stroke="#9cb6d9" />
        <path d="m11 27 174 59v110L11 137Z" fill="#12172f" stroke="#58688f" />
        <path d="m83 181 35 12v32l-35-12Z" fill="#526186" />
        <path d="m51 221 32-19 66 23-32 19Z" fill="#8490b3" stroke="#b5c4e0" />
        <g transform="translate(99 96) skewY(18)" color="#80caff">
          <Lock x={0} y={0} scale={1.15} />
          <text x="0" y="47" textAnchor="middle" className={styles.hardwareLabel}>Provider keys</text>
        </g>
        <circle cx="184" cy="200" r="3" fill="#91e6b8" />
      </g>
      <text x="65" y="74" className={styles.diagramLabel}>Your computer</text>
      <g transform="translate(414 95)">
        <path d="m0 18 30-17 91 31-30 18Z" fill="#b9acff" stroke="#d5ccff" />
        <path d="m91 50 30-18v82l-30 17Z" fill="#4d4475" />
        <path d="M0 18 91 50v81L0 98Z" fill="#36324f" stroke="#aa9aff" />
        <path d="m12 47 65 23m-65 4 65 23" stroke="#77709d" strokeWidth="6" />
        <circle cx="72" cy="111" r="4" fill="#91e6b8" />
      </g>
      <text x="419" y="76" className={styles.diagramLabel}>Remote VM</text>
      <g transform="translate(393 235)">
        <path d="m0 10 14-8 77 26v129l-14 9Z" fill="#606083" stroke="#aba4da" />
        <path d="M0 10q0-7 8-4l62 21q7 2 7 10v121q0 9-8 6L8 143q-8-3-8-11Z" fill="#252b46" stroke="#a6bee3" />
        <path d="m7 21 63 21v101L7 122Z" fill="#10162e" />
        <path d="m25 23 27 9" stroke="#a6bee3" strokeWidth="3" strokeLinecap="round" />
        <circle cx="22" cy="61" r="5" fill="#91e6b8" />
        <path d="m35 66 23 8M16 86l42 14m-42 4 28 9" stroke="#80caff" strokeWidth="4" />
        <path d="m26 139 23 8" stroke="#a6bee3" strokeWidth="3" strokeLinecap="round" />
      </g>
      <text x="292" y="223" className={styles.diagramNote}>Tailscale</text>
      <text x="83" y="390" className={styles.diagramNote}>Keys stay here</text>
      <path d="m170 370 11-20" stroke="#80caff" strokeWidth="1.5" />
      <text x="440" y="425" className={styles.diagramLabel}>Phone</text>
    </>
  );
}

const securityLayers = [
  { y: 310, name: "Keychain / key file", color: "#637fa2" },
  { y: 251, name: "Encrypted vault", color: "#80caff" },
  { y: 192, name: "App lock", color: "#aa9aff" },
  { y: 133, name: "Secret approval", color: "#b9adf0" },
  { y: 74, name: "Agent ik- keys", color: "#91e6b8" },
];

function SecurityVisual() {
  return (
    <>
      <path d="m92 352 178-95 212 76-176 104Z" fill="#191d3b" stroke="#33395f" />
      <path d="M147 146v197m217-149v197" stroke="#55577c" strokeWidth="2" strokeDasharray="4 7" />
      {securityLayers.map(({ y, name, color }, index) => (
        <g key={name} transform={`translate(124 ${y})`}>
          <path d="m0 56 126-70 152 51-126 73Z" fill={color} fillOpacity=".85" stroke={color} />
          <path d="m0 56 152 54v19L0 75Z" fill={color} fillOpacity=".38" stroke={color} strokeOpacity=".65" />
          <path d="m152 110 126-73v19l-126 73Z" fill={color} fillOpacity=".22" stroke={color} strokeOpacity=".6" />
          <path d="m24 55 103-56 126 43-102 58Z" fill="#171b37" fillOpacity=".8" stroke="#f4f1ea" strokeOpacity=".24" />
          <path d="m283 38 29-16h25" fill="none" stroke={color} strokeOpacity=".8" />
          <circle cx="283" cy="38" r="3" fill={color} />
          <text x="348" y="27" className={styles.diagramLabel}>{name}</text>
          <circle cx="18" cy="71" r="3" fill={color} />
          {index === 4 && (
            <g transform="translate(138 37) skewY(-9)" color="#91e6b8">
              <Lock x={0} y={-4} scale={1.5} />
            </g>
          )}
        </g>
      ))}
      <text x="117" y="39" className={styles.diagramNote}>Defense in depth</text>
    </>
  );
}

function ProductVisual({ variant }: { variant: Variant }) {
  const prefix = `product-${variant}`;
  return (
    <svg className={styles.visual} viewBox={variant === "security" ? "60 0 600 455" : "0 0 600 455"} role="img" aria-labelledby={`${prefix}-title ${prefix}-desc`}>
      <title id={`${prefix}-title`}>{variant === "features" ? "The InfinityKeys assembly" : variant === "tailscale" ? "Your computer, connected over Tailscale" : "Layers around your vault"}</title>
      <desc id={`${prefix}-desc`}>{descriptions[variant]}</desc>
      <defs>
        <linearGradient id={`${prefix}-metal`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#69749e" />
          <stop offset=".48" stopColor="#3b4167" />
          <stop offset="1" stopColor="#242844" />
        </linearGradient>
      </defs>
      {variant === "features" && <FeaturesVisual prefix={prefix} />}
      {variant === "tailscale" && <TailscaleVisual prefix={prefix} />}
      {variant === "security" && <SecurityVisual />}
    </svg>
  );
}

export function ProductPageHero({ variant, eyebrow, title, description, sections, navigatorId, children }: ProductPageHeroProps) {
  return (
    <section className={styles.hero} aria-labelledby={`${variant}-hero-title`}>
      <div className={`wrap ${styles.layout}`}>
        <div className={styles.copy}>
          <p className={styles.eyebrow}>{eyebrow}</p>
          <h1 id={`${variant}-hero-title`} className={styles.title}>{title}</h1>
          <p className={styles.description}>{description}</p>
          {children && <div className={styles.details}>{children}</div>}
        </div>
        <div className={styles.art}><ProductVisual variant={variant} /></div>
      </div>
      <nav className={`wrap ${styles.navigator}`} aria-labelledby={navigatorId}>
        <h2 id={navigatorId} className={styles.navTitle}>Explore</h2>
        <ul>
          {sections.map((section) => (
            <li key={section.href}><a href={section.href}>{section.label}</a></li>
          ))}
        </ul>
      </nav>
    </section>
  );
}
