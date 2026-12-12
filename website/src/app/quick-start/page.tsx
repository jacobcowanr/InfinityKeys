import { publicMetadata } from "@/lib/seo";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";

export const metadata = publicMetadata("/quick-start",
  "AI Gateway Quick Start",
  "Set up the InfinityKeys desktop gateway and send your first request with one local API key. Includes curl, Windows PowerShell, and local Ollama guidance.",
);

export default function QuickStartPage() {
  return (
    <>
      <SiteHeader current="quickstart" />
      <main id="content" className="page-main">
        <div className="wrap quick-start">
          <h1>Quick start</h1>
          <p className="lede">
            Four steps from one provider key to a request that answers through the gateway. You need the{" "}
            <Link href="/download">desktop app</Link> installed and running.
          </p>

          <ol className="qs-steps">
            <li>
              <h2>Add a provider key</h2>
              <p>
                In <strong>Vault</strong>, press <strong>Add key</strong> and paste a key from a chat provider you use. Vault-only credentials don’t go in the routing chain. Leave <strong>Add to universal-key fallback chain</strong> ticked. Add
                a second key from another provider if you have one: that is the key a failed request
                moves on to.
              </p>
            </li>
            <li>
              <h2>Copy the universal key</h2>
              <p>
                Open <strong>Universal Key</strong> and press <strong>Copy</strong>. It starts with{" "}
                <span className="mono">ik-</span> and only works on this computer. Put it in an
                environment variable:
              </p>
              <h3>macOS or Linux</h3>
              <pre className="hiw-code">
                <code>{`read -rs INFINITYKEYS_KEY
export INFINITYKEYS_KEY`}</code>
              </pre>
              <p>Paste the key when the first line waits for input, then press Enter.</p>
              <h3>Windows PowerShell</h3>
              <pre className="hiw-code"><code>{`$secret = Read-Host 'Paste your InfinityKeys key' -AsSecureString
$env:INFINITYKEYS_KEY = [System.Net.NetworkCredential]::new('', $secret).Password`}</code></pre>
            </li>
            <li>
              <h2>Send a test request</h2>
              <p>
                The gateway listens on <span className="mono">127.0.0.1:8790</span> and speaks the
                OpenAI API. Model <span className="mono">auto</span> lets each key use its provider’s
                default model.
              </p>
              <h3>macOS or Linux</h3>
              <pre className="hiw-code">
                <code>{`curl -s http://127.0.0.1:8790/v1/chat/completions \\
  -H "Authorization: Bearer $INFINITYKEYS_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"auto","messages":[
        {"role":"user","content":"Hello"}]}' \\
  -D - | grep -i x-infinitykeys`}</code>
              </pre>
              <h3>Windows PowerShell</h3>
              <pre className="hiw-code"><code>{`$body = @{model='auto'; messages=@(@{role='user'; content='Hello'})} | ConvertTo-Json -Depth 4
$r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8790/v1/chat/completions' -Method Post -Headers @{Authorization="Bearer $env:INFINITYKEYS_KEY"} -ContentType 'application/json' -Body $body
$r.Headers['x-infinitykeys-provider']
$r.Headers['x-infinitykeys-attempts']
($r.Content | ConvertFrom-Json).choices[0].message.content`}</code></pre>
              <p>A configured hosted provider may bill this request. Use an installed local model if you want to avoid hosted inference.</p>
            </li>
            <li>
              <h2>See which provider answered</h2>
              <p>
                The last command prints two headers. <span className="mono">x-infinitykeys-provider</span>{" "}
                names the provider that answered, and <span className="mono">x-infinitykeys-attempts</span>{" "}
                says how many keys it took. More than one attempt means a key failed and the next one
                answered in the same request.
              </p>
            </li>
          </ol>

          <section id="opencode-demo" className="release-guide" aria-labelledby="opencode-demo-h">
            <h2 id="opencode-demo-h">Watch your first OpenCode failover with demo keys</h2>
            <p>
              You can verify failover before risking paid credits: in <strong>Vault</strong>, add a made-up first key (for example <span className="mono">gsk_demo_invalid_test_key</span> under Groq), then add a local <a href="#local-ollama">Ollama</a> endpoint or a free-tier key second in the <strong>Universal Key</strong> chain.
            </p>
            <p>
              Point <span className="mono">opencode.json</span> at <span className="mono">http://127.0.0.1:8790/v1</span> with <span className="mono">{`{env:INFINITYKEYS_KEY}`}</span> and model <span className="mono">infinitykeys/auto</span> (copy the exact config on <Link href="/how-it-works#try">How it works</Link>), then ask OpenCode one question.
            </p>
            <p>
              The gateway tries the dummy key, catches the <span className="mono">401</span>, moves to your second key in the same request, marks the dummy key <strong>Invalid</strong>, and logs <span className="mono">failover_served</span> under <strong>Activity → Diagnostics</strong>—without putting provider keys in OpenCode.
            </p>
          </section>

          <section id="local-ollama" className="release-guide" aria-labelledby="ollama-heading">
            <h2 id="ollama-heading">Try a model on your own machine</h2>
            <p>Run a trusted local Ollama service with a model you’ve installed. In InfinityKeys, open <strong>Local Models</strong> to see which models support tools or vision. Choose a vision model and use <strong>Caption image</strong> to describe a PNG or JPEG without sending it to a hosted provider.</p>
            <p>Use <a href="https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features">Ollama’s local-only setting</a> if you don’t want it using cloud features. Review generated captions before relying on them.</p>
          </section>
          <div className="about-cta-bar qs-next">
            <div>
              <h3>Connect a real agent next.</h3>
              <p>
                How it works has the whole OpenCode setup and a recorded run with a dead key first in
                the chain.
              </p>
            </div>
            <div className="actions">
              <Link className="button" href="/how-it-works#try">
                Set up OpenCode
              </Link>
              <Link className="button button-quiet" href="/how-it-works#walkthrough">
                Watch the 72-second test
              </Link>
            </div>
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
