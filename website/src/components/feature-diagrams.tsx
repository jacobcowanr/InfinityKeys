import type { ReactNode } from "react";
import { Box, Engrave, Flow, Hop, IsoFigure, OnFace, Pill, Ring, ScreenFlow, Tag, p, type Tone } from "@/components/iso";

// 3D diagrams for /features. Every rule drawn here comes from the desktop app's source
// (jacobcowanr/InfinityKeys: src/core/gateway.js, src/agent/monitor.js, src/core/approval-text.js,
// src/core/net.js, src/core/remoteui.js). Keep them in step with the app.

function Floor({ x, y, w, d }: { x: number; y: number; w: number; d: number }) {
  const c = [p(x, y), p(x + w, y), p(x + w, y + d), p(x, y + d)];
  return <polygon className="iso-floor" points={c.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(" ")} />;
}

/** The slab everything on your computer stands on, with "Your computer" lying on it at (lx, ly). */
function MacPlinth({ x, y, w, d, lx, ly }: { x: number; y: number; w: number; d: number; lx: number; ly: number }) {
  return (
    <>
      <Box x={x} y={y} w={w} d={d} h={12} tone="plinth" shadow={false} />
      <Engrave x={lx} y={ly} z={12} size={26}>
        Your computer
      </Engrave>
    </>
  );
}

function Cross({ at, size = 18 }: { at: [number, number, number]; size?: number }) {
  const [x, y] = p(at[0], at[1], at[2]);
  return (
    <g className="iso-cross">
      <line x1={x - size} y1={y - size} x2={x + size} y2={y + size} />
      <line x1={x + size} y1={y - size} x2={x - size} y2={y + size} />
    </g>
  );
}


/* ------------------------------------------------------------------ phone layouts */

// On phones each diagram becomes one column: blocks stacked straight down the screen (equal
// x and y in world space), a label to the right of each, arrows between them.

const STEP = 190;
const LH = 27;

type ColItem = {
  tone: Tone;
  top?: ReactNode;
  topSize?: number;
  title: ReactNode;
  lines?: ReactNode[];
  tagTone?: Tone;
  w?: number;
  h?: number;
  ghost?: boolean;
  arrow?: Tone;
  render?: (c: number) => ReactNode;
};

function Column({ items }: { items: ColItem[] }) {
  const out: ReactNode[] = [];
  items.forEach((it, i) => {
    const c = i * STEP;
    const w = it.w ?? 96;
    const h = it.h ?? 50;
    out.push(
      <g key={`b${i}`}>
        {it.render ? (
          it.render(c)
        ) : (
          <Box x={c} y={c} w={w} d={w} h={h} tone={it.tone} top={it.top} topSize={it.topSize ?? 24} ghost={it.ghost} />
        )}
        <Tag at={[c + w, c, h]} dx={24} dy={4} title={it.title} lines={it.lines} tone={it.tagTone} lh={LH} />
      </g>,
    );
    const next = items[i + 1];
    if (next && it.arrow) {
      const y1 = c + w + 12;
      const y2 = (i + 1) * STEP - (next.h ?? 50) - 12;
      out.push(<ScreenFlow key={`a${i}`} points={[[0, y1], [0, y2]]} tone={it.arrow} />);
    }
  });
  return <>{out}</>;
}

function Back({ fromY, toY, tone, x = -128 }: { fromY: number; toY: number; tone: Tone; x?: number }) {
  return (
    <ScreenFlow
      points={[
        [-70, fromY],
        [x, fromY],
        [x, toY],
        [-74, toY],
      ]}
      tone={tone}
    />
  );
}

function FailoverPhone() {
  const items: ColItem[] = [
    { tone: "teal", top: "ik-", title: "Your agent", lines: ["one ik- key"], arrow: "indigo" },
    { tone: "indigo", top: ":8790", topSize: 21, h: 64, title: "Gateway on", lines: ["your computer"], arrow: "indigo" },
    { tone: "rose", top: "401", title: "Revoked key", lines: ["401 → Invalid"], tagTone: "rose", arrow: "rose" },
    { tone: "amber", top: "402", title: "Out of credits", lines: ["402 → parked 10 min"], tagTone: "amber", arrow: "amber" },
    { tone: "orange", top: "429", title: "Rate-limited", lines: ["429 → cools 60 s"], tagTone: "orange", arrow: "orange" },
    { tone: "green", top: "200", title: "Working key", lines: ["200 → the answer"], tagTone: "green" },
  ];
  const last = 5 * STEP + 48;
  return (
    <>
      <Column items={items} />
      <Back fromY={last} toY={48} tone="green" />
      <Tag at={[5 * STEP + 48, 5 * STEP + 48, 0]} dy={110} anchor="middle" title="Same request, answered." lines={["The agent never saw an error."]} tone="green" lh={LH} />
    </>
  );
}

