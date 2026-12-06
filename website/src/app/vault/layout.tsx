import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Web vault",
  description: "A separate, zero-knowledge vault. The passphrase never leaves the browser.",
  robots: { index: false, follow: false },
};

export default function VaultLayout({ children }: { children: React.ReactNode }) {
  return children;
}
