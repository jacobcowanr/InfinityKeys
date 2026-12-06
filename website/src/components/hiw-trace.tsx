"use client";

import { useEffect, useId, useState } from "react";
import "./routing-hero.css";

const STEPS = [
  { label: "Send once", title: "One key enters the gateway.", text: "OpenCode sends a request with its universal key. Provider keys stay in the local vault." },
  { label: "Try the first key", title: "A rejected key is passed over.", text: "In the recorded test, Groq returned 401 because its key was revoked. The gateway continued the same request." },
  { label: "Find an answer", title: "The next provider answers.", text: "Coarena returned 200. The remaining keys stayed in reserve; they weren’t called." },
  { label: "Return the result", title: "One normal answer comes back.", text: "OpenCode received the answer without seeing the first key’s 401. Two attempts, one request." },
];

export function HiwTrace() {
  const id = useId().replaceAll(":", "");
  const [step, setStep] = useState(0);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (focused) return;
    const timer = window.setTimeout(() => setStep((current) => (current + 1) % STEPS.length), step === 3 ? 3600 : 2600);
    return () => window.clearTimeout(timer);
  }, [focused, step]);
  const blue = "#80caff", violet = "#aa9aff", green = "#77e2b8", red = "#ff9ca8";
  const pipe = (d: string, color: string, active: boolean) => <g>
    <path d={d} fill="none" stroke="#070b20" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" />
    <path d={d} fill="none" stroke={active ? color : "#3c4668"} strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
    <path d={d} fill="none" stroke="#fff" strokeOpacity=".22" strokeWidth="2" transform="translate(0,-2)" />
    {active && <path className={!focused ? "routing-flow" : undefined} d={d} fill="none" stroke="#fff" strokeWidth="3" strokeDasharray="4 24" strokeLinecap="round" />}
  </g>;
  const cube = (x: number, y: number, color: string, label: string, sub: string) => <g transform={`translate(${x} ${y})`}>
    <path d="M-66 18L0-20 66 18 0 56Z" fill="#06091c" opacity=".65" />
    <path d="M-58 0L0-29 58 0 0 29Z" fill="#263151" stroke="#56638c" />
    <path d="M-58 0V12L0 41V29Z" fill="#121c36" /><path d="M0 29L58 0V12L0 41Z" fill="#1a2643" />
    <path d="M-43-75L0-100 43-75 0-50Z" fill="#465676" stroke={color} strokeOpacity=".8" />
    <path d="M-43-75L0-50V0L-43-25Z" fill={`url(#${id}-metal)`} stroke={color} strokeOpacity=".65" />
    <path d="M0-50L43-75V-25L0 0Z" fill="#1c2945" stroke={color} strokeOpacity=".6" />
    <path d="M-27-75L0-91 27-75 0-59Z" fill="#192541" stroke={color} strokeOpacity=".6" />
    <path d="M-13-75L0-83 13-75 0-67Z" fill={color} opacity=".75" />
    <g transform="matrix(.866 .5 0 1 -36 -63)">
      <rect width="34" height="22" rx="3" fill="#0b142a" stroke={color} strokeOpacity=".7" />
      <text x="17" y="15" textAnchor="middle" fill={color} fontSize="11" fontWeight="600">{sub}</text>
      <path d="M1 30H23" stroke={color} strokeWidth="2" />
    </g>
    <path d="M9-27L33-41M9-20L25-29" fill="none" stroke={color} strokeWidth="2" opacity=".5" />
    <text y="66" textAnchor="middle" fill="#eff3ff" fontSize="17" fontWeight="600">{label}</text>
  </g>;
  return <div className="routing-demo" onFocusCapture={() => setFocused(true)} onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}>
    <div className={"routing-demoTop"}><span>Inside the local gateway</span><span className={"routing-demoKind"}>Illustration of the recorded test</span></div>
    <svg className={"routing-machine"} viewBox="0 0 760 440" role="img" aria-label="A dimensional routing assembly: OpenCode sends one universal key to the gateway. Groq rejects its revoked key, Coarena answers, and reserve keys are not called.">
      <defs>
        <linearGradient id={`${id}-metal`}><stop stopColor="#10192f"/><stop offset=".3" stopColor="#42547b"/><stop offset=".55" stopColor="#273857"/><stop offset="1" stopColor="#111b34"/></linearGradient>
        <radialGradient id={`${id}-light`}><stop stopColor="#7465cc" stopOpacity=".25"/><stop offset="1" stopColor="#14162e" stopOpacity="0"/></radialGradient>
        <pattern id={`${id}-grid`} width="36" height="20" patternUnits="userSpaceOnUse"><path d="M0 10L18 0 36 10 18 20Z" fill="none" stroke="#55649a" strokeOpacity=".14"/></pattern>
      </defs>
      <ellipse cx="390" cy="230" rx="360" ry="210" fill={`url(#${id}-light)`}/>
      <path d="M35 244L345 64 738 274 428 433Z" fill={`url(#${id}-grid)`}/>
      <path d="M55 261L355 88 710 283 410 453Z" fill="#060c20" opacity=".2"/>
      {pipe("M120 246L235 307L322 258", blue, step===0)}
      {pipe("M322 234V195L426 136", step===1 ? red : violet, step===1)}
      {pipe("M347 267L481 340L551 301V252", green, step>=2)}
      {pipe("M459 154L650 256", violet, false)}
      {pipe("M531 321L467 361L322 283V244M300 278L237 333L104 261", green, step===3)}
      <g transform="translate(109 225)"><path d="M-47-20L0-46 47-20V24L0 51-47 24Z" fill="#1a2743" stroke={blue}/><path d="M-47-20L0 7 47-20M0 7V51" fill="none" stroke={blue} strokeOpacity=".5"/><text y="-14" textAnchor="middle" fontSize="25" fill={blue}>⌘</text><text y="80" textAnchor="middle" fontSize="17" fill="#e9efff">OpenCode</text></g>
      {cube(322,244,violet,"InfinityKeys","ik-••")}
      {cube(439,139,step>=1?red:violet,"Groq",step>=1?"401":"1st")}
      {cube(551,281,step>=2?green:blue,"Coarena",step>=2?"200":"2nd")}
      <g transform="translate(669 254)" opacity=".55"><path d="M-27 0L0-15 27 0V22L0 37-27 22Z" fill="#283452" stroke="#8d99c4"/><path d="M-27-14L0-29 27-14V0L0 15-27 0Z" fill="#344361" stroke="#8d99c4"/><text y="63" textAnchor="middle" fill="#d9e0ff" fontSize="15">Reserve</text><text y="82" textAnchor="middle" fill="#b4bedb" fontSize="12">Not called</text></g>
      {step>=1 && <g transform="translate(500 62)"><circle r="10" fill={red}/><path d="M-3-3L3 3M3-3L-3 3" stroke="#17162f" strokeWidth="2"/><text x="18" y="5" fill={red} fontSize="14">Key rejected</text></g>}
      {step>=2 && <g transform="translate(602 158)"><circle r="10" fill={green}/><path d="M-4 0L-1 3 5-4" fill="none" stroke="#17162f" strokeWidth="2"/><text x="17" y="5" fill={green} fontSize="14">Answer found</text></g>}
    </svg>
    <div className={"routing-transport"}>
      <div className={"routing-steps"} aria-label="Request stages">{STEPS.map((s,i)=><button key={s.label} type="button" aria-pressed={step===i} onClick={()=>setStep(i)}><span>{i+1}</span>{s.label}</button>)}</div>
    </div>
    <div className={"routing-explanation"} aria-live={focused?"polite":"off"}><strong>{STEPS[step].title}</strong><p>{STEPS[step].text}</p></div>
  </div>;
}