function VaultPhone() {
  const B = 130;
  const tiles = [
    { x: 4, y: 4, t: "sk-" },
    { x: 68, y: 4, t: "gsk_" },
    { x: 4, y: 68, t: "AIza" },
    { x: 68, y: 68, t: "ant" },
  ];
  const ghost = 470;
  return (
    <>
      <Box x={0} y={0} w={B} d={B} h={30} tone="amber" />
      <OnFace x={0} y={B} z={30}>
        <text className="iso-face-label is-dark" x={B / 2} y={16} textAnchor="middle" dominantBaseline="central" fontSize={15}>
          data key
        </text>
      </OnFace>
      <Box x={0} y={0} z={100} w={B} d={B} h={50} tone="violet" />
      <OnFace x={0} y={B} z={150}>
        <text className="iso-face-label" x={B / 2} y={26} textAnchor="middle" dominantBaseline="central" fontSize={19}>
          vault.enc
        </text>
      </OnFace>
      {tiles.map((t) => (
        <Box key={t.t} x={t.x} y={t.y} z={205} w={58} d={58} h={8} tone="slate" top={t.t} topSize={14} />
      ))}
      <Tag at={[B, 0, 213]} dx={24} dy={10} title="Your keys" lines={["decrypted only while", "the app is unlocked"]} lh={LH} />
      <Tag at={[B, 0, 150]} dx={24} dy={70} title="vault.enc" lines={["AES-256-GCM"]} lh={LH} />
      <Tag at={[B, 0, 30]} dx={24} dy={60} title="Data key" lines={["in Keychain or a", "local key file"]} lh={LH} />
      <Box x={ghost} y={ghost} w={100} d={100} h={40} tone="violet" ghost />
      <Cross at={[ghost + 50, ghost + 50, 40]} />
      <Tag at={[ghost + 100, ghost, 40]} dx={24} dy={4} title="A copied vault.enc" lines={["won’t open on", "its own"]} tone="rose" lh={LH} />
    </>
  );
}

function MonitorPhone() {
  const items: ColItem[] = [
    { tone: "violet", top: "vault", title: "Vault", lines: ["key values stay here"], arrow: "violet" },
    {
      tone: "white",
      h: 52,
      title: "Snapshot",
      lines: ["health, chain, spend,", "reminders. No secrets."],
      arrow: "teal",
      render: (c) => (
        <>
          {[0, 1, 2, 3].map((k) => (
            <Box key={k} x={c} y={c} z={k * 15} w={96} d={96} h={7} tone="white" shadow={k === 0} top={k === 3 ? "snapshot" : undefined} topSize={15} />
          ))}
        </>
      ),
    },
    { tone: "teal", top: "CLI", title: "Signed-in CLI", lines: ["or the gateway with", "your universal key"], tagTone: "teal", arrow: "teal" },
    { tone: "slate", top: "model", title: "The model", lines: ["writes the report"], arrow: "green" },
    { tone: "slate", top: "report", topSize: 20, h: 40, title: "Agent Monitor", lines: ["shows the report"], tagTone: "green" },
  ];
  return <Column items={items} />;
}

function McpPhone() {
  const items: ColItem[] = [
    { tone: "teal", top: "agent", topSize: 20, title: "Any MCP client", lines: ["asks for get_secret"], arrow: "teal" },
    { tone: "green", top: "MCP", title: "MCP server", lines: ["runs with the", "window closed"], arrow: "indigo" },
    {
      tone: "white",
      h: 104,
      title: "You decide",
      lines: ["Deny, or no answer", "in 60 s, refuses it"],
      arrow: "green",
      render: (c) => (
        <>
          <Box x={c - 17} y={c + 42} w={130} d={12} h={104} tone="white" />
          <OnFace x={c - 17} y={c + 54} z={104}>
            <text className="iso-face-title" x={65} y={26} textAnchor="middle">
              Allow?
            </text>
            <rect className="iso-face-btn is-deny" x={10} y={54} width={52} height={26} rx={7} />
            <text className="iso-face-btn-text" x={36} y={68} textAnchor="middle" dominantBaseline="central">
              Deny
            </text>
            <rect className="iso-face-btn is-allow" x={68} y={54} width={52} height={26} rx={7} />
            <text className="iso-face-btn-text is-allow" x={94} y={68} textAnchor="middle" dominantBaseline="central">
              Allow
            </text>
          </OnFace>
        </>
      ),
    },
    { tone: "violet", top: "vault", title: "Vault", lines: ["returns that", "one secret"] },
  ];
  const last = 3 * STEP + 48;
  return (
    <>
      <Column items={items} />
      <Back fromY={last} toY={48} tone="green" />
      <Tag at={[3 * STEP + 48, 3 * STEP + 48, 0]} dy={110} anchor="middle" title="Allow → that one secret," lines={["to that agent, once."]} tone="green" lh={LH} />
    </>
  );
}

