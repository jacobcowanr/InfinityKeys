import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";

type FeatureStep = { title: string; text: string };
type UseCaseProps = {
  kicker: string;
  title: string;
  intro: string;
  proof: { href: string; label: string };
  heading: string;
  steps: readonly FeatureStep[];
  limits: string;
  related: readonly { href: string; label: string }[];
};

export function ProductUseCase({ kicker, title, intro, proof, heading, steps, limits, related }: UseCaseProps) {
  return (
    <>
      <SiteHeader />
      <main id="content" className="page-main">
        <div className="wrap discovery-page">
          <p className="discovery-kicker">{kicker}</p>
          <h1>{title}</h1>
          <p className="lede">{intro}</p>
          <div className="actions discovery-actions">
            <Link href="/download" className="button">Download InfinityKeys</Link>
            <Link href={proof.href} className="button button-quiet">{proof.label}</Link>
          </div>
          <section aria-labelledby="use-case-heading" className="discovery-steps">
            <h2 id="use-case-heading">{heading}</h2>
            <ol className="release-grid discovery-grid">
              {steps.map((step, i) => (
                <li key={step.title} className="release-card">
                  <p className="discovery-kicker" aria-hidden="true">{String(i + 1).padStart(2, "0")}</p>
                  <h3>{step.title}</h3><p>{step.text}</p>
                </li>
              ))}
            </ol>
          </section>
          <aside className="release-guide discovery-note" aria-labelledby="limits-heading">
            <h2 id="limits-heading">What stays under your control</h2>
            <p>{limits}</p>
          </aside>
          <nav className="actions discovery-related" aria-label="Related InfinityKeys guides">
            {related.map((item) => <Link className="button button-quiet" key={item.href} href={item.href}>{item.label}</Link>)}
          </nav>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
