import { VaultApp } from "@/components/vault/vault-app";

export default async function VaultPage({
  searchParams,
}: {
  searchParams: Promise<{ demo?: string }>;
}) {
  const params = await searchParams;
  return <VaultApp demo={params.demo === "1"} />;
}