function TailscalePhone() {
  const items: ColItem[] = [
    { tone: "indigo", top: ":8790", topSize: 21, h: 64, title: "Gateway on", lines: ["your computer, on its", "Tailscale address"] },
    { tone: "slate", top: "VM", title: "VM or other", lines: ["machine: network", "access key"] },
    { tone: "green", top: "Pi", h: 34, title: "Raspberry Pi", lines: ["a unique key,", "with a budget"], tagTone: "green" },
    {
      tone: "slate",
      h: 80,
      title: "Your phone",
      lines: [":8790/ui, QR-paired,", "secrets masked"],
      tagTone: "teal",
      render: (c) => (
        <>
          <Box x={c + 29} y={c + 41} w={38} d={14} h={80} tone="slate" />
          <OnFace x={c + 29} y={c + 55} z={80}>
            <rect className="iso-phone-screen" x={4} y={4} width={30} height={68} rx={4} />
          </OnFace>
        </>
      ),
    },
    { tone: "rose", top: "browser", topSize: 16, h: 40, ghost: true, title: "Browser pages", lines: ["refused"], tagTone: "rose" },
    { tone: "rose", top: "ik-", h: 40, ghost: true, title: "Universal key,", lines: ["remotely: refused"], tagTone: "rose" },
  ];
  const yOf = (i: number) => i * STEP + 48;
  return (
    <>
      <Column items={items} />
      <ScreenFlow
        points={[
          [-70, yOf(3)],
          [-128, yOf(3)],
          [-128, yOf(0)],
          [-74, yOf(0)],
        ]}
        tone="indigo"
      />
      {[1, 2].map((i) => (
        <path key={i} className="iso-flow t-indigo" d={`M-70 ${yOf(i)}L-128 ${yOf(i)}`} />
      ))}
      <Pill at={[0, 0, 0]} dy={-118} text="tailnet · 100.64.0.0/10" tone="teal" scale={1.35} />
      {[4, 5].map((i) => (
        <Cross key={i} at={[i * STEP + 48, i * STEP + 48, 40]} size={14} />
      ))}
    </>
  );
}

function ProvidersPhone() {
  const items: ColItem[] = [
    {
      tone: "white",
      h: 58,
      title: "Free-provider list",
      lines: ["signup link + Insert;", "resellers marked"],
      arrow: "indigo",
      render: (c) => (
        <>
          {[0, 1, 2, 3].map((k) => (
            <Box key={k} x={c} y={c} z={k * 16} w={96} d={96} h={9} tone={k === 2 ? "amber" : "white"} shadow={k === 0} top={k === 3 ? "free list" : undefined} topSize={16} />
          ))}
        </>
      ),
    },
    {
      tone: "white",
      h: 112,
      title: "Insert fills",
      lines: ["the form: provider", "and settings only"],
      arrow: "green",
      render: (c) => (
        <>
          <Box x={c - 17} y={c + 42} w={130} d={12} h={112} tone="white" />
          <OnFace x={c - 17} y={c + 54} z={112}>
            <text className="iso-face-title" x={65} y={24} textAnchor="middle">
              Add key
            </text>
            <rect className="iso-face-field is-filled" x={10} y={36} width={110} height={16} rx={4} />
            <rect className="iso-face-field is-filled" x={10} y={58} width={110} height={16} rx={4} />
            <rect className="iso-face-field" x={10} y={80} width={110} height={16} rx={4} />
          </OnFace>
        </>
      ),
    },
    { tone: "violet", top: "vault", title: "Save is yours", lines: ["paste the key,", "press Save"], tagTone: "green" },
  ];
  return <Column items={items} />;
}

/* ------------------------------------------------------------------ failover */

