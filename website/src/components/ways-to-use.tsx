import Link from "next/link";

/** The three ways to use InfinityKeys, shown next to the Download and Web vault buttons. */
export function WaysToUse() {
  return (
    <ul className="ways" aria-label="Three ways to use InfinityKeys">
      <li>
        <b>Desktop app</b> Your vault and the gateway your agents call. macOS, Windows and
        Linux.
      </li>
      <li>
        <b>
          <Link href="/vault">Web vault</Link>
        </b>{" "}
        A separate vault in your browser. It does not sync with the desktop app.
      </li>
      <li>
        <b>
          <Link href="/tailscale-setup">Phone dashboard</Link>
        </b>{" "}
        Your desktop app, reached from your phone over Tailscale.
      </li>
    </ul>
  );
}
