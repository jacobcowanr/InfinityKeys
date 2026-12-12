import type { Metadata } from "next";
import { connection } from "next/server";

export const metadata: Metadata = {
  title: "Web vault",
  description: "A separate, zero-knowledge vault. The passphrase never leaves the browser.",
  robots: { index: false, follow: false },
};

export default async function VaultLayout({ children }: { children: React.ReactNode }) {
  await connection();
  return children;
}