export function FailoverDiagram() {
  const keys = [
    { x: 380, tone: "rose" as const, code: "401", title: "Revoked key", line: "401 → marked Invalid" },
    { x: 550, tone: "amber" as const, code: "402", title: "Out of credits", line: "402 → parked 10 min" },
    { x: 720, tone: "orange" as const, code: "429", title: "Rate-limited", line: "429 → cools 60 s" },
    { x: 890, tone: "green" as const, code: "200", title: "Working key", line: "200 → the answer" },
  ];
  return (
    <IsoFigure
      id="diagram-failover"
      mobile={<FailoverPhone />}
      mobileViewBox="-182 -70 502 1237"
      title="One request, walked down the chain"
      summary="Three keys fail in a row here. The agent still gets one normal answer."
      viewBox="-280 -65 1309 809"
      label="3D diagram: an agent sends one request with its ik- key to the local gateway. The gateway tries the first key in the chain, which returns 401 and is marked Invalid; the second returns 402 and is parked for 10 minutes; the third returns 429 and cools for 60 seconds; the fourth returns 200, and that answer goes back to the agent."
      steps={[
        <>
          The agent sends one request to <code>127.0.0.1:8790</code> with its <code>ik-</code> key.
        </>,
        <>The gateway swaps in the first key in your chain. A 401 or 403 marks that key Invalid.</>,
        <>Out of credits (402, or a quota message) parks the key for 10 minutes.</>,
        <>A 429 cools the key for 60 seconds, or as long as the provider’s Retry-After asks, up to an hour.</>,
        <>The next working key answers. The agent gets a normal 200 and never sees the failures.</>,
      ]}
      note={
        <>
          A request a provider can’t take (400, 404, 405, 422) also moves to the next key, with no cooldown.
          A server error or no answer cools the key for 15 seconds.
        </>
      }
    >
      <Floor x={110} y={-70} w={980} d={420} />
      <MacPlinth x={150} y={-30} w={900} d={340} lx={640} ly={225} />

      {keys.map((k) => (
        <Box key={k.x} x={k.x} y={20} z={12} w={90} d={90} h={46} tone={k.tone} top={k.code} topSize={22} />
      ))}
      <Box x={190} y={175} z={12} w={120} d={110} h={74} tone="indigo" top=":8790" topSize={20} />
      <Box x={0} y={200} w={90} d={90} h={56} tone="teal" top="ik-" topSize={22} />

      <Flow path={[[90, 245, 30], [190, 245, 42]]} tone="indigo" />
      <Hop from={[250, 220, 86]} to={[425, 32, 60]} lift={40} tone="indigo" />
      <Hop from={[425, 32, 60]} to={[595, 32, 60]} lift={34} tone="rose" />
      <Hop from={[595, 32, 60]} to={[765, 32, 60]} lift={34} tone="amber" />
      <Hop from={[765, 32, 60]} to={[935, 32, 60]} lift={34} tone="orange" />
      <Flow
        path={[
          [935, 112, 13],
          [935, 296, 13],
          [150, 296, 13],
          [45, 296, 0],
          [45, 291, 0],
        ]}
        tone="green"
      />

      {keys.map((k) => (
        <Tag key={k.x} at={[k.x + 45, 65, 58]} dx={40} dy={-124} title={k.title} lines={[k.line]} lead tone={k.tone} />
      ))}
      <Tag at={[250, 230, 86]} dx={30} dy={-170} title="Gateway on your computer" lines={["127.0.0.1:8790,", "holds the request open"]} lead />
      <Tag at={[45, 245, 56]} dx={-20} dy={-110} anchor="middle" title="Your agent" lines={["one ik- key, never", "a provider key"]} />
      <Pill at={[560, 296, 13]} dy={28} text="same request, answered" tone="green" />
    </IsoFigure>
  );
}

/* ------------------------------------------------------------------ vault */

export function VaultDiagram() {
  const tiles = [
    { x: 168, y: 68, t: "sk-" },
    { x: 262, y: 68, t: "gsk_" },
    { x: 168, y: 162, t: "AIza" },
    { x: 262, y: 162, t: "sk-ant" },
  ];
  const corners: [number, number][] = [
    [160, 250],
    [350, 250],
    [350, 60],
  ];
  const guide = (gx: number, gy: number, z1: number, z2: number) => {
    const [x1, y1] = p(gx, gy, z1);
    const [, y2] = p(gx, gy, z2);
    return <line key={`${gx}-${gy}-${z1}`} className="iso-guide" x1={x1} y1={y1} x2={x1} y2={y2} />;
  };
  return (
    <IsoFigure
      id="diagram-vault"
      mobile={<VaultPhone />}
      mobileViewBox="-138 -229 506 833"
      title="Taken apart: what sits on disk, and what opens it"
      summary="The keys, the encrypted file and the key that opens it are three different things in three places."
      viewBox="-426 -166 1078 631"
      label="3D exploded diagram: provider keys float above an encrypted file called vault.enc, which sits above the data key in your local keystore (a macOS Keychain item, or a 0600 key file on Windows and Linux). A copy of vault.enc on its own is crossed out because it does not open without that data key."
      steps={[
        <>
          Your provider keys live in one file, <code>~/.infinitykeys/vault.enc</code>, encrypted with AES-256-GCM.
        </>,
        <>The data key that opens it lives in your local keystore (macOS Keychain or 0600 key file), kept apart from the file.</>,
        <>A copy of vault.enc on its own does not open.</>,
        <>A passcode (or Touch ID on a Mac) locks the window. Keys are decrypted in memory only while it’s unlocked.</>,
      ]}
      note={
        <>
          The Keychain item or key file isn’t bound to InfinityKeys, so anything running as you could read it. Turn on the
          passphrase to close that gap.
        </>
      }
    >
      <Floor x={90} y={-10} w={330} d={330} />
      <Box x={160} y={60} w={190} d={190} h={34} tone="amber" />
      <OnFace x={160} y={250} z={34}>
        <text className="iso-face-label is-dark" x={95} y={18} textAnchor="middle" dominantBaseline="central" fontSize={15}>
          data key
        </text>
      </OnFace>
      {corners.map(([gx, gy]) => guide(gx, gy, 34, 120))}
      <Box x={160} y={60} z={120} w={190} d={190} h={64} tone="violet" />
      <OnFace x={160} y={250} z={184}>
        <text className="iso-face-label" x={95} y={33} textAnchor="middle" dominantBaseline="central" fontSize={22}>
          vault.enc
        </text>
      </OnFace>
      {corners.map(([gx, gy]) => guide(gx, gy, 184, 250))}
      {tiles.map((t) => (
        <Box key={t.t} x={t.x} y={t.y} z={250} w={80} d={80} h={10} tone="slate" top={t.t} topSize={17} />
      ))}

      <Box x={560} y={-40} w={120} d={120} h={44} tone="violet" ghost />
      <Cross at={[620, 20, 44]} />

      <Tag at={[168, 242, 260]} dx={-110} dy={-36} anchor="end" title="Your provider keys" lines={["decrypted in memory,", "only while unlocked"]} lead />
      <Tag at={[160, 250, 152]} dx={-100} dy={-8} anchor="end" title="vault.enc" lines={["AES-256-GCM, in", "~/.infinitykeys/"]} lead />
      <Tag at={[160, 250, 17]} dx={-100} dy={4} anchor="end" title="Keychain or key file" lines={["holds the data key"]} lead />
      <Tag at={[620, 80, 0]} dy={44} anchor="middle" title="A copied vault.enc" lines={["won’t open without", "the data key"]} tone="rose" />
      <Pill at={[342, 68, 260]} dx={96} dy={-12} text="Passcode or Touch ID" tone="indigo" />
    </IsoFigure>
  );
}

/* ------------------------------------------------------------------ agent monitor */

export function MonitorDiagram() {
  const sheets = [0, 1, 2, 3, 4];
  return (
    <IsoFigure
      id="diagram-monitor"
      mobile={<MonitorPhone />}
      mobileViewBox="-108 -70 440 960"
      title="A status report without opening the vault"
      summary="Agent Monitor hands a model a snapshot of the vault’s state, never the vault."
      viewBox="-405 -98 1364 842"
      label="3D diagram: on your computer, the vault produces a snapshot with no key values in it. The snapshot goes either to a signed-in agent CLI or through the gateway with the universal key, out to a model, and the model's report comes back to Agent Monitor."
      steps={[
        <>
          InfinityKeys builds a snapshot: health, the fallback chain, recent gateway activity, spend, reminders
          and unique-key status. No key values.
        </>,
        <>
          It goes to an agent CLI already signed in on this computer (Claude Code, Codex, Hermes or Grok), or through
          the gateway with your universal key.
        </>,
        <>The model reads the snapshot and writes a status report.</>,
        <>The report shows in Agent Monitor. Nothing was given the vault.</>,
      ]}
      note={<>For a CLI, InfinityKeys only checks that its login file exists. It doesn’t read the token.</>}
    >
      <Floor x={-40} y={-40} w={1080} d={440} />
      <MacPlinth x={0} y={0} w={760} d={340} lx={640} ly={322} />

      <Box x={40} y={90} z={12} w={120} d={120} h={66} tone="violet" top="vault" topSize={22} />
      <Box x={250} y={250} z={12} w={100} d={70} h={40} tone="slate" top="report" topSize={18} />
      {sheets.map((i) => (
        <Box key={i} x={260} y={100} z={12 + i * 13} w={100} d={100} h={7} tone="white" shadow={i === 0} top={i === 4 ? "snapshot" : undefined} topSize={17} />
      ))}
      <Box x={480} y={20} z={12} w={100} d={100} h={52} tone="teal" top="CLI" topSize={22} />
      <Box x={480} y={210} z={12} w={100} d={100} h={52} tone="indigo" top="gateway" topSize={17} />
      <Box x={900} y={110} w={110} d={110} h={70} tone="slate" top="model" topSize={22} />

      <Flow path={[[160, 150, 40], [260, 150, 40]]} tone="violet" />
      <Flow path={[[360, 130, 40], [420, 130, 40], [420, 70, 40], [480, 70, 40]]} tone="teal" />
      <Flow path={[[360, 170, 40], [420, 170, 40], [420, 260, 40], [480, 260, 40]]} tone="indigo" />
      <Flow path={[[580, 70, 36], [740, 70, 36], [740, 150, 36], [900, 150, 36]]} tone="teal" />
      <Flow path={[[580, 260, 36], [740, 260, 36], [740, 180, 36], [900, 180, 36]]} tone="indigo" />
      <Flow path={[[955, 220, 2], [955, 370, 2], [300, 370, 2], [300, 320, 12]]} tone="green" />

      <Tag at={[100, 150, 78]} dx={-40} dy={-100} anchor="end" title="Vault" lines={["key values stay here"]} lead />
      <Tag at={[310, 150, 77]} dx={30} dy={-116} title="Snapshot, no secrets" lines={["health · chain · activity ·", "spend · reminders · unique keys"]} lead />
      <Tag at={[530, 70, 64]} dx={40} dy={-96} title="Signed-in CLI" lines={["Claude Code, Codex,", "Hermes or Grok"]} lead tone="teal" />
      <Tag at={[580, 235, 36]} dx={56} dy={-6} title="or the gateway" lines={["with your universal key"]} tone="indigo" />
      <Tag at={[955, 165, 70]} dx={30} dy={-96} title="The model" lines={["writes the report"]} lead />
      <Pill at={[640, 370, 2]} dy={28} text="report → Agent Monitor" tone="green" />
    </IsoFigure>
  );
}

/* ------------------------------------------------------------------ MCP */

export function McpDiagram() {
  return (
    <IsoFigure
      id="diagram-mcp"
      mobile={<McpPhone />}
      mobileViewBox="-179 -70 507 857"
      title="Every secret read stops at your computer first"
      summary="An agent can ask for a raw key through MCP. You decide, on your computer, each time."
      viewBox="-393 -96 1266 761"
      label="3D diagram: an agent calls get_secret through the InfinityKeys MCP server. An Allow or Deny dialog appears on your computer. Allow returns that one secret from the vault; Deny, or no answer in 60 seconds, refuses it."
      steps={[
        <>
          The agent calls <code>get_secret</code> through the MCP server, which keeps running when the window is
          closed.
        </>,
        <>InfinityKeys shows Allow / Deny on your computer.</>,
        <>Allow returns that one secret to that agent.</>,
        <>Deny, or no answer within 60 seconds, refuses it.</>,
      ]}
      note={<>Writes (a new key, an import, a chain change) ask the same way, unless you set writes to on.</>}
    >
      <Floor x={100} y={-60} w={820} d={420} />
      <MacPlinth x={150} y={0} w={720} d={320} lx={560} ly={270} />

      <Box x={660} y={40} z={12} w={130} d={130} h={70} tone="violet" top="vault" topSize={22} />
      <Box x={430} y={60} z={12} w={150} d={14} h={120} tone="white" />
      <OnFace x={430} y={74} z={132}>
        <text className="iso-face-title" x={75} y={26} textAnchor="middle">
          get_secret?
        </text>
        <rect className="iso-face-btn is-deny" x={14} y={58} width={56} height={26} rx={7} />
        <text className="iso-face-btn-text" x={42} y={72} textAnchor="middle" dominantBaseline="central">
          Deny
        </text>
        <rect className="iso-face-btn is-allow" x={80} y={58} width={56} height={26} rx={7} />
        <text className="iso-face-btn-text is-allow" x={108} y={72} textAnchor="middle" dominantBaseline="central">
          Allow
        </text>
      </OnFace>
      <Box x={210} y={170} z={12} w={120} d={120} h={60} tone="green" top="MCP" topSize={22} />
      <Box x={-10} y={190} w={90} d={90} h={56} tone="teal" top="agent" topSize={18} />

      <Flow path={[[80, 235, 30], [210, 235, 40]]} tone="teal" />
      <Flow path={[[330, 200, 44], [390, 200, 44], [390, 120, 44], [430, 120, 44]]} tone="indigo" />
      <Hop from={[505, 67, 132]} to={[725, 105, 82]} lift={50} tone="green" />
      <Flow path={[[725, 170, 14], [725, 305, 14], [35, 305, 14], [35, 284, 2]]} tone="green" />
      <Flow path={[[505, 60, 70], [505, -40, 70], [35, -40, 70], [35, 186, 58]]} tone="rose" className="is-refused" />

      <Tag at={[35, 235, 56]} dx={-40} dy={-60} anchor="end" title="Any MCP client" lines={["Claude Code, Cursor,", "Hermes…"]} lead />
      <Tag at={[270, 230, 72]} dx={-10} dy={-200} anchor="middle" title="MCP server" lines={["runs with the", "window closed"]} lead />
      <Tag at={[505, 67, 132]} dx={40} dy={-150} title="You decide, on your computer" lines={["no answer in 60 s = Deny"]} lead />
      <Tag at={[725, 105, 82]} dx={50} dy={-90} title="Vault" lines={["returns that one", "secret, once"]} lead />
      <Pill at={[360, 305, 14]} dy={28} text="Allow → that one secret" tone="green" />
      <Pill at={[270, -40, 70]} dy={-24} text="Deny or 60 s → refused" tone="rose" />
    </IsoFigure>
  );
}

/* ------------------------------------------------------------------ Tailscale */

export function TailscaleDiagram() {
  return (
    <IsoFigure
      id="diagram-tailscale"
      mobile={<TailscalePhone />}
      mobileViewBox="-167 -157 486 1237"
      title="One gateway for every machine on your tailnet"
      summary="Other devices borrow your computer’s fallback chain. No provider key leaves it."
      viewBox="-776 -187 1313 688"
      label="3D diagram: your computer's gateway sits in the middle of a tailnet ring. A VM and a Raspberry Pi call it with a network access key or a unique key, and a phone opens the dashboard at port 8790 /ui. A browser page and the universal key used from another machine are refused at the edge."
      steps={[
        <>
          Network &amp; Tailscale access stays off until you turn it on. Then the gateway also answers on your
          computer’s Tailscale address and MagicDNS name.
        </>,
        <>
          A VM, a Raspberry Pi or another machine calls <code>http://&lt;tailscale-ip&gt;:8790/v1</code> with the
          network access key or a unique key.
        </>,
        <>
          Your phone opens <code>:8790/ui</code>, paired by QR code. Raw secrets stay masked.
        </>,
        <>The universal key only works on the host itself, and requests from browser pages are refused.</>,
      ]}
    >
      <Ring cx={220} cy={220} r={330} className="iso-ring is-tailnet-glow" />
      <Ring cx={220} cy={220} r={330} className="iso-ring is-tailnet" />
      <Box x={120} y={120} w={200} d={200} h={12} tone="plinth" shadow={false} />
      <Engrave x={220} y={295} z={12} size={20}>
        Your computer
      </Engrave>

      <Box x={-58} y={-58} w={90} d={90} h={60} tone="slate" top="VM" topSize={22} />
      <Box x={170} y={160} z={12} w={100} d={100} h={70} tone="indigo" top=":8790" topSize={20} />
      <Box x={510} y={180} w={80} d={80} h={30} tone="green" top="Pi" topSize={20} />
      <Box x={361} y={513} w={38} d={14} h={74} tone="slate" />
      <OnFace x={361} y={527} z={74}>
        <rect className="iso-phone-screen" x={4} y={4} width={30} height={62} rx={4} />
      </OnFace>
      <Box x={-200} y={380} w={90} d={70} h={40} tone="rose" top="browser" topSize={15} ghost />
      <Box x={-130} y={560} w={80} d={80} h={40} tone="rose" top="ik-" topSize={18} ghost />

      <Flow path={[[-13, 32, 30], [-13, 210, 30], [170, 210, 44]]} tone="indigo" />
      <Flow path={[[510, 220, 20], [270, 220, 44]]} tone="indigo" />
      <Flow path={[[380, 513, 30], [380, 245, 30], [270, 245, 44]]} tone="teal" />
      <Flow path={[[-110, 415, 20], [-20, 415, 20]]} tone="rose" className="is-refused" arrow={false} />
      <Flow path={[[-50, 600, 20], [20, 600, 20]]} tone="rose" className="is-refused" arrow={false} />
      <Cross at={[-14, 415, 20]} size={11} />
      <Cross at={[26, 600, 20]} size={11} />

      <Tag at={[-13, -13, 60]} dy={-70} anchor="middle" title="VM or another machine" lines={["network access key"]} />
      <Tag at={[220, 210, 82]} dx={80} dy={-150} title="Gateway on your computer" lines={["its Tailscale IP and", "MagicDNS name"]} lead />
      <Tag at={[590, 220, 30]} dx={30} dy={30} title="Raspberry Pi" lines={["a unique key,", "with a budget"]} tone="green" />
      <Tag at={[399, 520, 74]} dx={40} dy={-30} title="Your phone" lines={[":8790/ui, QR-paired,", "secrets masked"]} lead tone="teal" />
      <Tag at={[-155, 450, 0]} dy={40} anchor="middle" title="Browser pages" lines={["refused"]} tone="rose" />
      <Tag at={[-90, 640, 0]} dy={40} anchor="middle" title="Universal key, remotely" lines={["refused: local only"]} tone="rose" />
      <Pill at={[220, 220, 0]} dx={404} text="tailnet · 100.64.0.0/10" tone="teal" />
    </IsoFigure>
  );
}

/* ------------------------------------------------------------------ providers */

export function ProvidersDiagram() {
  const cards = [0, 1, 2, 3];
  return (
    <IsoFigure
      id="diagram-providers"
      mobile={<ProvidersPhone />}
      mobileViewBox="-108 -77 465 587"
      title="From the free list to a saved key"
      summary="The directory fills in the provider. The key, and the save, are yours."
      viewBox="-363 -120 1114 704"
      label="3D diagram: a stack of free-provider cards, one marked unverified. Insert fills the add-key form with the provider's settings. You paste your key and press Save, and only then does it go into the vault."
      steps={[
        <>Browse the free-provider list. Small resellers are marked unverified before a prompt goes through them.</>,
        <>The signup link opens the provider’s own site, where you make a key.</>,
        <>Insert fills the add-key form with that provider’s settings.</>,
        <>Paste the key and press Save. Nothing is stored before you do.</>,
      ]}
    >
      <Floor x={-50} y={-30} w={860} d={340} />
      <MacPlinth x={-20} y={0} w={780} d={290} lx={420} ly={250} />
      {cards.map((i) => (
        <Box
          key={i}
          x={30}
          y={60}
          z={12 + i * 16}
          w={140}
          d={120}
          h={9}
          tone={i === 2 ? "amber" : "white"}
          shadow={i === 0}
          top={i === 3 ? "free list" : undefined}
          topSize={20}
        />
      ))}
      <Box x={330} y={80} z={12} w={170} d={14} h={130} tone="white" />
      <OnFace x={330} y={94} z={142}>
        <text className="iso-face-title" x={85} y={24} textAnchor="middle">
          Add key
        </text>
        <rect className="iso-face-field is-filled" x={14} y={38} width={142} height={18} rx={4} />
        <rect className="iso-face-field is-filled" x={14} y={62} width={142} height={18} rx={4} />
        <rect className="iso-face-field" x={14} y={86} width={142} height={18} rx={4} />
        <rect className="iso-face-btn is-allow" x={96} y={110} width={60} height={14} rx={4} />
      </OnFace>
      <Box x={590} y={60} z={12} w={130} d={130} h={70} tone="violet" top="vault" topSize={22} />

      <Flow path={[[170, 120, 50], [330, 120, 50]]} tone="indigo" />
      <Flow path={[[500, 125, 40], [590, 125, 40]]} tone="green" />

      <Tag at={[100, 120, 85]} dx={-40} dy={-100} anchor="end" title="Free-provider list" lines={["signup link + Insert", "on every entry"]} lead />
      <Tag at={[30, 180, 50]} dx={-50} dy={36} anchor="end" title="Unverified" lines={["small resellers, marked"]} tone="amber" lead />
      <Tag at={[415, 87, 142]} dx={20} dy={-70} title="Insert fills the form" lines={["provider and settings only"]} lead />
      <Tag at={[655, 125, 82]} dx={50} dy={-90} title="Save is yours" lines={["paste the key, press Save"]} lead tone="green" />
    </IsoFigure>
  );
}
